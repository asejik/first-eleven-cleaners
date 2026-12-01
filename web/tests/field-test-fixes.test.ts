import { describe, it, expect } from 'vitest';
import { garmentLabel, orderTypeLabel, publicActor, publicPhotographer, isCharged } from '@/lib/order-labels';
import { todaysStops } from '@/lib/driver-today';

// Client field test 2026-12-01
describe('plain words', () => {
  it('reads item and order keys as words', () => {
    expect(garmentLabel('shirt_blouse')).not.toContain('_');
    expect(garmentLabel('pants_skirt')).not.toContain('_');
    expect(garmentLabel('wash_fold')).toBe('Wash & Fold');
    expect(orderTypeLabel('dry_clean')).toBe('Dry Cleaning');
  });

  it('never shows a customer a staff name or account ID', () => {
    expect(publicActor('Driver (Lydia Painting (Plant Director) [7dd611ed-afa0])')).toBe('First Eleven driver');
    expect(publicActor('Central Intake (Jane Doe)')).toBe('First Eleven intake team');
    expect(publicActor('Customer (Web Booking)')).toBe('Customer (Web Booking)');
    expect(publicActor('Square Web Payments (Intake Auto-Charge, Jane Doe)')).toBe('Card payment');
    expect(publicPhotographer('Jane Doe')).toBe('First Eleven team');
    expect(publicPhotographer('Customer (Web Booking)')).toBe('Customer (Web Booking)');
  });

  it('calls a total charged only once the card is charged', () => {
    expect(isCharged('authorized')).toBe(false);
    expect(isCharged('failed')).toBe(false);
    expect(isCharged('charged')).toBe(true);
  });
});

describe('driver stops default to today', () => {
  const stops = [{ d: '2026-10-05' }, { d: '2026-12-01' }, { d: '2026-12-02' }];
  it('keeps only the day asked for, and counts what it hides', () => {
    const r = todaysStops(stops, (s) => s.d, '2026-12-01', false);
    expect(r.shown).toEqual([{ d: '2026-12-01' }]);
    expect(r.hidden).toBe(2);
    expect(r.overdue).toBe(1);
  });
  it('shows everything when asked', () => {
    expect(todaysStops(stops, (s) => s.d, '2026-12-01', true)).toMatchObject({ shown: stops, hidden: 0 });
  });
});
