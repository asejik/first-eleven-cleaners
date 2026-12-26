# Consent and privacy

**This is a design, not legal advice.** First Eleven Cleaners approved the consent wording and the retention periods on 2026-12-26.

## Two kinds of message, kept apart

| | Transactional | Promotional (marketing) |
| --- | --- | --- |
| What | Order confirmations, pickup and delivery updates, receipts, payment needed, the customer's own sign-in codes | Follow-ups to prospects, offers, Routine invitations, "come back" messages |
| Who to | Customers with an order | Prospects and customers who said yes to marketing on that channel |
| Today | `sendContactMessage()` and the stage texts; `customers.sms_consent` | `customers.sms_promotions_consent` exists, but no marketing is sent yet |
| Phase 2 | Unchanged | New, consent-checked, with its own opt-out and audit trail |

**A marketing opt-out never stops order messages, and an order message never carries an offer.**

## Channels and when each starts

| Channel | Milestone 1 | Milestone 2 |
| --- | --- | --- |
| Phone call by the associate | Yes, with consent | Yes |
| Email | Yes: the booking link and a follow-up written by the associate, with consent | Promotional emails with a one-click unsubscribe |
| Text (SMS) | No marketing texts | Built, but switched on only once the business's text registration (A2P 10DLC) is updated for marketing and approved |
| WhatsApp | No | No (not in Phase 2) |

## Capturing consent at the door

1. The associate registers the prospect, then hands them the phone. The person reads the sentence and ticks the boxes themselves.
2. Each channel is its own tick box, unticked by default:
   - "Call me about First Eleven Cleaners"
   - "Email me offers and reminders"
   - "Text me offers" (shown but disabled until texts are approved)
3. Saving writes one `consent_records` row per channel. Each row holds: granted, the wording version on the phone's screen (so a prospect saved offline keeps the wording the person saw), `method = in_person`, the associate, and the time.
4. With no box ticked, the prospect can still be saved, but no follow-up can be scheduled on any channel.

**Approved wording, version `2027-01.2`** (the draft was `2027-01`; the text-message part is finalized when the text registration is done):

> By ticking a box, you agree that First Eleven Cleaners may contact you by that method, at the number or email you gave us, about our service and offers. Consent is not a condition of purchase. You can opt out at any time by telling us, replying STOP to a text, or using the unsubscribe link in any email.

## Opting out and the do-not-contact list

| How someone opts out | What happens |
| --- | --- |
| Tells the associate at the door, or asks not to be knocked | The associate taps "Do not contact" or the visit outcome "Do not knock". A withdrawal is recorded for every channel, plus a suppression for the phone, email and address. |
| Replies STOP to a text | Existing behaviour (customer `sms_consent` off). In M2 the number is also added to `contact_suppressions`. |
| Clicks unsubscribe in an email (M2) | A one-click page and a `List-Unsubscribe` header. A withdrawal and a suppression are recorded. |
| Tells the office | Staff can add a suppression in the Command Center. It's audit-logged. |

The suppression list is checked:
- before a follow-up is scheduled
- before any follow-up shows as due
- before every marketing send
- when an associate registers someone at a suppressed address, which shows "Do not knock"

A suppression is never removed automatically. Only a new, explicit consent from the person overrides it, and that is recorded.

## Audit

- `consent_records` rows are only ever added, never edited. The current state is always the newest record.
- Every marketing send in M2 is logged with what was sent, when, why it was allowed (which consent record), and its result.
- Staff changes to consent or suppressions go in `admin_audit_logs`.

## Privacy

- **Only what's needed:**
  - Name, one way to contact them, the address, and the visit notes.
  - No birthdays, ID numbers or photos of people.
  - Notes are for the service ("has a dog", "gate code needed"). The associate is reminded not to write anything sensitive.
- **Access:** see access.md. An associate sees only their own prospects. Managers see the team's.
- **Retention** (`anonymize_old_sales_records()`, run by the daily job):
  - A prospect who never books and hasn't been contacted for 18 months is anonymised. Contact means a visit, hand-out, follow-up or consent.
  - Visits and hand-outs without a prospect lose their address and notes after 24 months. The outcome, ZIP and date stay for the reports.
  - Suppressions and consent records are kept as long as they're needed to prove the opt-out.
- **Privacy requests** (`web/supabase/runbooks/privacy-requests.md`):
  - A prospect: `find_person_records()`, `export_prospect_data()` and `anonymize_prospect()`.
  - A customer: `export_customer_data()` and `anonymize_customer()` also cover their prospect records (linked, or the same phone or email) and waitlist entries.
  - An erased record (`prospects.erased_at`) is in no list or CSV, and a late update from a phone can't bring anything back.
  - Erasing doesn't put anyone on the do-not-contact list, and doesn't take anyone off it.
- **On the phone:**
  - The field app keeps only unsent items, in browser storage tied to the signed-in associate, wiped on sign-out (see weak-signal.md).
  - The service worker still never stores private pages.
- **Third parties:**
  - Email goes through Resend and texts through Twilio, as today.
  - Prospect data goes to no ad platform.
  - Google Analytics never runs on staff pages.

## Before marketing texts can be switched on (M2)

1. The text registration campaign is updated or a marketing campaign is added. The owner applies through Twilio, and carriers approve it. Their timing is outside our control.
2. The web booking form and the door consent both carry the approved text wording.
3. Quiet hours: no marketing texts between 9 PM and 8 AM Dallas time.
4. A per-person frequency cap (proposed: at most 4 marketing texts a month).
5. The switch is in Mission Control. It stays off until the owner turns it on.
