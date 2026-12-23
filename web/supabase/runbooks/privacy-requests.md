# Privacy requests: export and deletion

Customers ask for a copy of their data, or for it to be deleted, from **Dashboard → Profile**. Each request:
- is emailed to the privacy address (`LEGAL_CONFIG.privacyEmail`), with a request ID such as `tdpsa_1a2b3c4d5e`
- is recorded in `admin_audit_logs` (action `tdpsa_privacy_request`)

Answer within 45 days. Work in the Supabase **SQL Editor** for the production project. The customer ID is in the email.

## First, for every request: who matches

```sql
select * from find_person_records('<phone>', '<email>');
```

It lists everyone with that phone or email, and changes nothing. A couple can share a phone: a row
with a different first name, phone or email may be **another person**. The customer steps only use
field team and waitlist records where none of those differ. To see the ones they leave out:

```sql
select * from customer_records_to_check('<customer id>');
```

For each one, decide whether it's the same person. A row with a `linked_customer` other than this
customer is that customer's: leave it. If you can't tell, ask the customer, without saying what's in the record.

## Export request

1. Run:
   ```sql
   select export_customer_data('<customer id>');
   ```
2. Copy the result (one JSON document) into a file named `first-eleven-data-<request id>.json`.
   It holds the customer's details, preferences, addresses, orders with items, history and photo records, claims and messages.
3. Email the file to the customer's address on file, from the privacy address. Reply only to that address, never to a different one given in the request.
4. Photos are links to private files. If the customer wants the images, download them from **Storage** (paths are in `orders[].photos[].photo_url` and `claims[].photo_urls`) and attach them.

It also holds what the field team recorded about them (`field_sales`) and any waitlist entry.
5. For each record from `customer_records_to_check()` that you know is the same person, also run `select export_prospect_data('<prospect id>', true);` and send that too.

## Deletion request

The orders stay, with their amounts, because they are tax records. Everything that identifies the person is removed.

1. Check the customer has no order in progress. The function refuses if one is not yet delivered or cancelled.
2. Visits to their address that were never linked to them aren't found by phone. List them now, before the address is removed, with the house number and ZIP:
   ```sql
   select id, street, unit, zip, notes, recorded_at from sales_visits where prospect_id is null and zip = '<ZIP>' and street like '<house number> %';
   ```
   For the ones at their home: `update sales_visits set street = null, unit = null, home_key = null, notes = null where id in ('<id>');`
3. (Optional) Run the export first and keep it only until step 5 is done, in case something goes wrong.
4. Run:
   ```sql
   select anonymize_customer('<customer id>', '<request id>');
   ```
   It removes:
   - name, email and phone
   - SMS consent
   - street, unit and delivery notes (city, state and ZIP stay)
   - preferences and gate code
   - message history (texts and Eleven chats)
   - order notes
   - the link to the saved card
   - claim descriptions
   - photo records
   - their records with the field team (as in "Someone the field team met" below) and waitlist entries
   - text sign-in codes

   It also writes a `customer_anonymized` row to `admin_audit_logs`. The result lists what you must still delete by hand:
   - `delete_login_user_id`: **Authentication → Users**, find that ID, then **Delete user**. If the value is null, the customer had no login.
   - `delete_square_customer_id`: in the **Square Dashboard → Customers**, open that customer and delete it. Saved cards are removed with it.
   - `delete_photo_files`: in **Storage**, delete each file. The part after `/object/public/` is `<bucket>/<path>`. Files for one order share a folder named after the order ID, so you can delete the whole folder.
   - `check_by_hand`: field team or waitlist records with their phone or email where something else differs, so nothing was done to them. Decide on each one as described at the top. For one that you know is the same person, run `select anonymize_prospect('<prospect id>', '<request id>', true);`, or delete the waitlist row.
5. Reply to the customer, from the privacy address, that their data has been deleted.

A staff account is refused. Remove the person on the Mission Control **Staff** screen first.

## Someone the field team met (a prospect)

They usually have no account, so the request comes by phone, email or at the door.

1. **Find them** with the query at the top. Either value can be `null`. Check that it's the right person. Contact them on a phone or email **already in the record** before going on. If they aren't listed, ask what other phone or email they may have given.
2. **If a row says `customer`**, use the customer steps above with that ID. They cover the prospect records too. A prospect row that says "customer ..." belongs to that customer.
3. **For a copy of their data:** run this with the prospect's ID, then save and send the result as for a customer.
   ```sql
   select export_prospect_data('<prospect id>');
   ```
4. **To delete it:** run this with the prospect's ID. **It can't be undone.**
   ```sql
   select anonymize_prospect('<prospect id>', '<your reference for the request>');
   ```
   - **Removed:** their name, phone, email, address and interest, on every record merged into theirs; the address and notes of their visits and hand-outs, and of any others at the same address, as written there, that aren't linked to anyone; notes on their follow-ups, and the open ones.
   - **Kept:** an anonymous row, so past reports don't change; the consent history, which has no name or number in it; the do-not-contact list.
   - It refuses, naming the customer, if the record or one merged with it is linked to a customer. Never go past that just to finish: check first that the customer is this same person. If so, use the customer steps.
   - If step 1 listed two separate prospect rows for them (not "merged into"), run it for each.
5. **If step 1 listed a waitlist row**, delete it:
   ```sql
   delete from waitlist where id = '<waitlist id>';
   ```
6. Run step 1 again. Only a "do not contact" row may be left.

Good to know:
- **Deleting isn't the same as "do not contact".** Someone who also asks not to be contacted must be marked "Do not contact" on their prospect **before** step 4. Their phone, email and address then stay on that list, and only there, so nobody contacts them again.
- A prospect still waiting to send on an associate's phone isn't in the database yet. Ask the associates to open the app with signal before step 1.
- The address may have been typed another way on a visit never linked to them ("Elm St", "Elm Street"). Use the visits query in the customer steps to check, before step 4.
- A CSV of prospects someone exported earlier isn't changed. Ask the managers to delete theirs.

## Old field records

The daily job does this on its own (`anonymize_old_sales_records()`), at most 200 of each a day:
- someone who never booked and had no contact for 18 months is erased as above;
- a visit or hand-out never linked to anyone loses its address and notes after 24 months.

Each day it changed something is one `sales.retention` row in `admin_audit_logs`, with only the counts.

## Photo retention

How long doorstep and garment photos are kept is still to be decided by the owner. Until then, photos are kept until a deletion request.
