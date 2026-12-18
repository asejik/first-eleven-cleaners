import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limiter';
import { createAdminClient } from '@/lib/supabase/admin';
import { markRepConversionChargedBack, recordRepConversion } from '@/lib/rep-payouts';
import { reverseReferralIfDue, rewardReferralIfDue } from '@/lib/referrals';
import { getAppBaseUrl } from '@/lib/constants';
import { apiError } from '@/lib/api-errors';
import { syncOrderRefundStateFromSquare } from '@/lib/refunds';
import { reportError } from '@/lib/error-reporting';

/**
 * Validates the cryptographic Square HMAC-SHA256 signature using timing-safe comparison (SEC-007).
 */
function verifySquareSignature(
  url: string,
  rawBody: string,
  signature: string,
  signatureKey: string
): boolean {
  try {
    const hmac = crypto.createHmac('sha256', signatureKey);
    hmac.update(Buffer.from(url + rawBody, 'utf-8'));
    const computedSignature = hmac.digest('base64');

    const sigBuf = Buffer.from(signature, 'utf8');
    const compBuf = Buffer.from(computedSignature, 'utf8');
    if (sigBuf.length !== compBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, compBuf);
  } catch {
    return false;
  }
}

/** Square dispute states where the money is gone: lost, or accepted without a fight. */
const LOST_DISPUTE_STATES = new Set(['LOST', 'ACCEPTED']);

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rateCheck = await checkRateLimitAsync(`square_webhook:${clientIp}`, 100, 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json({ error: 'Too many webhook requests' }, { status: 429 });
    }

    const signatureKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    const isProduction = process.env.NODE_ENV === 'production';
    const hasValidKey = Boolean(
      signatureKey &&
      !signatureKey.includes('placeholder') &&
      !signatureKey.includes('your-')
    );

    if (isProduction && !hasValidKey) {
      console.error('[Square Webhook] SQUARE_WEBHOOK_SIGNATURE_KEY is missing in production');
      reportError('payments/webhook', 'SQUARE_WEBHOOK_SIGNATURE_KEY is missing in production; Square events are being rejected', { alert: true });
      return NextResponse.json(
        { error: 'Square webhook configuration error: signature key missing' },
        { status: 500 }
      );
    }

    const rawBody = await request.text();

    // Verify cryptographic HMAC-SHA256 signature when signature key is configured (SEC-007)
    if (hasValidKey && signatureKey) {
      const signature = request.headers.get('x-square-hmacsha256-signature');
      if (!signature) {
        return NextResponse.json({ error: 'Missing webhook signature' }, { status: 401 });
      }

      const candidateUrls = Array.from(new Set([
        request.url,
        `${getAppBaseUrl()}/api/payments/webhook`,
      ]));

      const isValid = candidateUrls.some((targetUrl) =>
        verifySquareSignature(targetUrl, rawBody, signature, signatureKey)
      );

      if (!isValid) {
        return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
      }
    } else if (!isProduction) {
      console.warn('[Square Webhook] Skipping signature verification in non-production (key not configured)');
    }

    const payload = JSON.parse(rawBody);
    const eventType = payload.type;

    const supabase = createAdminClient();

    // Handle Square Webhook Events
    switch (eventType) {
      case 'payment.created':
      case 'payment.updated': {
        const paymentObj = payload.data?.object?.payment;
        const paymentId = paymentObj?.id;
        const paymentStatus = paymentObj?.status;

        if (paymentId && paymentStatus === 'COMPLETED') {
          // Square sends payment.updated when a refund changes refunded_money, sometimes after
          // the refund event. Read the payment itself so the order mirrors Square (PR-05).
          if (await syncOrderRefundStateFromSquare(supabase, paymentId)) break;

          const { data: matchedOrder } = await supabase
            .from('orders')
            .select('id, payment_status, amount_due')
            .eq('payment_id', paymentId)
            .maybeSingle();

          // Never turn a refunded order back into charged, and never mark an order paid when
          // this payment (a captured hold) left part of the total still owed (Part A)
          if (
            matchedOrder &&
            matchedOrder.payment_status !== 'charged' &&
            matchedOrder.payment_status !== 'refunded' &&
            !(Number(matchedOrder.amount_due) > 0)
          ) {
            await supabase
              .from('orders')
              .update({
                payment_status: 'charged',
                updated_at: new Date().toISOString(),
              })
              .eq('id', matchedOrder.id);
            // Now captured: a rep-coded first order is verified (client 2026-10-14)
            await recordRepConversion(supabase, matchedOrder.id);
            // Already delivered: the referrer's $15 lands now it's paid (client 2026-12-18)
            await rewardReferralIfDue(supabase, matchedOrder.id, 'payments/webhook');
          }
        } else if (paymentId && paymentStatus === 'FAILED') {
          const { data: matchedOrder } = await supabase
            .from('orders')
            .select('id, payment_status, status')
            .eq('payment_id', paymentId)
            .maybeSingle();

          if (matchedOrder && matchedOrder.payment_status !== 'failed') {
            await supabase
              .from('orders')
              .update({
                payment_status: 'failed',
                updated_at: new Date().toISOString(),
              })
              .eq('id', matchedOrder.id);

            await supabase.from('order_events').insert({
              order_id: matchedOrder.id,
              status: matchedOrder.status,
              note: `Square Payment authorization failed (${paymentId}).`,
              triggered_by: 'Square Webhook Gateway',
            });
          }
        }
        break;
      }

      case 'refund.created':
      case 'refund.updated': {
        const refundObj = payload.data?.object?.refund;
        const paymentId = refundObj?.payment_id;
        const refundStatus = refundObj?.status;
        const refundId = refundObj?.id || '';
        const refundAmount = refundObj?.amount_money?.amount
          ? Number(refundObj.amount_money.amount) / 100
          : null;

        if (paymentId) {
          const { data: matchedOrder } = await supabase
            .from('orders')
            .select('id, order_number, status, payment_status')
            .eq('payment_id', paymentId)
            .maybeSingle();

          if (matchedOrder) {
            // Refunded total and status come from Square itself: a partial refund keeps the
            // order charged, a full refund marks it refunded (PR-05)
            if (refundStatus === 'COMPLETED' || refundStatus === 'PENDING' || !refundStatus) {
              await syncOrderRefundStateFromSquare(supabase, paymentId);
            }

            // Deduplication: Check if this specific refund ID has already been logged (F007 Fix)
            const { data: existingEvent } = await supabase
              .from('order_events')
              .select('id')
              .eq('order_id', matchedOrder.id)
              .ilike('note', `%Square Refund ${refundId}%`)
              .maybeSingle();

            if (!existingEvent) {
              await supabase.from('order_events').insert({
                order_id: matchedOrder.id,
                status: matchedOrder.status,
                note: `Square Refund ${refundId} (${refundStatus || 'COMPLETED'})${refundAmount ? `: $${refundAmount.toFixed(2)} refunded` : ''}.`,
                triggered_by: 'Square Webhook Gateway',
              });
            }
          }
        }
        break;
      }

      // Square sends dispute.created and dispute.state.updated (the bank's WON or LOST comes in
      // the second); the older names are kept in case an account still sends them
      case 'dispute.created':
      case 'dispute.state.updated':
      case 'dispute.state.changed':
      case 'dispute.updated':
      case 'dispute.closed': {
        const disputeObj = payload.data?.object?.dispute;
        const paymentId = disputeObj?.disputed_payment?.payment_id || disputeObj?.payment_id;
        const disputeState = disputeObj?.state || 'OPEN';
        const disputeId = disputeObj?.id || '';
        const disputeAmount = disputeObj?.amount_money?.amount
          ? Number(disputeObj.amount_money.amount) / 100
          : null;

        if (paymentId) {
          let { data: matchedOrder } = await supabase
            .from('orders')
            .select('id, order_number, status')
            .eq('payment_id', paymentId)
            .maybeSingle();
          if (!matchedOrder) {
            // A top-up or later charge: recorded against the order in order_payments
            const { data: payment } = await supabase.from('order_payments').select('order_id').eq('square_payment_id', paymentId).maybeSingle();
            if (payment?.order_id) {
              ({ data: matchedOrder } = await supabase.from('orders').select('id, order_number, status').eq('id', payment.order_id).maybeSingle());
            }
          }

          if (matchedOrder) {
            // Lost (or accepted): the rep's commission comes off in this payout week and a
            // referral's $15 comes back off (client 2026-12-18). Both happen once, however
            // many times Square sends the dispute.
            if (LOST_DISPUTE_STATES.has(disputeState)) {
              await markRepConversionChargedBack(supabase, matchedOrder.id);
              await reverseReferralIfDue(supabase, matchedOrder.id, 'chargeback', 'payments/dispute');
            }

            const { data: existingDisputeEvent } = await supabase
              .from('order_events')
              .select('id')
              .eq('order_id', matchedOrder.id)
              .ilike('note', `%Square Dispute ${disputeId}%${disputeState}%`)
              .maybeSingle();

            if (!existingDisputeEvent) {
              await supabase.from('order_events').insert({
                order_id: matchedOrder.id,
                status: matchedOrder.status,
                note: `⚠️ CARD DISPUTE: Square Dispute ${disputeId} (${disputeState})${disputeAmount ? `: $${disputeAmount.toFixed(2)} under review` : ''}. Respond in the Square Dashboard before the deadline.`,
                triggered_by: 'Square Dispute Gateway',
              });
              // Chargebacks have short response deadlines: alert an admin for every new dispute
              // state (one alert source per dispute so one can't silence another) (PR-30)
              reportError(
                `payments/dispute/${disputeId}`,
                `Card dispute ${disputeId} (${disputeState}) on Order #${matchedOrder.order_number || matchedOrder.id}${disputeAmount ? ` for $${disputeAmount.toFixed(2)}` : ''}. Respond in Square Dashboard → Disputes.`,
                { alert: true }
              );
            }
          }
        }
        break;
      }

      default:
        break;
    }

    return NextResponse.json({ received: true });
  } catch (err: unknown) {
    reportError('payments/webhook', err, { alert: true });
    return apiError('api/payments/webhook', err, 400);
  }
}
