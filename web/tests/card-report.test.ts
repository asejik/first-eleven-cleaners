import { describe, it, expect } from 'vitest';
import { buildCardReport } from '@/lib/card-report';

// ---------------------------------------------------------------------------
// Client 2026-12-18, the $15 card: per rep, how many new customers used the $15 off their
// first order, how many of those were delivered and paid, and the customers they named
// as the one who shared the card.
// ---------------------------------------------------------------------------
const reps = [
  { code: '1D-W1-JM', rep_name: 'Jamie M', kind: 'field' },
  { code: '1D-W1-DR', rep_name: 'Dee R', kind: 'driver' },
  { code: '1F-W2-QX', rep_name: 'Quiet Rep', kind: 'field' },
];

describe('$15 cards by rep', () => {
  it('counts the $15 used, delivered and paid, refunded, and the sharers named, paid and taken back', () => {
    const report = buildCardReport(
      {
        reps,
        orders: [
          { rep_code: '1D-W1-JM', status: 'delivered', payment_status: 'charged', intro_discount: 15 },
          { rep_code: '1D-W1-JM', status: 'in_cleaning', payment_status: 'charged', intro_discount: '15.00' },
          { rep_code: '1D-W1-JM', status: 'delivered', payment_status: 'refunded', intro_discount: 15 },
          // Cancelled, or no $15 (a promo won): not counted
          { rep_code: '1D-W1-JM', status: 'cancelled', payment_status: 'pending', intro_discount: 15 },
          { rep_code: '1D-W1-JM', status: 'delivered', payment_status: 'charged', intro_discount: 0 },
          { rep_code: '1D-W1-DR', status: 'delivered', payment_status: 'charged', intro_discount: 15 },
          // A code that isn't a rep's: left out
          { rep_code: 'ZZ-W9-ZZ', status: 'delivered', payment_status: 'charged', intro_discount: 15 },
        ],
        referrals: [
          { code: '1D-W1-JM', status: 'rewarded' },
          { code: '1D-W1-JM', status: 'pending' },
          { code: '1D-W1-JM', status: 'void' },
          { code: '1D-W1-DR', status: 'pending' },
        ],
      },
      30
    );
    expect(report.rows).toEqual([
      { code: '1D-W1-JM', repName: 'Jamie M', kind: 'field', used: 3, paid: 1, refunded: 1, discount: 45, sharers: 3, sharersPaid: 1, sharersVoid: 1 },
      { code: '1D-W1-DR', repName: 'Dee R', kind: 'driver', used: 1, paid: 1, refunded: 0, discount: 15, sharers: 1, sharersPaid: 0, sharersVoid: 0 },
    ]);
    expect(report.totals).toEqual({ used: 4, paid: 2, refunded: 1, discount: 60, sharers: 4, sharersPaid: 1, sharersVoid: 1 });
    expect(report.days).toBe(30);
  });

  it('a rep with nothing yet is left off', () => {
    expect(buildCardReport({ reps, orders: [], referrals: [] }, 0)).toEqual({
      days: 0,
      rows: [],
      totals: { used: 0, paid: 0, refunded: 0, discount: 0, sharers: 0, sharersPaid: 0, sharersVoid: 0 },
    });
  });
});
