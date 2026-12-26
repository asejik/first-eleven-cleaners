# Data model and integration

Phase 2 adds tables for the sales work: prospects, visits, assignments, materials, follow-ups, consent, costs and partnerships. It links them to the records that already exist. It never copies a customer, order, rep, territory or commission into a second place.

## The rule of one record

| Thing | Where it lives | Phase 2 adds |
| --- | --- | --- |
| A customer | `customers` (unchanged) | A prospect who books is linked to their customer record (`prospects.customer_id`). From then on the customer record is the one that counts; the prospect row keeps the history of how they were won. |
| An order | `orders` (unchanged) | `orders.prospect_id`, set when the booking came from an associate's hand-off. |
| A territory | `territories`, `territory_zips` (unchanged) | `neighbourhoods` inside a territory. |
| A representative | `reps` (code, territory, kind, login) and the staff login in `customers` | Nothing new. The associate is the login linked to the rep code. |
| A commission | `rep_conversions` and `lib/rep-payouts.ts` (unchanged) | Nothing new. Sales screens read the payout report; they never compute pay a second way. |
| Marketing attribution | `marketing_events`, `orders.marketing_source`, `customers.rep_code` | Nothing new for M1. M2 reports read them. |
| Consent for customers | `customers.sms_consent`, `sms_promotions_consent` (STOP and START already update them) | `consent_records` for prospects, and for marketing email to anyone. |

## Prospect journey

```mermaid
flowchart LR
  A[Assignment<br/>associate, date, neighbourhood] --> V[Visit<br/>door and outcome]
  V -->|interested| P[Prospect]
  P --> C[Consent records]
  P --> F[Follow-ups]
  V --> M[Material issues<br/>starter bag]
  P -->|booking hand-off| O[Order<br/>prospect_id and rep_code]
  O --> CU[Customer<br/>single record]
  O --> RC[rep_conversions<br/>when the card is charged]
  CU --> R[Routine membership]
```

## Milestone 1 tables

All new tables follow the existing pattern: row-level security on, no access for `anon` or `authenticated`, and full access only for `service_role`. Every read and write goes through an API route that checks the role (`verifyApiAuth`) and limits an associate to their own rows.

### `neighbourhoods`
Named areas inside a territory, used for daily assignments. These are not map shapes (maps are Phase 3).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `territory_id` | varchar(10) FK `territories` | |
| `name` | varchar(120) | e.g. "Willow Bend north of Park" |
| `zips` | varchar(5)[] | Each must belong to the territory |
| `notes` | text | Streets, complexes, gate notes |
| `active` | boolean | Default true |
| `created_by`, `created_at` | | |

### `sales_assignments`
One associate, one day, one area, with targets.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `assignment_date` | date | Dallas date |
| `associate_id` | uuid FK `customers` | The staff login with role `rep` |
| `rep_code` | varchar(20) FK `reps` | The code they use that day |
| `territory_id` | varchar(10) FK `territories` | |
| `neighbourhood_id` | uuid FK `neighbourhoods`, nullable | Blank means the whole territory |
| `target_doors`, `target_prospects`, `target_bookings` | int | Default 0 |
| `notes` | text | From the manager |
| `created_by`, `created_at` | | |

Unique on (`associate_id`, `assignment_date`, `neighbourhood_id`).

### `prospects`
A person who isn't a customer yet. A prospect needs a phone number or an email address.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `full_name` | varchar(255) | |
| `phone` | varchar(20), nullable | E.164 via `lib/phone.ts` |
| `email` | varchar(255), nullable | Stored lower case |
| `street`, `unit`, `zip` | | `city` and `state` too |
| `home_key` | varchar(200) | `homeKey()` from `lib/referrals.ts`: house number, street name, unit and ZIP |
| `territory_id` | varchar(10), nullable | From the ZIP (`territory_zips`) |
| `stage` | varchar(20) | `new`, `contacted`, `follow_up`, `booked`, `customer`, `not_interested`, `do_not_contact` |
| `owner_id` | uuid FK `customers` | The associate who registered them |
| `rep_code` | varchar(20) FK `reps` | |
| `source` | varchar(20) | `door`, `event`, `partnership`, `referral` |
| `customer_id` | uuid FK `customers`, nullable | Set when they book |
| `client_id` | uuid UNIQUE | From the phone, so a re-sent save can't create a second prospect (see weak-signal.md) |
| `created_at`, `updated_at` | | |

