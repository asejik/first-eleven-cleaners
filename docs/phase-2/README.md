# Phase 2 Discovery: Sales Command Center and Field Sales app

These documents set the scope of Phase 2. Once First Eleven Cleaners approves them in writing, the scope of Milestones 1 and 2 is fixed, and any change is quoted before work starts.

| Document | What it covers |
| --- | --- |
| [reuse-map.md](reuse-map.md) | What already exists and is reused, what's extended, and what's new |
| [data-model.md](data-model.md) | The new tables, how they link to customers and orders, and the API routes |
| [screens.md](screens.md) | Every screen of the field app and the Sales Command Center (plus the clickable mockups) |
| [access.md](access.md) | Who can see and do what: associates, sales managers, the owner |
| [consent-and-privacy.md](consent-and-privacy.md) | Consent at the door, opt-outs, the do-not-contact list, data kept on phones |
| [weak-signal.md](weak-signal.md) | How a visit saved with weak signal is kept and sent later |
| [milestones.md](milestones.md) | The fixed scope of each milestone and its acceptance tests |
| [deployment.md](deployment.md) | Database changes, the switch, the field test, cleanup and rollback |

## Questions for First Eleven Cleaners

Each question below shows the proposed answer. A blank reply means the proposal stands.

**Answered 2026-12-26:** all as proposed, with: consent wording approved with edits (7); field test January 5 to 9, 3 to 6 PM, the owner as sales manager and, until associates are hired, also the first associate with a separate login (4, 9; updated 2026-12-28); eight Territory 1A neighbourhoods first, the others one at a time (3); 50 starter bags per associate to start (5); the real Square fee on each card payment in Milestone 2 (10).

1. **Visit outcomes:** Not home, Not interested, Interested, Call back later, Booked now, Already a customer, Do not knock again. Anything to add or rename?
2. **Mission 1,000:**
   - What counts toward the 1,000? Proposed: a customer's first delivered and paid order, from any source.
   - The daily targets per associate. Proposed: 60 doors, 10 prospects and 3 bookings, which the manager can change per day.
3. **Neighbourhoods:** how should each territory be split? Proposed: we start with the neighbourhood names you give us per territory, each with its ZIPs and a note of streets.
4. **Sales managers:** who are they, and should they see the commission each associate earns? Proposed: yes, read-only.
5. **Starter bag:** what's in it, and what does each one cost? It's needed for the materials count and, in M2, the cost reports.
6. **Associates seeing each other's prospects:** proposed no. They see "Do not knock" on blocked addresses, and a duplicate goes to the manager.
7. **Consent wording:** approved 2026-12-26 with two small edits; the wording is in consent-and-privacy.md.
8. **Data retention:** prospects who never book are anonymised after 18 months without contact. OK?
9. **Field test:** dates (proposed: the week after the build), which associates, and who acts as the sales manager.
10. **Costs (M2):** which cost categories, and who enters them? Proposed categories: associate pay outside commission, printing and bags, van, ads, events, and other.
