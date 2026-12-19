import type { StaffRole, UserRole } from '@/types';

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  driver: 'Driver',
  intake_staff: 'Intake Specialist',
  rep: 'Field Rep',
  sales_manager: 'Sales Manager',
};

/** Staff-only areas (Mission Control, intake, driver), where customer chrome is hidden (P05 AR-17). */
const STAFF_PREFIXES = ['/mission-control', '/staff', '/admin', '/driver', '/rep'];

export function isStaffRoute(pathname: string): boolean {
  return STAFF_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * Roles allowed on each staff page, checked on the server by the proxy before the page loads
 * (client review 2026-10-20, #2). The data behind these pages is also checked by every API
 * route (verifyApiAuth); this keeps the pages themselves away from visitors too. Most specific
 * prefix first.
 */
const STAFF_PAGE_ROLES: ReadonlyArray<readonly [string, readonly UserRole[]]> = [
  // The Sales Command Center (Phase 2): the sales manager sees no other Mission Control page
  ['/mission-control/sales', ['admin', 'sales_manager']],
  ['/mission-control/intake', ['admin', 'intake_staff', 'driver']],
  ['/mission-control', ['admin']],
  ['/admin', ['admin']],
  ['/staff', ['admin', 'driver']],
  ['/driver', ['admin', 'driver']],
  // A rep (or a driver with a referral-card code) sees only their own codes
  ['/rep', ['admin', 'rep', 'driver']],
];

/** The roles allowed on a staff page, or null for any other page. */
export function staffPageRoles(pathname: string): readonly UserRole[] | null {
  const match = STAFF_PAGE_ROLES.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  return match ? match[1] : null;
}
