import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { messagingService } from '@/lib/messaging';
import {
  WASH_FOLD_PRICE_PER_LB,
  WASH_FOLD_MINIMUM_LBS,
  DRY_CLEAN_PRICES,
  PROMO_CODE_LAUNCH,
  PROMO_DISCOUNT_PERCENT,
  calculateOrderFinancials,
  getAppBaseUrl,
} from '@/lib/constants';
import { captureOrderPayment, releaseOrderHold } from '@/lib/payment-capture';
import { applyCreditToOrder, previewCreditForOrder } from '@/lib/referrals';
import { founderStatus, planDiscountFor } from '@/lib/founding';
import { resolveAndUploadPhotoUrl, withSignedPhotoUrls } from '@/lib/storage';
import { withStaffPreferences } from '@/lib/care-preferences';
import type { MessagePayload } from '@/lib/messaging/templates';
import { apiError } from '@/lib/api-errors';
import { checkIntakeAllowed } from '@/lib/order-lifecycle';
import { texasDate, texasDayStartUtc } from '@/lib/texas-time';
import { runAfterResponse } from '@/lib/after-response';
import { reportError } from '@/lib/error-reporting';
import type { Database } from '@/types/database';
import { priceIntakeLine } from '@/lib/intake-quote';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { recordRepConversion } from '@/lib/rep-payouts';
import { getIntakeThreshold, isOverEstimate } from '@/lib/intake-threshold';
import { chargeLimit, needsApproval } from '@/lib/total-approval';


const IntakeSchema = z.object({
  order_id: z.guid('A valid order_id is required'),
  weight_lbs: z.number({ message: 'Weight must be a number of pounds' }).min(0, 'Weight cannot be negative').max(500, 'Weight looks too high; please re-check the scale').default(0),
  dry_clean_items: z
    .array(
      z.object({
        garment_type: z.string().min(1).max(100),
        quantity: z.number().int().min(0).max(500),
        notes: z.string().max(500).optional(),
        /** Staff quote for a "from" item (lib/intake-quote.ts checks it) */
        quoted_unit_price: z.number({ message: 'The quoted price must be a number' }).positive().optional(),
      })
    )
    .max(100)
    .default([]),
  photos: z
    .array(z.object({ photo_url: z.string().min(1), condition_notes: z.string().max(1000).optional() }))
    .max(20)
    .default([]),
  intake_notes: z.string().max(2000).default(''),
  /** Work out the charge and return it: nothing is saved, charged or sent */
  preview: z.boolean().default(false),
  // Alterations booked with the order (kept as booked): the confirmed price for "from" items
  alteration_lines: z
    .array(z.object({ item_id: z.guid(), confirmed_unit_price: z.number().positive().optional() }))
    .max(30)
    .default([]),
});

export const dynamic = 'force-dynamic';

const PAYMENT_ID_FIELDS = ['payment_id', 'hold_payment_id', 'square_customer_id', 'square_card_id'];
function withoutPaymentIds<T extends object>(order: T): T {
  return Object.fromEntries(Object.entries(order).filter(([key]) => !PAYMENT_ID_FIELDS.includes(key))) as T;
}

