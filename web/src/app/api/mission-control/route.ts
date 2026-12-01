import { countMismatch, intakePieceCount } from '@/lib/plant-handover';
import { z } from 'zod';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { messagingService } from '@/lib/messaging';
import { getAppBaseUrl, type OrderStatusKey } from '@/lib/constants';
import { handleExpressDeliverySLA } from '@/lib/express';
import type { MessagePayload } from '@/lib/messaging/templates';
import { apiError } from '@/lib/api-errors';
import { withSignedPhotoUrls } from '@/lib/storage';
import { chargeHeldOrder, markHeldOrderPaid } from '@/lib/payment-recovery';
import { releaseOrderHold } from '@/lib/payment-capture';
import { refundOrder } from '@/lib/refunds';
import { checkMissionControlTransition, requiresCapturedPayment, ORDER_STATUS_KEYS } from '@/lib/order-lifecycle';
import { texasDate } from '@/lib/texas-time';
import { runAfterResponse } from '@/lib/after-response';
import { reportError } from '@/lib/error-reporting';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { rewardReferralForDeliveredOrder } from '@/lib/referrals';
import { checkMatchReadyGate, MATCH_READY_STAGE } from '@/lib/match-ready';
import { loadMatchReady } from '@/lib/match-ready-store';
import { rebookLineForDelivered } from '@/lib/rebook';

/** Intake staff may make these two moves (the Match-Ready Check, client 2026-10-14); the rest is admin only. */
const INTAKE_MOVES: Array<[string, string]> = [
  ['weighed_itemized', 'in_cleaning'], // handed to plant (client 2026-12-01)
  ['in_cleaning', MATCH_READY_STAGE],
  [MATCH_READY_STAGE, 'out_for_delivery'],
];


const HandoverSchema = z.object({
  plant_ticket_number: z.string().trim().min(1).max(40),
  plant_piece_count: z.number().int().min(0).max(5000),
});

// Columns the board, archive and Express views read
const ORDER_COLUMNS = `
        id,
        order_number,
        customer_id,
        address_id,
        status,
        order_type,
        pickup_date,
        pickup_window,
        delivery_date,
        delivery_window,
        weight_lbs,
        subtotal,
        express_tier,
        promo_code,
        discount_amount,
        total,
        payment_id,
        payment_status,
        amount_due,
        hold_status,
        hold_amount,
        hold_expires_at,
        payment_needed_since,
        payment_reminder_stage,
        notes,
        plant_ticket_number,
        plant_piece_count,
        total_approval,
        match_ready_override_reason,
        rep_code,
        created_at,
        updated_at,
        customer:customers!customer_id(id, full_name, email, phone, role),
        address:addresses(id, street, unit, city, state, zip, delivery_notes),
        items:order_items(id, order_id, garment_type, service_type, quantity, unit_price, subtotal, notes, quote_status, quoted_unit_price, quote_requested_at, quote_reminder_stage),
        photos:garment_photos(id, order_id, photo_type, photo_url, condition_notes, captured_by, captured_at),
        events:order_events(id, order_id, status, timestamp, note, triggered_by)
      `;

