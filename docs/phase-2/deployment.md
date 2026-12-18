# Deployment, field test and rollback

## How the work ships

- Each milestone is built in small pieces. Each piece goes through the usual checks (type check, lint, unit tests, build, smoke tests) and is reviewed before it's merged.
- **The switch:**
  - All of Phase 2 sits behind a switch. It's a Mission Control setting (`app_settings`), so turning it on or off needs no new release.
  - It has three positions: off, field test (only the staff on a named list) and on.
  - While someone isn't covered, the new screens and APIs answer "not found", and nothing they see changes. That includes drivers with card codes, who keep today's `/rep` page.
  - It's set to field test for the trial, then to on once the milestone is accepted.
- **No separate test site:**
  - Testing during the build uses automated tests and the local copy in mock mode.
  - The field test runs on the live site with the switch on for the test associates only.
  - A separate test environment would be a paid extra.
- **Nothing in Phase 2 touches the payment path.** The booking hand-off only fills in the booking form. Every booking still goes through the same checks, prices and card hold as today.

## Database changes

- Each piece that needs a database change comes with its own dated file, with an undo (rollback) section.
- The developer runs each file in Supabase before the code that needs it is merged, in this order:
  1. `YYYYMMDD_sales_foundations.sql`: the `sales_manager` role, neighbourhoods, assignments, prospects, visits, consent records, the do-not-contact list, materials, material issues, follow-ups, and `orders.prospect_id`.
  2. Any later Milestone 1 files the build needs, such as indexes found during the field test.
  3. `YYYYMMDD_sales_costs.sql` (M2): cost categories and entries, and storing the Square fee if that's the chosen route.
  4. `YYYYMMDD_sales_partnerships.sql` (M2): partnerships, contacts and activities.
- **What's in every file:**
  - New tables only open to the server (row-level security on, service role only), like `referrals`.
  - The schema file and the typed database file are updated in the same piece of work.
- **Rollback:** each file's undo section drops only what that file added.
  - Rolling back after real use deletes field data, so export it first. The steps are in the runbook below.

## Field test (Milestone 1)

**Before:**
1. Run the migrations.
2. Add the test associates and any sales managers in Mission Control > Staff.
3. Load the neighbourhoods, starter bag stock and the first day's assignments.
4. Turn the switch on.
5. On each associate's phone, sign in and add the app to the home screen.
6. A 15-minute walkthrough with each associate, using the one-page guide.

**During (3 to 5 days):**
- Associates work their real areas.
- The manager checks the Overview twice a day.
- Problems are reported in one WhatsApp thread with a screenshot. Blocking problems are fixed the same day where possible.
- One session runs the weak-signal tests (AT-9 to AT-11) on a real phone.

**After:**
1. Fix what came up, then run the full acceptance list in milestones.md.
2. Mark the test records:
   - Any prospect or visit created only to test is marked as test data.
   - Real prospects collected during the field test are kept. They're real people who gave consent.
3. Clean up with the runbook below.
4. The owner signs off. The switch stays on.

## Runbook: clearing sales test data

To be written as `web/supabase/runbooks/clear-sales-test-data.md` during Milestone 1, following the existing `clear-test-orders.md`:
1. Export the rows to be removed to a file outside git, and delete that file once checked.
2. Remove the test prospects' visits, follow-ups, material issues and consent records, then the prospects themselves. Keep suppressions unless they were made only by a test.
3. Unlink any test order from its prospect (`orders.prospect_id`), and clear the order itself with `clear-test-orders.md`.
4. Check the counts on the Overview.

## If something goes wrong after launch

| Problem | Action |
| --- | --- |
| A Phase 2 screen breaks | Turn the switch off. The rest of the site carries on. Fix it, then turn it back on. |
| A bad release | Roll back to the previous deployment in Vercel. The database changes only add things, so older code keeps working with them. |
| A database change must be undone | Export, then run that file's rollback section. Only if the switch is off and nothing depends on it. |
| Data was saved wrongly | Fix it with an audited admin action. Consent records are never edited: a correcting record is added. |