export async function GET(request: Request) {
  try {
    // Verify intake specialist or admin authorization
    const auth = await verifyApiAuth(['intake_staff', 'admin'], request);
    if (auth.errorResponse) return auth.errorResponse;

    const supabase = createAdminClient();

    // Only what the station shows, filtered and capped in SQL (PR-14): the queue of picked-up
    // bags, the 50 most recently inspected orders, and today's inspection count.
    const intakeSelect = `
        *,
        customer:customers!customer_id(id, full_name, preferences:customer_preferences(starch_level, fold_vs_hang, detergent_sensitivity)),
        address:addresses(*),
        items:order_items(*),
        photos:garment_photos(*)
      `;
    const todayStart = texasDayStartUtc(texasDate()); // Dallas calendar day (PR-13)
    const [queueRes, historyRes, todayRes, matchReadyRes, handoverRes] = await Promise.all([
      supabase.from('orders').select(intakeSelect).eq('status', 'picked_up').order('created_at', { ascending: true }),
      supabase
        .from('orders')
        .select(intakeSelect)
        .in('status', ['weighed_itemized', 'in_cleaning', 'match_ready_check', 'out_for_delivery', 'delivered'])
        .order('updated_at', { ascending: false })
        .limit(50),
      supabase
        .from('order_events')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'weighed_itemized')
        .gte('timestamp', todayStart),
      // At the plant or back for the Match-Ready Check (client 2026-10-14), oldest first
      supabase
        .from('orders')
        .select(intakeSelect)
        .in('status', ['in_cleaning', 'match_ready_check'])
        .order('updated_at', { ascending: true })
        .limit(100),
      // Weighed and waiting to be handed to the plant (client 2026-12-01), oldest first
      supabase.from('orders').select(intakeSelect).eq('status', 'weighed_itemized').order('updated_at', { ascending: true }).limit(100),
    ]);

    if (queueRes.error || historyRes.error) {
      console.error('Intake GET error:', queueRes.error || historyRes.error);
      return NextResponse.json({ queue: [], intakeHistory: [], todayIntakeCount: 0, matchReady: [] });
    }

    // Starch, fold/hang and detergent from the customer's Preferences (P05 AR-03)
    // Only the owner gets Square identifiers; everyone else sees only today's finished
    // intakes, so the history is never a customer list (client 2026-12-01)
    const isAdmin = auth.customer?.role === 'admin';
    const forStation = <T extends Parameters<typeof withStaffPreferences>[0] & object>(o: T) => {
      const row = withStaffPreferences(o, 'intake');
      return isAdmin ? row : withoutPaymentIds(row);
    };
    const queue = (queueRes.data || []).map(forStation);
    const intakeHistory = (historyRes.data || []).filter((o) => isAdmin || Date.parse(o.updated_at) >= Date.parse(todayStart)).map(forStation);
    const todayIntakeCount = todayRes.count ?? 0;
    const matchReady = (matchReadyRes.data || []).map(forStation);
    const handover = (handoverRes.data || []).map(forStation);

    return NextResponse.json(await withSignedPhotoUrls({ queue, intakeHistory, todayIntakeCount, matchReady, handover }));
  } catch (err) {
    console.error('Intake API error:', err);
    return NextResponse.json({ queue: [], intakeHistory: [], todayIntakeCount: 0 }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await verifyApiAuth(['intake_staff', 'admin'], request);
    if (auth.errorResponse) return auth.errorResponse;

    const parsed = IntakeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Please check the intake details.' },
        { status: 400 }
      );
    }
    const { order_id, weight_lbs, dry_clean_items, photos, intake_notes, alteration_lines, preview } = parsed.data;

    const supabase = createAdminClient();

    // 1. Fetch current order
    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select(`
        id,
        order_number,
        order_type,
        status,
        pickup_date,
        pickup_window,
        delivery_date,
        delivery_window,
        weight_lbs,
        total,
        discount_amount,
        express_tier,
        promo_code,
        referral_code,
        referral_discount,
        intro_discount,
        order_two_discount,
        customer_id,
        frequency,
        extended_reach_fee,
        payment_status,
        payment_id,
        square_customer_id,
        square_card_id,
        hold_payment_id,
        hold_amount,
        hold_status,
        hold_expires_at,
        notes,
        customer:customers!customer_id(id, full_name, phone, email)
      `)
      .eq('id', order_id)
      .maybeSingle();

    if (orderErr || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    // Business rule: intake runs on a picked-up bag, or re-weighs a weighed order that
    // hasn't been charged yet. Never on paid, cancelled or delivered orders (PR-02).
    const intakeCheck = checkIntakeAllowed(order.status, order.payment_status, {
      alreadyCaptured: Boolean(order.payment_id) || order.hold_status === 'captured',
    });
    if (!intakeCheck.ok) {
      return NextResponse.json({ error: intakeCheck.error }, { status: order.status === 'booked' ? 400 : 409 });
    }

    // A wash & fold order can't be finalized without a weight (client 2026-12-01)
    if (order.order_type === 'wash_fold' && weight_lbs <= 0) {
      return NextResponse.json({ error: "Weigh the wash & fold laundry first: the weight can't be 0 lbs." }, { status: 400 });
    }

    // 2. Calculate Pricing
    // Wash & fold is billed only when laundry was actually weighed (15 lb minimum applies then).
    // A "Both" order that arrives with dry cleaning only is not charged for laundry (PR-03).
    let washFoldSubtotal = 0;
    if (weight_lbs > 0) {
      const billedWeight = Math.max(WASH_FOLD_MINIMUM_LBS, weight_lbs);
      washFoldSubtotal = Number((billedWeight * WASH_FOLD_PRICE_PER_LB).toFixed(2));
    }

    let dryCleanSubtotal = 0;
    const orderItemsToInsert: Array<{
      order_id: string;
      garment_type: string;
      service_type: 'dry_clean' | 'wash_fold';
      quantity: number;
      unit_price: number;
      subtotal: number;
      notes?: string;
      quote_status?: 'awaiting_approval' | 'within_band';
      quoted_unit_price?: number;
      quote_requested_at?: string;
    }> = [];
    /** Quotes above the 25% band: sent to the customer, not charged now (client 2026-10-06) */
    const quotesForApproval: Array<{ item: string; quantity: number; listed: number; quoted: number }> = [];
    const nowIso = new Date().toISOString();

    if (washFoldSubtotal > 0) {
      orderItemsToInsert.push({
        order_id: order.id,
        garment_type: 'wash_fold',
        service_type: 'wash_fold',
        quantity: 1,
        unit_price: WASH_FOLD_PRICE_PER_LB,
        subtotal: washFoldSubtotal,
        notes: weight_lbs < WASH_FOLD_MINIMUM_LBS
          ? `${weight_lbs} lbs wash & fold laundry (${WASH_FOLD_MINIMUM_LBS} lb minimum)`
          : `${weight_lbs} lbs wash & fold laundry`,
      });
    }

    // Catalog prices, or a staff quote for "from" items, checked before the card is charged
    const intakeQuotes: Array<{ item: string; quantity: number; listed: number; quoted: number }> = [];
    for (const item of dry_clean_items) {
      const qty = item.quantity;
      // Laundry is billed by weight above, never again as an item
      if (qty <= 0 || item.garment_type === 'wash_fold') continue;
      const priceMeta = DRY_CLEAN_PRICES[item.garment_type];
      const line = priceIntakeLine(item.garment_type, qty, item.quoted_unit_price, { allowApproval: true });
      if (!line.ok) {
        return NextResponse.json({ error: line.error }, { status: 400 });
      }
      dryCleanSubtotal += line.subtotal;
      const label = priceMeta ? priceMeta.label : item.garment_type;
      if (line.quote) intakeQuotes.push({ item: label, quantity: qty, ...line.quote });
      if (line.quote && line.awaitingApproval) quotesForApproval.push({ item: label, quantity: qty, ...line.quote });
      const quoteNote = line.quote
        ? line.awaitingApproval
          ? `Quote $${line.quote.quoted.toFixed(2)} each (from $${line.quote.listed.toFixed(2)}) awaiting the customer's OK`
          : `Quoted at intake: $${line.quote.quoted.toFixed(2)} each (from $${line.quote.listed.toFixed(2)})`
        : '';

      orderItemsToInsert.push({
        order_id: order.id,
        garment_type: label,
        service_type: 'dry_clean',
        quantity: qty,
        unit_price: line.unitPrice,
        subtotal: line.subtotal,
        notes: [quoteNote, item.notes].filter(Boolean).join(' · ') || undefined,
        ...(line.quote
          ? line.awaitingApproval
            ? { quote_status: 'awaiting_approval' as const, quoted_unit_price: line.quote.quoted, quote_requested_at: nowIso }
            : { quote_status: 'within_band' as const, quoted_unit_price: line.quote.quoted }
          : {}),
      });
    }

    // Alterations stay as booked (with their fit instructions); fixed prices are charged now,
    // "from" prices as confirmed here: within 25% charged now, higher sent for approval
    const { data: bookedAlterations } = await supabase
      .from('order_items')
      .select('id, garment_type, quantity, unit_price, notes, quote_status')
      .eq('order_id', order.id)
      .eq('service_type', 'alteration');
    const alterationUpdates: Array<{ id: string; values: Database['public']['Tables']['order_items']['Update'] }> = [];
    let alterationSubtotal = 0;
    for (const booked of bookedAlterations || []) {
      // Already decided by the customer (a re-weigh before charging): keep as is
      if (['approved', 'declined', 'returned'].includes(booked.quote_status)) continue;
      const confirmed = alteration_lines.find((l) => l.item_id === booked.id)?.confirmed_unit_price;
      const line = priceIntakeLine(booked.garment_type, booked.quantity, confirmed, { allowApproval: true });
      if (!line.ok) {
        return NextResponse.json({ error: line.error }, { status: 400 });
      }
      alterationSubtotal += line.subtotal;
      const label = DRY_CLEAN_PRICES[booked.garment_type]?.label || booked.garment_type;
      if (line.quote) intakeQuotes.push({ item: label, quantity: booked.quantity, ...line.quote });
      if (line.quote && line.awaitingApproval) quotesForApproval.push({ item: label, quantity: booked.quantity, ...line.quote });
      alterationUpdates.push({
        id: booked.id,
        values: line.awaitingApproval
          ? { quote_status: 'awaiting_approval', quoted_unit_price: line.quote?.quoted, quote_requested_at: nowIso, quote_reminder_stage: 0, subtotal: 0 }
          : {
              unit_price: line.unitPrice,
              subtotal: line.subtotal,
              ...(DRY_CLEAN_PRICES[booked.garment_type]?.fromPrice
                ? { quote_status: 'within_band', quoted_unit_price: line.unitPrice }
                : {}),
            },
      });
    }

    const subtotal = Number((washFoldSubtotal + dryCleanSubtotal + alterationSubtotal).toFixed(2));

    // Final total uses the same rules as booking (SEC-06): Express surcharge, promo and
    // recurring-plan discounts as percentages of the weighed subtotal, environmental fee, tax.
    let promoDiscountPercent = 0;
    let promoDiscountAmount: number | undefined;
    if (order.promo_code === PROMO_CODE_LAUNCH) {
      promoDiscountPercent = PROMO_DISCOUNT_PERCENT;
    } else if (order.promo_code) {
      const { data: promoRow } = await supabase
        .from('promo_codes')
        .select('discount_type, discount_value')
        .eq('code', order.promo_code)
        .maybeSingle();
      if (promoRow?.discount_type === 'fixed') {
        promoDiscountAmount = Number(promoRow.discount_value) || 0;
      } else if (promoRow) {
        promoDiscountPercent = Number(promoRow.discount_value) || 0;
      }
    }
    // A friend's referral code: $15 off this first order, as booked (client 2026-10-10)
    if (Number(order.referral_discount) > 0) promoDiscountAmount = Number(order.referral_discount);
    // A rep code's $15 off a first order, as booked (client 2026-12-18); it won over any promo
    if (Number(order.intro_discount) > 0) {
      promoDiscountPercent = 0;
      promoDiscountAmount = Number(order.intro_discount);
    }
    // Order two's automatic $10, as booked (client 2026-10-14)
    if (Number(order.order_two_discount) > 0) {
      promoDiscountPercent = 0;
      promoDiscountAmount = Number(order.order_two_discount);
    }
    // The recurring plan is saved on the order (20261007_zones_extended_reach); older orders
    // have it only in the notes ("Recurring Plan: Weekly | Bi-Weekly")
    const frequency =
      order.frequency === 'weekly' || order.frequency === 'biweekly'
        ? order.frequency
        : order.notes?.includes('Recurring Plan: Bi-Weekly')
          ? 'biweekly'
          : order.notes?.includes('Recurring Plan: Weekly')
            ? 'weekly'
            : 'one_time';

    // A Founding member's plan rate is locked for life (client 2026-10-10)
    const founder = frequency !== 'one_time' && order.customer_id ? await founderStatus(supabase, order.customer_id) : null;
    const financials = calculateOrderFinancials({
      planDiscountPercent: founder?.active && frequency !== 'one_time' ? planDiscountFor(frequency, founder) : undefined,
      subtotal,
      isExpress: order.express_tier === 'express_24hr',
      discountPercent: promoDiscountPercent,
      discountAmount: promoDiscountAmount,
      frequency,
      // Zone 5 delivery fee as booked (Routine discount already applied)
      extendedReachFee: Number(order.extended_reach_fee) || 0,
      // The plan discount doesn't apply to alterations (client 2026-10-08)
      alterationSubtotal,
    });
    const finalTotal = financials.finalTotal;

    // Well above the estimate (client 2026-12-01): a note or photo, and the customer hears first.
    // Only on the first intake, while the order total is still the estimate
    const estimate = Number(order.total) || 0;
    const overEstimate = order.status === 'picked_up' && isOverEstimate(estimate, finalTotal, await getIntakeThreshold(supabase));

    // Above the card hold, nothing is charged until the customer says yes (client 2026-12-01)
    const holdLimit = chargeLimit(order);
    const awaitingApproval = needsApproval(finalTotal, holdLimit) && ['authorized', 'pending', 'failed'].includes(order.payment_status || 'pending');

    if (preview) {
      const chargeable = ['authorized', 'pending', 'failed'].includes(order.payment_status || 'pending');
      const credit = chargeable && order.customer_id ? await previewCreditForOrder(supabase, order.customer_id, order.id, finalTotal) : 0;
      return NextResponse.json({
        preview: true,
        estimate,
        over_estimate: overEstimate,
        needs_approval: awaitingApproval,
        hold_limit: holdLimit,
        subtotal,
        express_surcharge: financials.expressSurcharge,
        discount: financials.discountAmount,
        delivery_fee: financials.extendedReachFee,
        environmental_fee: financials.environmentalFee,
        sales_tax: financials.salesTax,
        total: finalTotal,
        credit,
        to_charge: Math.round((finalTotal - credit) * 100) / 100,
      });
    }

    if ((overEstimate || awaitingApproval) && !intake_notes.trim() && photos.length === 0) {
      return NextResponse.json({ error: `This is well above the ${awaitingApproval ? 'card hold' : `$${estimate.toFixed(2)} estimate`}: add a note or a photo first.` }, { status: 400 });
    }
    // Above the hold, the approval request (after saving) is the customer's message instead
    if (overEstimate && !awaitingApproval) {
      // Sent and awaited before anything is saved or charged
      const who = (Array.isArray(order.customer) ? order.customer[0] : order.customer) as { full_name?: string; phone?: string; email?: string } | null;
      const number = order.order_number || order.id.slice(0, 8);
      const reason = intake_notes.trim();
      const told = await messagingService
        .dispatchStageNotification({
          orderId: order.id,
          orderNumber: number,
          customerName: who?.full_name || 'Valued Customer',
          customerPhone: who?.phone || '',
          ...(who?.phone ? {} : { smsConsent: false }),
          customerEmail: who?.email,
          stage: 'weighed_itemized',
          pickupDate: order.pickup_date,
          pickupWindow: order.pickup_window,
          deliveryDate: order.delivery_date,
          deliveryWindow: order.delivery_window,
          total: finalTotal,
          trackingUrl: `${getAppBaseUrl()}/track/${order.id}`,
          customTitle: 'Your total is higher than the estimate',
          customMessage: `First Eleven Cleaners: After counting order #${number}, the total is $${finalTotal.toFixed(2)} (estimate $${estimate.toFixed(2)}).${reason ? ` Note: ${reason.slice(0, 200)}` : ' See the intake photo at the link.'} We'll charge your card on file now. Questions? Just reply. ${getAppBaseUrl()}/track/${order.id}`,
        })
        .catch((err: unknown) => {
          reportError('api/intake', err, { details: `Order ${number}: over-estimate message not sent` });
          return null;
        });
      if (!told?.success) {
        return NextResponse.json({ error: "The customer couldn't be told about the higher total, so nothing was charged. Please try again." }, { status: 502 });
      }
    }

    // 3. Replace the cleaning lines with the weighed itemization; alteration lines (with their
    // fit instructions) are kept and updated in place
    await supabase.from('order_items').delete().eq('order_id', order.id).neq('service_type', 'alteration');
    if (orderItemsToInsert.length > 0) {
      await supabase.from('order_items').insert(orderItemsToInsert);
    }
    for (const update of alterationUpdates) {
      await supabase.from('order_items').update(update.values).eq('id', update.id).eq('order_id', order.id);
    }

    // Everything saved below carries this person's name (client 2026-12-01)
    const intakeAuthor = auth.customer?.full_name ? `Central Intake (${auth.customer.full_name})` : 'Central Intake Station';

    // 4. Insert Garment Photos (Resolving base64 to Supabase Storage CDN)
    let unsavedPhotoCount = 0;
    let savedPhotoUrls: string[] = [];
    if (Array.isArray(photos) && photos.length > 0) {
      const resolvedPhotos = await Promise.all(
        photos.map(async (p) => {
          const resolvedUrl = await resolveAndUploadPhotoUrl(p.photo_url, order.id, 'intake');
          if (!resolvedUrl) return null; // never store a raw data URL (PR-06)
          return {
            order_id: order.id,
            photo_type: 'intake',
            photo_url: resolvedUrl,
            condition_notes: p.condition_notes || intake_notes || 'Intake Passport Verification',
            captured_by: intakeAuthor,
          };
        })
      );

      const photosToInsert = resolvedPhotos.filter((p): p is NonNullable<typeof p> => p !== null);
      unsavedPhotoCount = photos.length - photosToInsert.length;
      savedPhotoUrls = photosToInsert.map((p) => p.photo_url);
      if (photosToInsert.length > 0) {
        await supabase.from('garment_photos').insert(photosToInsert);
      }
    }

    // 5. Automatic capture of the actual total: from the card hold, or the card on file
    // (client 2026-10-06, Part A). A decline makes the order Payment Needed.
    let paymentStatus = order.payment_status || 'pending';
    let paymentId = order.payment_id;
    let capture: Awaited<ReturnType<typeof captureOrderPayment>> | null = null;

    // Account credit (referral rewards, Make It Right; client 2026-10-10) comes off what the
    // card is charged; the order total stays the full price
    let creditApplied = 0;
    if (!awaitingApproval && finalTotal > 0 && (paymentStatus === 'authorized' || paymentStatus === 'pending' || paymentStatus === 'failed')) {
      creditApplied = order.customer_id ? await applyCreditToOrder(supabase, order.customer_id, order.id, finalTotal, intakeAuthor) : 0;
      const toCharge = Math.round((finalTotal - creditApplied) * 100) / 100;
      if (toCharge <= 0) {
        await releaseOrderHold(supabase, order, 'paid in full with account credit');
        paymentStatus = 'charged';
        capture = { paymentStatus: 'charged', paymentId: null, amountDue: 0, note: `Paid in full with $${creditApplied.toFixed(2)} of account credit.` };
      } else {
        capture = await captureOrderPayment(supabase, order, toCharge);
        paymentStatus = capture.paymentStatus;
        paymentId = capture.paymentId ?? paymentId;
      }
      await supabase.from('order_events').insert({
        order_id: order.id,
        status: capture.paymentStatus === 'charged' ? 'charged' : 'payment_failed',
        note: creditApplied > 0 && toCharge > 0 ? `$${creditApplied.toFixed(2)} of account credit used. ${capture.note}` : capture.note,
        triggered_by: `Square Web Payments (Intake Auto-Charge, ${auth.customer?.full_name || 'Intake'})`,
      });
    }

    const isPaymentFailed = paymentStatus === 'failed';

    // 6. Update Order Record with weighed & itemized data + payment status
    const amountDue = capture?.amountDue ?? 0;
    const effectiveNotes = isPaymentFailed
      ? `[PAYMENT NEEDED: $${amountDue.toFixed(2)} declined] ${order.notes || ''}`.trim()
      : order.notes; // intake notes never replace the customer's instructions

    const { data: updatedRows, error: updateErr } = await supabase
      .from('orders')
      .update({
        weight_lbs: weight_lbs || null,
        subtotal,
        express_surcharge: financials.expressSurcharge,
        discount_amount: financials.discountAmount,
        environmental_fee: financials.environmentalFee, // PR-15
        sales_tax: financials.salesTax,
        total: finalTotal,
        credit_applied: creditApplied,
        status: 'weighed_itemized',
        total_approval: awaitingApproval ? 'awaiting' : null,
        total_approval_requested_at: awaitingApproval ? new Date().toISOString() : null,
        payment_status: paymentStatus,
        payment_id: paymentId,
        amount_due: amountDue,
        ...(capture?.holdStatus ? { hold_status: capture.holdStatus } : {}),
        // Payment Needed starts the reminder ladder (24 h reminder, 48 h staff call, 7 days owner)
        ...(isPaymentFailed
          ? { payment_needed_since: new Date().toISOString(), payment_reminder_stage: 0 }
          : { payment_needed_since: null, payment_reminder_stage: 0 }),
        notes: effectiveNotes,
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .eq('status', order.status)
      .select('id');

    if (updateErr || !updatedRows || updatedRows.length === 0) {
      // The card may already have been charged above; the Square payment ID is in the logs and events
      console.error(`[Intake] Order ${order.id} changed during intake or could not be saved (payment ${paymentStatus}, ${paymentId}):`, updateErr);
      reportError('api/intake', updateErr || 'Order changed during intake', { alert: true, details: `Order ${order.order_number || order.id}: payment ${paymentStatus} ${paymentId || ''}; check Square before retrying` });
      return NextResponse.json(
        { error: 'This order changed while intake was running. Refresh the queue and check the order before retrying.' },
        { status: 409 }
      );
    }

    // Staff-quoted prices are money decisions: record who quoted what (PR-24)
    if (intakeQuotes.length > 0) {
      await recordAdminAction(supabase, {
        actor: auth.customer,
        action: 'order.intake_price_quote',
        targetType: 'order',
        targetId: order.id,
        details: { order_number: order.order_number, quotes: intakeQuotes, subtotal },
        ip: getClientIp(request),
      });
    }

    await recordAdminAction(supabase, {
      actor: auth.customer,
      action: 'order.intake_finalize',
      targetType: 'order',
      targetId: order.id,
      details: { order_number: order.order_number, total: finalTotal, payment_status: paymentStatus },
      ip: getClientIp(request),
    });

    // Charged: a rep-coded customer's first order is now a verified first order (client 2026-10-14)
    if (paymentStatus === 'charged') await recordRepConversion(supabase, order.id);

    // 7. Log Timeline Events
    await supabase.from('order_events').insert({
      order_id: order.id,
      status: 'weighed_itemized',
      note: isPaymentFailed
        ? `Intake Complete: ${weight_lbs} lbs, ${orderItemsToInsert.filter((i) => i.service_type === 'dry_clean').length} dry clean lines itemized ($${subtotal.toFixed(2)}). PAYMENT NEEDED: $${amountDue.toFixed(2)} declined. Cleaning continues; delivery waits until paid.`
        : `Intake Complete: ${weight_lbs} lbs, ${orderItemsToInsert.filter((i) => i.service_type === 'dry_clean').length} dry clean lines itemized. Subtotal: $${subtotal.toFixed(2)}. Ready for master eco-cleaning.`,
      triggered_by: intakeAuthor,
    });
    if (intake_notes.trim()) {
      await supabase.from('order_events').insert({ order_id: order.id, status: 'weighed_itemized', note: `Intake condition notes: ${intake_notes.trim()}`, triggered_by: intakeAuthor });
    }

    if (awaitingApproval) {
      await supabase.from('order_events').insert({
        order_id: order.id,
        status: 'total_approval',
        note: `Total $${finalTotal.toFixed(2)} is above the $${(holdLimit ?? 0).toFixed(2)} card hold: waiting for the customer's OK. Nothing charged.`,
        triggered_by: intakeAuthor,
      });
    }

    // 8. Dispatch Notification
    const wasAlreadyAdvanced = order.status === 'in_cleaning' || order.status === 'match_ready_check' || order.status === 'out_for_delivery' || order.status === 'delivered';

    if (!wasAlreadyAdvanced) {
      const rawCustomer = order.customer;
      const customer = (Array.isArray(rawCustomer) ? rawCustomer[0] : rawCustomer) as { full_name?: string; phone?: string; email?: string } | null;
      const origin = getAppBaseUrl();
      const primaryPhotoUrl = savedPhotoUrls[0];

      // Payment Needed (Part A): Eleven asks for a new card; cleaning goes on, delivery waits
      const approvalText = awaitingApproval
        ? `First Eleven Cleaners: After counting order #${order.order_number || order.id.slice(0, 8)}, the total is $${finalTotal.toFixed(2)}, above the $${(holdLimit ?? 0).toFixed(2)} held on your card.${intake_notes.trim() ? ` Note: ${intake_notes.trim().slice(0, 200)}` : ' See the intake photo at the link.'} We haven't charged you. Approve or decline here: ${origin}/track/${order.id}`
        : undefined;
      const customAlertText = approvalText ?? (isPaymentFailed
        ? `⚠️ Eleven at First Eleven Cleaners: Order #${order.order_number || order.id.slice(0, 8)} is weighed & itemized ($${finalTotal.toFixed(2)}), but your card was declined for $${amountDue.toFixed(2)}. We're cleaning your order now; we'll deliver it as soon as it's paid. Add a new card securely here: ${origin}/track/${order.id}`
        : undefined);

      const payload: MessagePayload = {
        orderId: order.id,
        orderNumber: order.order_number || order.id.slice(0, 8),
        customerName: customer?.full_name || 'Valued Customer',
        customerPhone: customer?.phone || '',
        // No phone on file: email only, never a placeholder number (PR-22)
        ...(customer?.phone ? {} : { smsConsent: false }),
        customerEmail: customer?.email,
        stage: 'weighed_itemized',
        pickupDate: order.pickup_date,
        pickupWindow: order.pickup_window,
        deliveryDate: order.delivery_date,
        deliveryWindow: order.delivery_window,
        weightLbs: weight_lbs || null,
        itemCount: orderItemsToInsert.filter((i) => i.service_type === 'dry_clean').reduce((acc, i) => acc + i.quantity, 0),
        total: finalTotal,
        photoUrl: primaryPhotoUrl,
        trackingUrl: `${origin}/track/${order.id}`,
        customMessage: customAlertText,
        ...(isPaymentFailed ? { customTitle: '💳 Payment Needed' } : awaitingApproval ? { customTitle: 'Your OK is needed' } : {}),
      };

      runAfterResponse(() => messagingService.dispatchStageNotification(payload), 'intake notification');

      // Quotes above the 25% band: the customer approves or declines from the tracking link or
      // their dashboard; the rest of the order goes ahead either way (client 2026-10-06)
      if (quotesForApproval.length > 0) {
        const lines = quotesForApproval
          .map((q) => `${q.quantity > 1 ? `${q.quantity}x ` : ''}${q.item}: $${q.quoted.toFixed(2)}${q.quantity > 1 ? ' each' : ''} (listed from $${q.listed.toFixed(2)})`)
          .join('; ');
        const quotePayload: MessagePayload = {
          ...payload,
          customTitle: '🧵 Your quote needs your OK',
          customMessage: `Eleven at First Eleven Cleaners: after inspecting Order #${order.order_number || order.id.slice(0, 8)} we priced ${lines}. That's more than 25% above the listed price, so we need your OK first. Approve or decline here: ${origin}/track/${order.id} Everything else in your order goes ahead; if you decline, the item comes back unaltered at no charge.`,
        };
        runAfterResponse(() => messagingService.dispatchStageNotification(quotePayload), 'quote notification');
      }
    }

    return NextResponse.json({
      success: true,
      order_id: order.id,
      status: 'weighed_itemized',
      payment_status: paymentStatus,
      payment_failed: isPaymentFailed,
      awaiting_approval: awaitingApproval,
      ...(auth.customer?.role === 'admin' ? { payment_id: paymentId } : {}),
      subtotal,
      total: finalTotal,
      quotes_awaiting_approval: quotesForApproval.length,
      warning: [
        quotesForApproval.length > 0
          ? `${quotesForApproval.length} quoted item(s) are more than 25% above the listed price: the customer has been asked to approve them, and they were not charged now.`
          : null,
        isPaymentFailed ? `The card was declined for $${amountDue.toFixed(2)}. The order is marked Payment Needed: cleaning can go ahead, delivery waits until it's paid.` : null,
        unsavedPhotoCount > 0 ? `${unsavedPhotoCount} photo(s) could not be saved. Please retake and re-upload them.` : null,
      ].filter(Boolean).join(' ') || undefined,
    });
  } catch (err: unknown) {
    console.error('Intake POST error:', err);
    return apiError('api/intake', err, 500);
  }
}