// Board view sizes: active orders are bounded by daily capacity; the cap is only a safety net
const BOARD_ACTIVE_CAP = 500;
const BOARD_ARCHIVE_SIZE = 100;
const ACTIVE_STATUSES = ORDER_STATUS_KEYS.filter((k) => k !== 'delivered' && k !== 'cancelled');

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = new URL(request.url);
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50', 10)));
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const offset = (page - 1) * limit;
    const status = searchParams.get('status');

    const supabase = createAdminClient();

    const ordersSelect = () => supabase.from('orders').select(ORDER_COLUMNS, { count: 'exact' });

    // 1. Board view: every active order plus the latest deliveries for the archive. A plain
    // "newest 50" page hid older orders that were still being worked on. Otherwise: one page.
    const isBoard = searchParams.get('view') === 'board';
    let ordersQuery = isBoard
      ? ordersSelect().in('status', ACTIVE_STATUSES).order('pickup_date', { ascending: true }).limit(BOARD_ACTIVE_CAP)
      : ordersSelect().order('created_at', { ascending: false });
    const deliveredQuery = isBoard
      ? ordersSelect().eq('status', 'delivered').order('updated_at', { ascending: false }).limit(BOARD_ARCHIVE_SIZE)
      : null;

    if (status && !isBoard) {
      ordersQuery = ordersQuery.eq('status', status);
    }

    // 1 & 2. Fetch orders and recent claims concurrently to avoid sequential roundtrip latency
    const claimsQuery = supabase
      .from('claims')
      .select(`
        id,
        order_id,
        customer_id,
        issue_type,
        description,
        photo_urls,
        status,
        resolution_notes,
        created_at,
        updated_at,
        order:orders(id, order_number, pickup_date, total, status),
        customer:customers(id, full_name, email, phone)
      `)
      .order('created_at', { ascending: false })
      .limit(50);

    // KPIs are aggregated in SQL (Dallas calendar day) instead of downloading every order (PR-14)
    const summaryQuery = supabase.rpc('mission_control_summary', { p_today: texasDate() });

    const [
      { data: allOrders, count: totalOrdersCount, error: ordersErr },
      { data: claims },
      { data: summary, error: summaryErr },
      delivered,
    ] = await Promise.all([
      isBoard ? ordersQuery : ordersQuery.range(offset, offset + limit - 1),
      claimsQuery,
      summaryQuery,
      deliveredQuery,
    ]);
    if (summaryErr) console.error('Mission Control summary error:', summaryErr);

    if (ordersErr) {
      console.error('Mission Control GET error:', ordersErr);
      return NextResponse.json({ orders: [], stats: null, claims: [] });
    }

    const orders = [...(allOrders || []), ...(delivered?.data || [])];
    const activeTotal = isBoard ? (totalOrdersCount ?? 0) : null;

    // 3. KPI summary from mission_control_summary()
    const kpi = (summary || {}) as Record<string, unknown>;
    const kpiNum = (k: string) => Number(kpi[k]) || 0;

    return NextResponse.json(await withSignedPhotoUrls({
      orders,
      claims: claims || [],
      page,
      limit,
      total_count: totalOrdersCount ?? orders.length,
      ...(isBoard && {
        active_total: activeTotal,
        active_truncated: (activeTotal ?? 0) > BOARD_ACTIVE_CAP,
      }),
      stats: {
        active_count: kpiNum('active_count'),
        total_count: kpiNum('total_count') || (totalOrdersCount ?? orders.length),
        today_revenue: kpiNum('today_sales'),
        // Money actually collected, net of refunds (PR-15)
        all_time_revenue: kpiNum('net_revenue'),
        total_lbs: kpiNum('active_lbs'),
        total_pieces: kpiNum('active_pieces'),
      },
    }));
  } catch (err) {
    console.error('Mission control query error:', err);
    return apiError('api/mission-control', err, 500);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin', 'intake_staff'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const isAdmin = auth.customer?.role === 'admin';

    const body = await request.json();
    const {
      action = 'advance_stage',
      order_id,
      new_stage,
      claim_id,
      resolution_notes,
      refund_amount,
      credit_amount,
      claim_status,
      manager_override = false,
      override_reason = '',
    } = body;

    const supabase = createAdminClient();

    // Intake staff: only the Match-Ready moves, and never a manager override
    if (!isAdmin && (action !== 'advance_stage' || manager_override)) {
      return NextResponse.json({ error: 'Only an admin can do this.' }, { status: 403 });
    }

    // The owner sends an order out without a finished Match-Ready Check: a reason, logged (client 2026-10-14)
    if (action === 'match_ready_override') {
      const reason = String(override_reason || '').trim().slice(0, 500);
      if (!order_id || reason.length < 5) {
        return NextResponse.json({ error: 'Give a reason for the override (at least a few words).' }, { status: 400 });
      }
      const { data: overridden } = await supabase
        .from('orders')
        .update({
          match_ready_override_reason: reason,
          match_ready_override_by: auth.customer?.email || 'admin',
          match_ready_override_at: new Date().toISOString(),
        })
        .eq('id', order_id)
        .eq('status', MATCH_READY_STAGE)
        .select('id, order_number');
      if (!overridden || overridden.length === 0) {
        return NextResponse.json({ error: 'This order is not in the Match-Ready Check.' }, { status: 409 });
      }
      await supabase.from('order_events').insert({
        order_id,
        status: MATCH_READY_STAGE,
        note: `[MATCH-READY OVERRIDE] Sent on without a finished check. Reason: ${reason}`,
        triggered_by: auth.customer?.full_name ? `Mission Control (${auth.customer.full_name})` : 'Mission Control Operator',
      });
      await recordAdminAction(supabase, {
        actor: auth.customer,
        action: 'order.match_ready_override',
        targetType: 'order',
        targetId: order_id,
        details: { order_number: overridden[0].order_number, reason },
        ip: getClientIp(request),
      });
      return NextResponse.json({ success: true });
    }

    // 1. Advance Order Stage Action
    if (action === 'advance_stage') {
      if (!order_id || !new_stage) {
        return NextResponse.json({ error: 'order_id and new_stage are required' }, { status: 400 });
      }
      if (!(ORDER_STATUS_KEYS as readonly string[]).includes(new_stage)) {
        return NextResponse.json({ error: 'Unknown order stage.' }, { status: 400 });
      }

      // Fetch order
      const { data: order, error: orderErr } = await supabase
        .from('orders')
        .select('*, customer:customers!customer_id(*), items:order_items(service_type, quantity, quote_status)')
        .eq('id', order_id)
        .maybeSingle();

      if (orderErr || !order) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }

      // Only allowed moves (PR-02): intake is the only way to Weighed & Itemized
      const transition = checkMissionControlTransition(order.status, new_stage);
      if (!transition.ok) {
        return NextResponse.json({ error: transition.error }, { status: 409 });
      }
      if (!isAdmin && !INTAKE_MOVES.some(([from, to]) => from === order.status && to === new_stage)) {
        return NextResponse.json({ error: 'Only an admin can make this move.' }, { status: 403 });
      }

      // Handed to plant (client 2026-12-01): the plant's ticket and piece count. Staff must give
      // both; the owner may still move a card on the board without them.
      const handover = new_stage === 'in_cleaning' ? HandoverSchema.safeParse(body) : null;
      if (handover && !handover.success && (!isAdmin || body.plant_piece_count !== undefined)) {
        return NextResponse.json({ error: "Enter the plant's ticket number and piece count." }, { status: 400 });
      }
      const plant = handover?.success ? handover.data : null;

      // The Match-Ready gate: items 1-10 and the return photo, or the owner's override (client 2026-10-14)
      if (order.status === MATCH_READY_STAGE) {
        const state = await loadMatchReady(supabase, order.id);
        const gate = state ? checkMatchReadyGate(state.summary, order.match_ready_override_reason) : null;
        if (!gate || !gate.ok) {
          return NextResponse.json(
            { error: gate?.error || 'Order not found', requires_match_ready_override: true, missing: gate?.missing ?? [], return_photo: gate?.returnPhoto ?? false },
            { status: 409 }
          );
        }
      }

      // Sealed at the plant (client 2026-12-01), after the inspection and return photo, so nothing
      // is touched between the check and the door. Staff must confirm it; the owner's board move
      // doesn't ask.
      const sealed = new_stage === 'out_for_delivery' && body.sealed === true;
      if (new_stage === 'out_for_delivery' && !sealed && !isAdmin) {
        return NextResponse.json({ error: 'Seal the order in the First Eleven bag and confirm it first.' }, { status: 400 });
      }

      // Keep "Mission Control" in the label: the driver manifest uses it to tell board moves from driver van loads
      const adminLabel = auth.customer?.full_name ? `Mission Control (${auth.customer.full_name})` : 'Mission Control Operator';

      // Payment Guard: an order goes out for delivery only once its card is charged (cleaning
      // may start while payment is still needed: client 2026-10-06, Part A)
      const needsOverride = requiresCapturedPayment(new_stage) && order.payment_status !== 'charged';
      if (needsOverride && !manager_override) {
        return NextResponse.json(
          {
            error: `Cannot advance Order #${order.order_number || order.id.slice(0, 8)} to ${new_stage.replace(/_/g, ' ')}: payment is ${order.payment_status || 'not captured'} ($${Number(order.total || 0).toFixed(2)}). Settle payment or authorize Manager Override to proceed.`,
            payment_failed: true,
            requires_override: true,
          },
          { status: 400 }
        );
      }

      // Conditional update: only applies if the order is still in the stage the board saw
      const { data: updatedRows, error: updateErr } = await supabase
        .from('orders')
        .update({
          status: new_stage,
          updated_at: new Date().toISOString(),
          ...(plant ?? {}),
          // The driver who finishes the check has the order in the van (no second "load" step)
          ...(new_stage === 'out_for_delivery' && auth.customer?.role === 'driver' ? { assigned_driver_id: auth.customer.id } : {}),
        })
        .eq('id', order.id)
        .eq('status', order.status)
        .select('id');

      if (updateErr) {
        return apiError('api/mission-control', updateErr, 500);
      }
      if (!updatedRows || updatedRows.length === 0) {
        return NextResponse.json(
          { error: 'This order was updated by someone else. Refresh the board and try again.' },
          { status: 409 }
        );
      }
      // A referred first order delivered: the friend who referred them earns $15 (2026-10-10)
      if (new_stage === 'delivered') {
        runAfterResponse(() => rewardReferralForDeliveredOrder(supabase, order.id), 'referral reward');
      }

      if (needsOverride) {
        await supabase.from('order_events').insert({
          order_id: order.id,
          status: new_stage,
          note: `[MANAGER OVERRIDE] Operator authorized advancement of unpaid order (payment ${order.payment_status || 'unknown'}) to ${new_stage}. Reason: ${override_reason || 'Managerial discretion / corporate invoice'}.`,
          triggered_by: adminLabel,
        });
      }

      // Log event
      await supabase.from('order_events').insert({
        order_id: order.id,
        status: new_stage,
        note: plant
          ? `Handed to plant: ticket ${plant.plant_ticket_number}, ${plant.plant_piece_count} pieces.${
              countMismatch(order.items, plant.plant_piece_count) ? ` [COUNT MISMATCH] Intake counted ${intakePieceCount(order.items)}.` : ''
            }`
          : sealed
            ? 'Sealed in the First Eleven bag at the plant. Out for delivery.'
            : `Stage advanced to ${new_stage} via Mission Control Ops Board.`,
        triggered_by: adminLabel,
      });

      // A cancelled pickup is never charged: release its card hold (Part A)
      if (new_stage === 'cancelled') {
        await releaseOrderHold(supabase, order, 'pickup cancelled from Mission Control');
      }

      await recordAdminAction(supabase, {
        actor: auth.customer,
        action: 'order.stage_change',
        targetType: 'order',
        targetId: order.id,
        details: {
          order_number: order.order_number,
          from: order.status,
          to: new_stage,
          payment_status: order.payment_status,
          ...(plant ?? {}),
          ...(needsOverride ? { manager_override: true, override_reason: override_reason || null } : {}),
        },
        ip: getClientIp(request),
      });

      // Dispatch Notification
      const rawCustomer = order.customer;
      const customer = (Array.isArray(rawCustomer) ? rawCustomer[0] : rawCustomer) as { full_name?: string; phone?: string; email?: string } | null;
      const origin = getAppBaseUrl();

      const payload: MessagePayload = {
        orderId: order.id,
        orderNumber: order.order_number || order.id.slice(0, 8),
        customerName: customer?.full_name || 'Valued Customer',
        customerPhone: customer?.phone || '',
        // No phone on file: email only, never a placeholder number (PR-22)
        ...(customer?.phone ? {} : { smsConsent: false }),
        customerEmail: customer?.email,
        stage: new_stage as OrderStatusKey,
        pickupDate: order.pickup_date,
        pickupWindow: order.pickup_window,
        deliveryDate: order.delivery_date,
        deliveryWindow: order.delivery_window,
        weightLbs: order.weight_lbs,
        total: order.total,
        trackingUrl: `${origin}/track/${order.id}`,
        // Delivered: one-tap "Book next week's pickup?" (client 2026-10-14)
        ...(new_stage === 'delivered' ? { rebookLine: await rebookLineForDelivered(supabase, order.id).catch(() => undefined) } : {}),
      };

      // No text for the Match-Ready Check itself: it shows on the tracking page
      if (new_stage !== MATCH_READY_STAGE) {
        runAfterResponse(() => messagingService.dispatchStageNotification(payload), 'stage change notification');
      }

      let expressSLAResult = null;
      if (new_stage === 'delivered') {
        expressSLAResult = await handleExpressDeliverySLA(order, new Date());
      }

      return NextResponse.json({ success: true, order_id: order.id, new_status: new_stage, express_sla: expressSLAResult });
    }

    // 2. Resolve Claim Action. A money-back resolution refunds the customer's card through
    // Square first; the claim is marked refunded only once Square accepts it (PR-05).
    if (action === 'resolve_claim') {
      if (!claim_id) {
        return NextResponse.json({ error: 'claim_id is required' }, { status: 400 });
      }

      const refundNum = refund_amount ? Number(refund_amount) : 0;
      if (!Number.isFinite(refundNum) || refundNum < 0) {
        return NextResponse.json({ error: 'Refund amount must be a positive number.' }, { status: 400 });
      }
      // Make It Right account credit (client 2026-10-10): comes off the customer's next order
      const creditNum = credit_amount ? Number(credit_amount) : 0;
      if (!Number.isFinite(creditNum) || creditNum < 0 || creditNum > 1000) {
        return NextResponse.json({ error: 'Credit must be between $0 and $1,000.' }, { status: 400 });
      }

      const { data: claim } = await supabase
        .from('claims')
        .select('id, order_id, customer_id, status, refund_amount, square_refund_id')
        .eq('id', claim_id)
        .maybeSingle();
      if (!claim) {
        return NextResponse.json({ error: 'Claim not found' }, { status: 404 });
      }

      const actorLabel = auth.customer?.full_name ? `Mission Control (${auth.customer.full_name})` : 'Mission Control Operator';
      let refundId: string | null = null;

      if (refundNum > 0) {
        if (claim.square_refund_id || claim.status === 'refunded') {
          return NextResponse.json({ error: 'This claim has already been refunded.' }, { status: 409 });
        }
        const { data: claimOrder } = await supabase
          .from('orders')
          .select('id, order_number, total, payment_status, payment_id, refunded_amount')
          .eq('id', claim.order_id)
          .maybeSingle();
        if (!claimOrder) {
          return NextResponse.json({ error: 'The order for this claim was not found.' }, { status: 404 });
        }

        const refund = await refundOrder(supabase, claimOrder, {
          amount: refundNum,
          // One refund per claim, ever (Square limits keys to 45 characters)
          idempotencyKey: `clm_${String(claim.id).replace(/-/g, '')}`.slice(0, 45),
          reason: `Make It Right claim (Order #${claimOrder.order_number || claimOrder.id.slice(0, 8)})`,
          actorLabel,
        });
        if (!refund.ok) {
          return NextResponse.json({ error: refund.error }, { status: refund.status });
        }
        refundId = refund.refundId;
      }

      const formattedNotes = refundNum > 0
        ? `[Refund of $${refundNum.toFixed(2)} issued, Square Refund ${refundId}] ${resolution_notes || 'Resolved under Make It Right guarantee.'}`
        : (resolution_notes || 'Resolved under 100% Make It Right guarantee.');

      const finalStatus = refundNum > 0 ? 'refunded' : (claim_status === 'refunded' ? 'resolved' : (claim_status || 'resolved'));

      const { data: updatedClaim, error: claimErr } = await supabase
        .from('claims')
        .update({
          status: finalStatus,
          resolution_notes: formattedNotes,
          ...(refundNum > 0 ? { refund_amount: Number(refundNum.toFixed(2)), square_refund_id: refundId } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', claim_id)
        .select('id, status, resolution_notes, updated_at')
        .single();

      if (claimErr) {
        if (refundId) {
          console.error(`[Claims] Refund ${refundId} issued but claim ${claim_id} not updated:`, claimErr);
          reportError('claims/refund', claimErr, { alert: true, details: `Square refund ${refundId} issued but claim ${claim_id} not updated` });
        }
        return apiError('api/mission-control', claimErr, 500);
      }

      if (creditNum > 0) {
        const { error: creditErr } = await supabase.from('customer_credits').insert({
          customer_id: claim.customer_id,
          amount: Number(creditNum.toFixed(2)),
          reason: 'make_it_right',
          order_id: claim.order_id,
          note: `Make It Right credit for claim ${String(claim_id).slice(0, 8)}`,
          created_by: auth.customer?.email || 'admin',
        });
        if (creditErr) return apiError('api/mission-control', creditErr, 500);
      }

      await recordAdminAction(supabase, {
        actor: auth.customer,
        action: refundNum > 0 ? 'claim.refund' : 'claim.resolve',
        targetType: 'claim',
        targetId: String(claim_id),
        details: {
          order_id: claim.order_id,
          status: finalStatus,
          ...(refundNum > 0 ? { refund_amount: Number(refundNum.toFixed(2)), square_refund_id: refundId } : {}),
          ...(creditNum > 0 ? { credit_amount: Number(creditNum.toFixed(2)) } : {}),
        },
        ip: getClientIp(request),
      });

      return NextResponse.json({ success: true, claim: updatedClaim, refund_id: refundId });
    }

    // 3. Payment Hold recovery (PR-04): retry the saved card, or record a payment taken in
    // the Square Dashboard. Both are logged with the admin's name.
    if (action === 'retry_charge' || action === 'mark_paid_external') {
      if (!order_id) {
        return NextResponse.json({ error: 'order_id is required' }, { status: 400 });
      }
      const { data: heldOrder } = await supabase
        .from('orders')
        .select('id, order_number, total, amount_due, payment_id, payment_status, square_customer_id, square_card_id')
        .eq('id', order_id)
        .maybeSingle();
      if (!heldOrder) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }

      const actorLabel = auth.customer?.full_name ? `Mission Control (${auth.customer.full_name})` : 'Mission Control Operator';
      const result =
        action === 'retry_charge'
          ? await chargeHeldOrder(supabase, heldOrder, { keyPrefix: 'rty', actorLabel })
          : await markHeldOrderPaid(supabase, heldOrder, {
              squarePaymentId: String(body.square_payment_id || ''),
              actorLabel,
            });

      await recordAdminAction(supabase, {
        actor: auth.customer,
        action: action === 'retry_charge' ? 'payment.retry_charge' : 'payment.mark_paid_external',
        targetType: 'order',
        targetId: heldOrder.id,
        details: {
          order_number: heldOrder.order_number,
          outcome: result.ok ? 'paid' : 'refused',
          ...(result.ok ? { payment_id: result.paymentId, amount: result.amount } : { error: result.error }),
        },
        ip: getClientIp(request),
      });

      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }
      return NextResponse.json({ success: true, payment_id: result.paymentId, amount: result.amount });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: unknown) {
    console.error('Mission control action error:', err);
    return apiError('api/mission-control', err, 500);
  }
}
