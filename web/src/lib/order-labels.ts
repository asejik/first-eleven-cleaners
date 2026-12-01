import { DRY_CLEAN_PRICES } from '@/lib/constants';

/** Plain words for stored keys, wherever a customer or staff member reads them (client 2026-12-01). */
export function garmentLabel(garmentType: string): string {
  if (garmentType === 'wash_fold') return 'Wash & Fold';
  return DRY_CLEAN_PRICES[garmentType]?.label || garmentType;
}

export function orderTypeLabel(orderType: string): string {
  if (orderType === 'alteration') return 'Alteration';
  return orderType === 'wash_fold' ? 'Wash & Fold' : orderType === 'dry_clean' ? 'Dry Cleaning' : 'Wash & Fold + Dry Cleaning';
}

/**
 * Who did something, as a customer sees it. Stored labels carry staff names and account IDs
 * ("Driver (Name [id])"); customers see only the role.
 */
export function publicActor(label: string): string {
  if (/^Driver\b/i.test(label)) return 'First Eleven driver';
  if (/^(Central|Plant) Intake\b/i.test(label)) return 'First Eleven intake team';
  if (/^Mission Control\b/i.test(label)) return 'First Eleven team';
  if (/^Square Web Payments\b/i.test(label)) return 'Card payment';
  return label;
}

/** Who took a photo, as a customer sees it: some are saved as a bare staff name. */
export function publicPhotographer(label: string): string {
  const shown = publicActor(label);
  return shown !== label || /^(Customer|First Eleven)\b/.test(label) ? shown : 'First Eleven team';
}

/** True once the card has actually been charged. */
export function isCharged(paymentStatus?: string | null): boolean {
  return paymentStatus === 'charged' || paymentStatus === 'refunded';
}
