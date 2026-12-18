import type { createAdminClient } from '@/lib/supabase/admin';
import { captureOrderPayment } from '@/lib/payment-capture';
import { applyCreditToOrder, rewardReferralIfDue } from '@/lib/referrals';
import { recordRepConversion } from '@/lib/rep-payouts';
import { holdAmountFor } from '@/lib/payment-hold';
import { reportError } from '@/lib/error-reporting';
import { textOwner } from '@/lib/staff-alerts';
import { messagingService } from '@/lib/messaging';
import { getAppBaseUrl } from '@/lib/constants';
import { runAfterResponse } from '@/lib/after-response';

/**
 * A final total above the card hold waits for the customer's OK (client 2026-12-01). Intake
 * saves the order and charges nothing; cleaning goes ahead and delivery waits (it already
 * needs a captured payment). Approve charges the total. Decline charges nothing and the owner
 * is told, so staff can call; the customer may still approve afterwards. Server only.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

/** The most that may be charged without asking: the hold, or what it would have been. */
export function chargeLimit(order: { hold_amount?: number | null; total?: number | null; status: string }): number | null {
  if (Number(order.hold_amount) > 0) return Number(order.hold_amount);
  // No hold on record: only the first intake still knows the estimate (the order total)
  return order.status === 'picked_up' && Number(order.total) > 0 ? holdAmountFor(Number(order.total)) : null;
}

export const needsApproval = (finalTotal: number, limit: number | null) => limit !== null && Math.round(finalTotal * 100) > Math.round(limit * 100);

export type TotalDecision = 'approve' | 'decline';
export type TotalResult = { ok: true; message: string; charged?: number } | { ok: false; status: number; error: string };

export async function decideTotal(
  supabase: AdminClient,
  { orderId, decision, total }: { orderId: string; decision: TotalDecision; total: number }
): Promise<TotalResult> {
  const { data: order } = await supabase
    .from('orders')
    .select('id, order_number, status, total, total_approval, customer_id, square_customer_id, square_card_id, hold_payment_id, hold_amount, hold_status, hold_expires_at, customer:customers!customer_id(full_name, phone, email)')
    .eq('id', orderId)
    .maybeSingle();
  if (!order) return { ok: false, status: 404, error: 'Order not found.' };
  if (order.status === 'cancelled' || (order.total_approval !== 'awaiting' && order.total_approval !== 'declined')) {
    return { ok: false, status: 409, error: 'There is no total waiting for your answer on this order.' };
  }
  const finalTotal = Number(order.total) || 0;
  // They answer the figure they were shown, never one that changed since
  if (Math.round(total * 100) !== Math.round(finalTotal * 100)) {
    return { ok: false, status: 409, error: 'The total has changed. Refresh the page and check it again.' };
  }
  const number = order.order_number || order.id.slice(0, 8);
  const who = (Array.isArray(order.customer) ? order.customer[0] : order.customer) as { full_name?: string; phone?: string; email?: string } | null;
  const event = (status: string, note: string) =>
    supabase.from('order_events').insert({ order_id: order.id, status, note, triggered_by: 'Customer (Total Approval)' });

  // Lock: one answer, even with two taps
  const { data: locked } = await supabase
    .from('orders')
    .update({ total_approval: decision === 'approve' ? 'approved' : 'declined', updated_at: new Date().toISOString() })
    .eq('id', order.id)
    .in('total_approval', decision === 'approve' ? ['awaiting', 'declined'] : ['awaiting'])
    .select('id');
  if (!locked || locked.length === 0) return { ok: false, status: 409, error: 'This total has already been answered.' };

  if (decision === 'decline') {
    await event('total_declined', `Customer declined the total of $${finalTotal.toFixed(2)}. Nothing charged: call them.`);
    await textOwner(supabase, `Order #${number}: ${who?.full_name || 'the customer'} declined the total of $${finalTotal.toFixed(2)}. Nothing was charged. Please call ${who?.phone || 'them'}.`);
    reportError('total-approval/declined', 'Customer declined the total', { alert: true, details: `Order ${number}: call the customer. Nothing charged.` });
    return { ok: true, message: "Got it. We haven't charged your card. We'll call you to sort it out." };
  }

  const credit = order.customer_id ? await applyCreditToOrder(supabase, order.customer_id, order.id, finalTotal, 'Total approval') : 0;
  const toCharge = Math.round((finalTotal - credit) * 100) / 100;
  const capture =
    toCharge > 0
      ? await captureOrderPayment(supabase, order, toCharge)
      : { paymentStatus: 'charged' as const, paymentId: null, amountDue: 0, holdStatus: undefined, note: `Paid in full with $${credit.toFixed(2)} of account credit.` };
  const failed = capture.paymentStatus === 'failed';
  await supabase
    .from('orders')
    .update({
      payment_status: capture.paymentStatus,
      payment_id: capture.paymentId,
      amount_due: capture.amountDue,
      credit_applied: credit,
      ...(capture.holdStatus ? { hold_status: capture.holdStatus } : {}),
      payment_needed_since: failed ? new Date().toISOString() : null,
      payment_reminder_stage: 0,
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id);
  await event('total_approved', `Customer approved the total of $${finalTotal.toFixed(2)}. ${capture.note}`);
  if (failed) {
    return { ok: true, message: `Approved. Your card was declined for $${capture.amountDue.toFixed(2)}; add a new card on this page so we can deliver your order.` };
  }
  await recordRepConversion(supabase, order.id);
  // Delivered on an override before the total was approved: the referrer's $15 lands now (2026-12-18)
  await rewardReferralIfDue(supabase, order.id, 'total-approval');
  runAfterResponse(
    () =>
      messagingService.dispatchStageNotification({
        orderId: order.id,
        orderNumber: number,
        customerName: who?.full_name || 'Valued Customer',
        customerPhone: who?.phone || '',
        ...(who?.phone ? {} : { smsConsent: false }),
        customerEmail: who?.email,
        stage: 'weighed_itemized',
        total: finalTotal,
        trackingUrl: `${getAppBaseUrl()}/track/${order.id}`,
        customTitle: 'Payment received',
        customMessage: `First Eleven Cleaners: Thank you. We've charged $${toCharge.toFixed(2)} for order #${number}. Your itemized ticket and photos: ${getAppBaseUrl()}/track/${order.id}`,
      }),
    'approved total receipt'
  );
  return { ok: true, charged: toCharge, message: `Thank you. We've charged $${toCharge.toFixed(2)} to your card.` };
}
