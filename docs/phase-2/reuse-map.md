# Reuse map

What already exists and is reused as it is, what gets extended, and what is new. Paths are relative to `web/src/`.

## Reused as it is

| Capability | Where it lives | How Phase 2 uses it |
| --- | --- | --- |
| Staff logins and roles | `customers.role`, `lib/supabase/auth-helpers.ts` (`verifyApiAuth`), `lib/staff-routes.ts` (`staffPageRoles`), `lib/supabase/middleware.ts` | Every new page and API route is role-checked the same way. Associates are the existing `rep` role. |
| Adding staff | `components/mission-control/AddStaffModal.tsx`, `StaffRoster.tsx`, `lib/staff-welcome.ts` (set-password email) | Sales managers and associates are added the same way. One new role option. |
| Rep codes | `reps` table, `lib/reps.ts` (`REP_CODE_PATTERN`, `findActiveRep`, `stampRepCode`), `RepsPanel.tsx` | Each associate keeps their code (territory, wave, initials). Assignments and prospects carry it. |
| Rep page | `app/rep/page.tsx`, `app/api/rep/route.ts` | The field app grows out of this page: "My earnings" is its existing content. |
| Commission and payouts | `rep_conversions`, `lib/rep-payouts.ts` (`recordRepConversion`, `buildPayoutReport`, Starting XI, chargebacks), `RepPayoutsPanel.tsx` | The Command Center shows the same payout figures. No second calculation. |
| The $15 card | `lib/intro-offer.ts`, `lib/referrals.ts`, `lib/card-report.ts` | Associates' codes already give a new customer $15 off. The card report feeds the conversion figures. |
| Territories and Founding 111 | `territories`, `territory_zips`, `founding_members`, `lib/founding.ts`, `TerritoriesPanel.tsx` | Assignments, prospects and reports are grouped by territory. Neighbourhoods sit inside them. |
| Zones 1–5 | `lib/coverage.ts` (`getCoverage`), `lib/constants.ts` | A prospect's ZIP shows its zone and whether it's served (or waitlisted) before the associate promises anything. |
| Booking | `app/book`, `hooks/useBookingState.ts` (`?rep=`, `?ref=`, `?plan=`), `app/api/bookings/route.ts` | The hand-off opens this same form, filled in. Prices, minimums, offers and the card hold are unchanged. |
| Printed and van QR links | `lib/print-links.ts` (`/ref?rep=CODE`), `lib/marketing-source.ts`, `marketing_events` | An associate's personal QR code points to `/ref?rep=CODE`, so scans are counted like the printed cards. |
| Routine membership | `routine_memberships`, `lib/routine.ts`, `lib/routine-store.ts` | Conversion to Routine is read from here. `/book?plan=weekly` works in the hand-off. |
| Second-order rule | `lib/order-two-report.ts` | The same 21-day rule decides "second order" in sales reports. |
| Customer contact and consent | `lib/messaging/contact.ts` (`sendContactMessage`), `customers.sms_consent` / `sms_promotions_consent`, STOP and START in `app/api/twilio/webhook/route.ts` | Order messages stay as they are. Marketing reads these flags and adds its own records. |
| Phone and address matching | `lib/phone.ts` (`toE164`), `homeKey()` in `lib/referrals.ts` | Duplicate checks for prospects and visits. |
| Dallas dates | `lib/texas-time.ts` | Assignment days and report weeks. |
| Audit log | `admin_audit_logs`, `lib/audit-log.ts` (`recordAdminAction`) | Manager actions: assignments, merges, stock, costs, exports. |
| Rate limits and errors | `lib/rate-limiter.ts`, `lib/error-reporting.ts` | Every new API route uses them. |
| Feature switches | `lib/features.ts` (today a fixed constant) and `app_settings` | Phase 2 gets a switch kept in `app_settings` (off / field test for named staff / on), so it can change without a release; see deployment.md. |
| Installable app | `public/manifest.json`, `public/sw.js`, `components/pwa/ServiceWorkerRegister.tsx` | The field app installs to the home screen the same way. The service worker never stores private pages, and that stays true. |
| Staff names hidden from customers | `lib/order-labels.ts` | Customers never see an associate's name, as today. |
| Privacy requests | `export_customer_data()`, `anonymize_customer()`, `web/supabase/runbooks/privacy-requests.md` | Extended to cover prospects and their consent records. |

## Extended

| Existing piece | Change |
| --- | --- |
| `customers.role` CHECK, `UserRole`, `StaffRole`, `STAFF_ROLE_LABELS`, `verifyApiAuth` | Add `sales_manager`. |
| `staffPageRoles` | `/mission-control/sales` is open to `admin` and `sales_manager`. The rest of Mission Control stays admin-only. |
| `app/rep/page.tsx` | Becomes the field app home: Today, Visits, Prospects, Bags, My QR, Follow-ups, Earnings. Drivers who only hold a card code keep today's view. |
| `app/api/bookings/route.ts` | Accepts an optional hand-off token and stamps `orders.prospect_id`. |
| `hooks/useBookingState.ts` | Reads `?lead=` to fill in the form. |
| Mission Control navigation | A "Sales" entry opens the Command Center. |
| Privacy tools | Prospects included in export and anonymise. |
| Twilio STOP (M2) | STOP also adds the number to `contact_suppressions`. |

## New

| Milestone 1 | Milestone 2 |
| --- | --- |
| Neighbourhoods and daily assignments | Cost categories and cost entry |
| Visits and outcomes | Acquisition cost, lifetime value, payback, campaign performance, territory margin |
| Prospects with duplicate checks | Apartment, HOA and commercial pipeline |
| Consent records and the do-not-contact list | Promotional email with unsubscribe, and marketing texts once the registration allows them |
| Starter bags and materials | Spreadsheet (CSV) exports |
| Follow-ups | |
| Booking hand-off with a signed link | |
| Personal QR code in the app | |
| Field app screens and the weak-signal queue | |
| Sales Command Center | |
| `sales_manager` role | |

## Deliberately not reused

- **`commercial_accounts` and `/portal`:** that's the switched-off Business Portal running on sample data. Partnerships get their own pipeline. A won commercial partner can be linked to the portal if it's ever switched on.
- **The old `staff` table:** roles live on `customers.role`. The `staff` table isn't used for logins and isn't extended.
- **The `conversations` table:** no longer written. Messages go in `messages`.