Duplicate checks, on the server, before a prospect is created:
1. The same E.164 phone, the same email, or the same `home_key` as an existing prospect, or the same phone or email as a customer.
2. A customer match is saved as stage `customer` and linked to that customer. The associate only sees "Already a First Eleven customer", never their details.
3. A match with the associate's own prospect opens that prospect.
4. A match with another associate's prospect is saved and flagged for the manager (`duplicate_of`), without showing the other associate's data.

Extra columns: `duplicate_of` uuid, nullable, `merged_at` timestamptz, `merged_by` (the manager who merged it; empty when the field app merged an associate's own repeat), and `erased_at` (their details were removed, by a privacy request or the 18-month clean-up; a trigger keeps them empty).

A manager merges two flagged records with `merge_prospects()` (one transaction), or clears the flag ("Not a duplicate"):
- The kept record keeps its associate and its details; blanks are filled from the other one.
- Visits, hand-outs, follow-ups and bookings move to it. Open follow-ups go to its associate. Commission doesn't change: an order keeps its code.
- "Do not contact" on either record wins, and covers both records' phone, email and address. Then Customer, then Booked; otherwise the kept record's stage stays, except that a follow-up still planned on the other one makes it Follow-up.
- Consent carries over only for the same phone or email, as copies with the original date, wording and associate. The newest answer counts.
- Refused: two different customers, or a field-test record with a real one.

### `sales_visits`
One knock on one door.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `client_id` | uuid UNIQUE | Makes a re-sent save harmless |
| `associate_id` | uuid FK `customers` | |
| `assignment_id` | uuid FK `sales_assignments`, nullable | |
| `prospect_id` | uuid FK `prospects`, nullable | |
| `street`, `unit`, `zip`, `home_key` | | |
| `territory_id` | varchar(10), nullable | |
| `outcome` | varchar(20) | `not_home`, `not_interested`, `interested`, `booked`, `existing_customer`, `do_not_knock`, `callback` (the final list is confirmed in Discovery) |
| `notes` | text | |
| `recorded_at` | timestamptz | The phone's time when tapped |
| `created_at` | timestamptz | The server's time when saved |

A `do_not_knock` outcome adds the address to `contact_suppressions`.

### `sales_materials` and `material_issues`

| `sales_materials` | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `name` | varchar(120) | "Starter bag", "Door hanger", "Referral card" |
| `unit_cost` | numeric(10,2), nullable | Used by the M2 cost reports. Empty means not set |
| `active` | boolean | |

| `material_issues` | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `client_id` | uuid UNIQUE | |
| `material_id` | uuid FK | |
| `quantity` | int | ≥ 1 |
| `associate_id` | uuid FK `customers` | Who handed it out, or who received stock |
| `kind` | varchar(10) | `stock_in` (manager gives stock to an associate), `handed_out` (associate gives one to a household) or `returned` (manager takes stock back, or corrects a count) |
| `prospect_id`, `visit_id` | uuid, nullable | For `handed_out`. The address is read from them, never copied |
| `street`, `unit`, `zip`, `home_key` | nullable | The address of a `handed_out` linked to neither |
| `territory_id`, `is_test`, `recorded_at` | | The area, the field-test mark, and the time on the phone |
| `created_at` | | |

An associate's stock on hand is their `stock_in` minus their `handed_out` and `returned` (the `material_stock` view). It can go below zero: a hand-out that happened is always recorded, and the manager sees "Count is off".

### `follow_ups`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `client_id` | uuid UNIQUE | |
| `prospect_id` | uuid FK | |
| `owner_id` | uuid FK `customers` | |
| `due_at` | timestamptz | |
| `channel` | varchar(10) | `phone`, `email`, `visit` (texts wait for the registration, see consent-and-privacy.md) |
| `status` | varchar(10) | `open`, `done`, `cancelled` |
| `outcome` | text | |
| `created_at`, `completed_at` | | |

A follow-up can't be scheduled, and an open one doesn't show as due, if the prospect has no consent for that channel or is on the do-not-contact list.

### `consent_records` (records are only ever added, never edited)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `prospect_id` | uuid, nullable | One of these two is set |
| `customer_id` | uuid, nullable | |
| `channel` | varchar(10) | `phone`, `email`, `sms` |
| `purpose` | varchar(20) | `marketing` (follow-ups and offers) |
| `granted` | boolean | `false` records a withdrawal |
| `wording_version` | varchar(20) | Which consent sentence was shown (the texts live in code); on a withdrawal, the version in use that day |
| `method` | varchar(20) | `in_person`, `web_form`, `email_link`, `sms_keyword`, `staff` |
| `captured_by` | uuid, nullable | The associate or staff member |
| `created_at` | timestamptz | |

The current consent for a channel is the newest record. Rows are never updated or deleted, except by the privacy-request tool (`anonymize_customer()`, which is extended to prospects).

### `contact_suppressions`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `kind` | varchar(10) | `phone`, `email`, `address` |
| `value` | varchar(255) | E.164, lower-case email, or `home_key` |
| `reason` | varchar(20) | `opt_out`, `do_not_knock`, `complaint`, `staff` |
| `source` | varchar(40) | e.g. `field_visit`, `email_unsubscribe`, `sms_stop` |
| `created_at` | | |

Unique on (`kind`, `value`). It is checked before any follow-up, any marketing send, and when a new prospect is registered (a suppressed address shows "Do not knock").

### Built in the first migration (`20261219_sales_foundations.sql`)
Four details beyond the tables above:
- `consent_records` can't be edited in the database itself: an update is refused, and so is a delete unless the privacy-request tool or the test-data cleanup turns it on (`SET LOCAL app.consent_delete = 'on'`).
- `prospects.is_test` and `sales_visits.is_test` mark field-test records for the cleanup.
- `prospects.interest`: the "Interested in" answer on the New prospect screen.
- An assignment with no neighbourhood (the whole territory) still counts once per associate per day.

### Changes to existing tables (Milestone 1)
- `customers.role`: add `sales_manager` to the CHECK.
- `orders.prospect_id` uuid FK `prospects`, nullable.

## Milestone 2 tables

### `cost_categories` and `cost_entries`

| `cost_categories` | Notes |
| --- | --- |
| `id`, `name`, `kind` | `kind`: `acquisition` (associate pay, bags, materials, ads, community events), `operating` (fuel and mileage, plant cleaning cost), `other` |
| `active` | |

| `cost_entries` | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `category_id` | uuid FK | |
| `amount` | numeric(12,2) | US dollars |
| `period_start`, `period_end` | date | A one-day cost has the same start and end |
| `territory_id` | varchar(10), nullable | |
| `rep_code` | varchar(20), nullable | |
| `campaign` | varchar(20), nullable | A marketing source such as `VAN-01` or `PRINT-CARD` |
| `notes` | text | |
| `entered_by`, `created_at` | | |

**Figures the system already holds are computed, never entered again:**
- commissions, from the payout report
- discounts, from `orders`: intro, referral, promo and order-two
- referral credits, from `customer_credits`
- materials handed out × their unit cost
- card fees: see the open question in README.md

### `partnerships`, `partnership_contacts`, `partnership_activities`

| `partnerships` | Notes |
| --- | --- |
| `id`, `kind` | `kind`: `apartment`, `hoa`, `commercial` |
| `name`, `street`, `zip`, `territory_id` | |
| `stage` | `identified`, `contacted`, `meeting`, `proposal`, `won`, `lost` |
| `owner_id`, `next_step`, `next_step_at` | |
| `units` | For apartments and HOAs: the number of homes, so density can be measured |
| `created_at`, `updated_at` | |

Contacts are a name, role, phone, email and a consent link. An activity is a dated note: call, email, meeting or event. The existing `commercial_accounts` table belongs to the switched-off Business Portal and is not reused. A won commercial partnership can be linked to it later.

### Changes to existing tables (Milestone 2)
- `order_payments.processing_fee` numeric(10,2), nullable, the real fee Square charges on each payment (confirmed 2026-12-26; their rate is 2.9% + 30 cents, for checking).

## API surface

| Route | Who | What |
| --- | --- | --- |
| `/api/field/today` | associate | Today's assignment, targets, progress, follow-ups due, stock on hand |
| `/api/field/visits` | associate | Record a visit, repeat-safe on `client_id` |
| `/api/field/prospects` | associate | Register or update their own prospects; duplicate check |
| `/api/field/materials` | associate | Hand out a bag |
| `/api/field/follow-ups` | associate | Their own follow-ups |
| `/api/field/handoff` | associate | Make a signed booking link for a prospect, or email it |
| `/api/field/handoff/resolve` | anyone with a valid link | The details the booking form fills in; nothing once they've booked or asked not to be contacted |
| `/api/sales/*` | sales manager, admin | Overview, pipeline, assignments, prospects, materials, follow-ups, associates, conversions, duplicates |
| `/api/sales/costs`, `/api/sales/reports`, `/api/sales/partnerships` | sales manager, admin (M2) | Costs, reports, partnerships |
| `/api/bookings` | unchanged path | Reads an optional hand-off token to stamp `orders.prospect_id` and move the prospect to `booked` |

## Booking hand-off

1. The associate taps "Book with them" on a prospect.
2. `/api/field/handoff` returns `/book?rep=CODE#lead=TOKEN`. The token is signed (HMAC with a server secret), carries the prospect id, and expires after 14 days. It sits after the "#", which browsers never send to a server, and the form takes it out of the address bar at once, because it opens someone's contact details.
3. The booking form reads the token through `/api/field/handoff/resolve` and fills in the name, phone, email and address. The person can change any of it. Prices, minimums, the $15 offer and the card hold all run exactly as today. Nothing in the payment path changes.
4. `/api/bookings` checks the token. If it's valid, and the booking's phone or email is the prospect's own, it stamps `orders.prospect_id`, links `prospects.customer_id`, sets the stage to `booked`, and closes the open follow-ups. A link passed on to a neighbour is a booking for the associate's code, not for this prospect. When the person is signed in, their account's own phone or email is compared, and only the first booking from a link counts. An invalid or expired token is ignored: the booking still goes through, attributed by the rep code.
5. With email consent, the associate can email the same link to the prospect to book later, once a day at most. It's off until `SALES_EMAIL_POSTAL_ADDRESS` is set: US rules require a postal address and a way to opt out in this kind of email. Texting it waits for the registration.

## Reports (Milestone 1 conversion figures)

| Figure | Source |
| --- | --- |
| Doors, outcomes, prospects, bags | The new tables |
| First order | An order with `prospect_id`, or a customer whose `rep_code` matches; "verified" once `rep_conversions` has it |
| Second order | Same rule as the Growth tab's order-two report (`lib/order-two-report.ts`): a second non-cancelled pickup within 21 days |
| Routine | `routine_memberships` for that customer |
| Commissions | `buildPayoutReport()` |

How they're counted (`lib/sales-report.ts`, one place for every screen):

- **A field sale** is one per customer: the booking from a prospect's link, or a first order whose commission-earning code is a field associate's and was there when it was booked. Driver cards aren't field sales.
- **Paid orders and commission** are the payout report's, for its Monday-to-Sunday week.
- **Prospects** count for whoever holds them now, so passing one on moves the count.
- **Field-test records** count while the switch is on field test, and are left out once it's on. The payout report always counts every paid order.
- **The associate's rank** shows only their own place and counts.
- **Mission 1,000** (`lib/sales-overview.ts`) is every customer with an order delivered and paid, from any source, once each. Full refunds and lost chargebacks don't count.
- **Paid customers** on the Overview are the payout report's verified first orders on field codes, for the chosen days. Driver cards are left out.
- **Pipeline stages** count prospects that aren't merged. A prospect who books stays at Booked; Customer means they already were one when registered. "Second order" is a pickup within 21 days of the field sale's own.
- **"Needs you"** counts what its tabs list, field-test records included, so clear the test data when the switch goes on.
