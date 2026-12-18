import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Client 2026-12-01: "If the final is above the 20% hold, wait for the customer's OK."
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
let order: Row;
let lockFails = false;
const writes: Array<{ table: string; values: Row }> = [];
const fake = {
  from: (table: string) => {
    let updating = false;
    const b: Record<string, unknown> = {
      select: () => b,
      eq: () => b,
      in: () => b,
      insert: (values: Row) => (writes.push({ table, values }), b),
      update: (values: Row) => ((updating = true), writes.push({ table, values }), b),
      maybeSingle: async () => ({ data: order, error: null }),
      then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: updating && lockFails ? [] : [{ id: 'o1' }], error: null }).then(resolve),
    };
    return b;
  },
};
const capture = vi.hoisted(() => vi.fn());
const textOwner = vi.hoisted(() => vi.fn());
vi.mock('@/lib/payment-capture', () => ({ captureOrderPayment: capture }));
vi.mock('@/lib/referrals', () => ({ applyCreditToOrder: async () => 0, rewardReferralIfDue: async () => {} }));
vi.mock('@/lib/rep-payouts', () => ({ recordRepConversion: vi.fn() }));
vi.mock('@/lib/staff-alerts', () => ({ textOwner }));
vi.mock('@/lib/error-reporting', () => ({ reportError: vi.fn() }));
vi.mock('@/lib/messaging', () => ({ messagingService: { dispatchStageNotification: vi.fn() } }));
vi.mock('@/lib/after-response', () => ({ runAfterResponse: () => undefined }));

import { chargeLimit, decideTotal, needsApproval } from '@/lib/total-approval';

const db = fake as never;
const decide = (decision: 'approve' | 'decline', total = 220) => decideTotal(db, { orderId: 'o1', decision, total });
const orderWrites = () => writes.filter((w) => w.table === 'orders').map((w) => w.values);

beforeEach(() => {
  writes.length = 0;
  lockFails = false;
  capture.mockReset().mockResolvedValue({ paymentStatus: 'charged', paymentId: 'p1', amountDue: 0, holdStatus: 'captured', note: 'Charged.' });
  textOwner.mockReset();
  order = { id: 'o1', order_number: 'F11-1', status: 'weighed_itemized', total: 220, total_approval: 'awaiting', customer_id: 'c1', customer: { full_name: 'Ada', phone: '+12145550100' } };
});

describe('the limit', () => {
  it('is the hold, or what the hold would have been on a first intake', () => {
    expect(chargeLimit({ hold_amount: 192.46, total: 400, status: 'picked_up' })).toBe(192.46);
    expect(chargeLimit({ hold_amount: null, total: 100, status: 'picked_up' })).toBe(120);
    expect(chargeLimit({ hold_amount: null, total: 100, status: 'weighed_itemized' })).toBeNull();
    expect(needsApproval(192.46, 192.46)).toBe(false);
    expect(needsApproval(192.47, 192.46)).toBe(true);
    expect(needsApproval(999, null)).toBe(false);
  });
});

describe('the customer answers', () => {
  it('approve charges the total once', async () => {
    expect(await decide('approve')).toMatchObject({ ok: true, charged: 220 });
    expect(capture).toHaveBeenCalledWith(db, order, 220);
    expect(orderWrites()).toContainEqual(expect.objectContaining({ payment_status: 'charged', hold_status: 'captured' }));
  });

  it('charges nothing on a second tap, a changed total, or when nothing is waiting', async () => {
    lockFails = true;
    expect(await decide('approve')).toMatchObject({ ok: false, status: 409 });
    lockFails = false;
    expect(await decide('approve', 200)).toMatchObject({ ok: false, status: 409 });
    order.total_approval = null;
    expect(await decide('approve')).toMatchObject({ ok: false, status: 409 });
    order = { ...order, total_approval: 'awaiting', status: 'cancelled' };
    expect(await decide('approve')).toMatchObject({ ok: false, status: 409 });
    expect(capture).not.toHaveBeenCalled();
  });

  it('decline charges nothing and tells the owner; they may still approve later', async () => {
    expect(await decide('decline')).toMatchObject({ ok: true });
    expect(capture).not.toHaveBeenCalled();
    expect(textOwner.mock.calls[0][1]).toContain('declined the total of $220.00');
    order.total_approval = 'declined';
    expect(await decide('approve')).toMatchObject({ ok: true });
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('a declined card becomes Payment Needed', async () => {
    capture.mockResolvedValue({ paymentStatus: 'failed', paymentId: null, amountDue: 220, note: 'Declined.' });
    expect(await decide('approve')).toMatchObject({ ok: true });
    expect(orderWrites()).toContainEqual(expect.objectContaining({ payment_status: 'failed', amount_due: 220 }));
  });
});
