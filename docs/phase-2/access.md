# Roles and access

Phase 2 uses three roles. The role always comes from `customers.role` on the server, never from an email address, the browser or user metadata. Every API route checks it with `verifyApiAuth()`, and every staff page is checked by the proxy (`staffPageRoles()`) before it loads.

| Role | Who | Home screen |
| --- | --- | --- |
| `rep` (Associate) | Outside sales and marketing associates | `/rep`, the field app |
| `sales_manager` (new) | Whoever runs the sales team day to day | `/mission-control/sales`, the Sales Command Center |
| `admin` | The owner | All of Mission Control, the Command Center included |

Drivers whose referral-card code is linked to their login keep today's `/rep` view (their codes, sign-ups and payouts) with none of the field tools.

## What each role can do

✓ = yes · Own = only their own rows · ✗ = no

| | Associate | Sales manager | Admin |
| --- | --- | --- | --- |
| See today's assignment and targets | Own | All | All |
| Plan assignments | ✗ | ✓ | ✓ |
| Record visits | ✓ | ✓ | ✓ |
| See visits | Own | All | All |
| Register and update prospects | Own | All | All |
| See another associate's prospects | ✗ | ✓ | ✓ |
| Merge duplicate prospects | ✗ | ✓ | ✓ |
| Record consent (in person) | ✓ | ✓ | ✓ |
| See the do-not-contact list | ✗ (blocked addresses just show "Do not knock") | ✓ | ✓ |
| Hand out starter bags | ✓ | ✓ | ✓ |
| Give stock to associates, edit materials | ✗ | ✓ | ✓ |
| Follow-ups | Own | All | All |
| Personal QR code and booking link | Own | All | All |
| Booking hand-off | Own prospects | ✓ | ✓ |
| Own conversions and earnings | ✓ | ✓ | ✓ |
| Other associates' earnings | ✗ | ✓ (read) | ✓ |
| Leaderboard | Rank and counts only, no pay | ✓ | ✓ |
| Change commission rates, run payouts | ✗ | ✗ | ✓ |
| Costs and profitability reports (M2) | ✗ | ✓ | ✓ |
| Partnerships pipeline (M2) | ✗ | ✓ | ✓ |
| Customer orders, payments, card details, refunds | ✗ | ✗ | ✓ |
| Rest of Mission Control (orders, intake, financials, settings, staff, messages) | ✗ | ✗ | ✓ |
| Add or remove staff | ✗ | ✗ | ✓ |

## The rules underneath

1. **No financial records for associates or managers.** Neither role can reach `orders` money fields, `order_payments`, Square IDs, refunds, credits or the financials tab. Conversion figures reach them only as counts and as commission totals.
2. **What an associate sees of customers:** only the first names, as `/rep` already shows. A prospect who turns out to be a customer shows as "Already a First Eleven customer", with no details.
3. **Associates only see their own records.** Every `/api/field/*` query filters on the signed-in associate's id on the server. A wrong id in the request returns 404, not someone else's data.
4. **Staff names are hidden from customers,** as today.
5. **Every manager action goes in the audit log** (`recordAdminAction`): assignments, merges, stock, cost entries, exports and consent changes made by staff.
6. **Rate limits** on every new route. Prospect registration gets a tighter per-associate limit, so a stolen login can't be used to scrape.
7. **Deactivating a staff member** (the existing roster action) signs them out and blocks them at once. Their prospects stay with the team, and a manager can reassign them.

## Pages and the proxy

| Path | Roles |
| --- | --- |
| `/rep` and below | `admin`, `rep`, `driver` (drivers see only the earnings view) |
| `/mission-control/sales` and below | `admin`, `sales_manager` |
| `/mission-control` (everything else) | `admin` (unchanged) |

`staffPageRoles()` lists the most specific path first, so `/mission-control/sales` is matched before `/mission-control`.

## Tests that prove it

An automated test for each rule:
- Each `/api/field/*` route refuses a customer, a driver and a signed-out request.
- Each one returns only the caller's rows when given another associate's id.
- Each `/api/sales/*` route refuses an associate.
- No sales response contains a payment id, card brand, last four digits or an order total.
- The proxy sends an associate away from `/mission-control` and a manager away from every other Mission Control page.
