# Milestones and acceptance tests

Once these documents are approved, the scope below is fixed. A milestone is accepted when every test in its list passes. After acceptance, there are 30 days of fixes for anything that doesn't work as written here. A new idea or a change to the scope is quoted before any work starts.

## Milestone 1: Field Sales

### In scope

1. **Roles:** the `sales_manager` role. The Add Staff screen can add associates and sales managers. See access.md.
2. **Data:** neighbourhoods, assignments, prospects, visits, materials, follow-ups, consent records and the do-not-contact list. See data-model.md.
3. **Field app** (phone): Today, Record a visit, New prospect with consent, Starter bag, Book with them / My QR, Follow-ups, Prospects, My earnings. See screens.md.
4. **Booking hand-off:** a signed link fills in the booking form. The order is linked to the prospect and the associate's code.
5. **Weak-signal retry:** described in weak-signal.md.
6. **Sales Command Center:** Overview, Pipeline, Assignments, Prospects (with merge and CSV), Follow-ups, Materials, Associates, Conversions.
7. **Follow-ups by phone and email:**
   - The associate calls or writes from their own phone.
   - The system records the follow-up and its outcome.
   - There are no automatic marketing sends in M1.
8. **Field test:** 3 to 5 days with the associates First Eleven Cleaners chooses, then fixes and cleanup.

### Not in scope

- Maps or location tracking.
- Working for hours with no signal.
- Native App Store apps.
- Automatic marketing emails or texts (those are M2).
- Changes to pricing, payments, payouts or the booking rules.

### Acceptance tests

| # | Test | Passes when |
| --- | --- | --- |
| AT-1 | Associate's day | An associate signs in on their phone and sees today's area, their targets and their follow-ups due. |
| AT-2 | Record a visit | Each outcome can be recorded in two taps or fewer after the address. The manager sees it on the Overview. |
| AT-3 | Prospect with consent | A prospect saved with "call" and "email" ticked has two consent records with the wording version, the associate and the time. With no box ticked, no follow-up can be scheduled. |
| AT-4 | Duplicate caught | Registering the same phone, email or household again flags a duplicate for the manager, and the associate sees no other associate's data. A match with an existing customer shows only "Already a First Eleven customer". |
| AT-5 | Do not knock | After "Do not knock again", the address shows "Do not knock" to every associate, and the person never appears in follow-ups. |
| AT-6 | Starter bag | Handing out a bag lowers the associate's stock. The Materials screen shows who handed it out, where, and when. |
| AT-7 | Book with them | Scanning the QR opens the booking form with the prospect's details filled in. The finished booking carries the associate's code and the prospect link. The prospect moves to Booked. Prices, the card hold and the $15 offer behave exactly as for any other booking. |
| AT-8 | Expired link | A link more than 14 days old still lets the person book, with nothing filled in, attributed by the code alone. |
| AT-9 | Weak signal | On a real phone in airplane mode, 5 visits and 2 prospects show "7 waiting to send". After airplane mode is switched off, all of them arrive within a minute, saved exactly once. |
| AT-10 | Closed app | Closing the app with items waiting, then reopening it with signal, sends them. |
| AT-11 | Sign-out | Signing out with items waiting warns first, and afterwards nothing from that associate is left on the phone. |
| AT-12 | Associate limits | An associate cannot open Mission Control, another associate's prospects or earnings, or any payment or order total. Proved by automated tests and by a manual try. |
| AT-13 | Manager limits | A sales manager can open the Sales Command Center, but not the rest of Mission Control (orders, financials, settings, staff). |
| AT-14 | Planner | A manager plans tomorrow for every associate, and each associate sees only their own assignment the next morning. |
| AT-15 | Commission matches | For the same week, the Associates screen and the existing weekly payout report show the same paid orders and commission for each associate. |
| AT-16 | Audit | Merges, stock movements, assignment changes, exports and consent changes made by staff appear in the audit log, with who did them and when. |
| AT-17 | Switch | With the sales switch off, none of the new screens or APIs can be reached, and the rest of the site is unchanged. |
| AT-18 | Quality | All automated checks pass: type check, lint, unit tests, build and the smoke tests, including new ones for the field app and the Command Center. |

## Milestone 2: Growth Intelligence

### In scope

1. **Cost entry:**
   - Categories, and manual costs by period, territory, associate or campaign.
   - Figures the system already has come in automatically: commissions, discounts (intro, $15 card, promo, order two), account credits and card fees.
2. **Reports:**
   - cost to acquire a customer
   - customer lifetime value
   - payback period
   - campaign performance (associate codes, the van, printed pieces)
   - margin by territory
   - All of these can be exported to CSV.
3. **Partnerships pipeline:** apartments, HOAs and businesses, with stages, contacts, activity and notes, each linked to a territory.
4. **Promotional follow-ups:**
   - Emails with a one-click unsubscribe, sent only with consent, never to the do-not-contact list, and every send recorded.
   - Marketing texts are built, but switched off until the text registration is approved.

### Not in scope

- A direct link to accounting software (the CSV is laid out ready for one).
- Automated sales suggestions.
- Eleven (the concierge) running marketing conversations.

### Acceptance tests

| # | Test | Passes when |
| --- | --- | --- |
| AT-21 | Costs | A cost entered for a territory and month shows in that territory's reports. Commissions and discounts appear without being typed in. |
| AT-22 | Worked example | For a prepared set of test data, each report (cost per customer, lifetime value, payback, campaign performance, margin by territory) matches a calculation done by hand. |
| AT-23 | Missing data | When costs for a period are missing, the report says so instead of showing a made-up figure. |
| AT-24 | CSV | Every report exports to a CSV that opens cleanly in Excel with the right columns. |
| AT-25 | Partnerships | A partnership moves through the stages with its contacts and activity kept, and is listed under its territory. |
| AT-26 | Email consent | A promotional email goes only to people with email consent. An unsubscribe stops the very next send, and adds them to the do-not-contact list. |
| AT-27 | Order messages untouched | Someone who unsubscribed from marketing still gets their order confirmations and delivery messages. |
| AT-28 | Texts switched off | With the marketing-text switch off, no marketing text can be sent. Turning it on is the owner's choice once registration is approved, and isn't needed for acceptance. |
| AT-29 | Quality | As AT-18. |
