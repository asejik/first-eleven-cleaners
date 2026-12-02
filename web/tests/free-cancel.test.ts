import { describe, it, expect } from 'vitest';
import { isLateCancel } from '@/lib/late-cancel';

// Client 2026-12-02: free to cancel for 15 minutes after booking, even inside the 2-hour window.
describe('15-minute free cancel', () => {
  // 4:00 PM Dallas on the day, an hour before the evening window
  const now = new Date('2026-12-02T22:00:00Z');
  const order = (created_at: string) => ({ pickup_date: '2026-12-02', pickup_window: 'evening', created_at });

  it('is free just after booking, and late afterwards', () => {
    expect(isLateCancel(order('2026-12-02T21:46:00Z'), now)).toBe(false);
    expect(isLateCancel(order('2026-12-02T21:44:00Z'), now)).toBe(true);
  });
});
