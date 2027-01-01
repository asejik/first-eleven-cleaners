# Milestone 1: full test, in order

One pass through everything, about 2 to 3 hours. The AT numbers are the acceptance tests in [milestones.md](milestones.md). Do the steps in order: later ones use what earlier ones made.

**This is the live site.** Use made-up people for prospects, and your own phone, email and card for bookings.

## Before you start

You need:

| Device | Signed in as |
| --- | --- |
| Laptop | You (the owner login, admin) |
| Laptop, a private window | **Mia**, a test sales manager |
| Phone 1 (a real phone, for airplane mode) | **Ada**, a test associate |
| Laptop, another browser | **Bo**, a second test associate |
| Phone 2, or any phone camera | Nobody (scans the QR codes) |

- Names: use invented ones. Phones: `(214) 555-0101`, `-0102` and so on are never real numbers. Addresses: made-up house numbers in a real ZIP of the planned territory.
- Bookings here are real ones: they place a hold on your card and text the owner and driver. Tell Kabasa first. Cancel within 15 minutes and nothing is charged.
- If something is wrong, note the step number and take a screenshot, then carry on.

## 1. Switch and logins (laptop, owner)

1. [ ] Mission Control > Fleet & Staff Roster: add Mia as Sales manager, and Ada and Bo as reps, each with an email you can read. Each gets a set-password link. Set the passwords.
2. [ ] **Routine Members** tab > "Field reps" card at the bottom: add a code for Ada (`1A-W1-AD`) and for Bo (`1A-W1-BO`), type "Field rep" kept. Then type each one's email in their row's "Login email" box and click outside the box: that saves it ("… linked to …").
3. [ ] Settings > Sales Tools is **Off**. As Ada, open `/rep`: only the earnings page. As Mia, sign in: "not found". (AT-17)
4. [ ] Set it to **Field test**. Tick Mia and Ada, not Bo, and save. Ada sees the Today screen. Bo still sees only the earnings page. (AT-17)
5. [ ] Tick Bo too and save. Bo now sees Today.
6. [ ] As Mia, try `/mission-control`, `/mission-control/intake` and `/staff/driver`: none opens. `/mission-control/sales` does. (AT-13)
7. [ ] As Ada, try `/mission-control/sales`: it doesn't open. (AT-12)

### Now set up Kabasa too (owner)

Kabasa is the first real associate, with their own Gmail login. The clean-up in section 13 keeps this setup.

- [ ] Fleet & Staff Roster: Kabasa's Gmail login says **Field Rep**. If not, edit it.
- [ ] Reps list: add their code (1A, wave W1, their initials) and put the Gmail address in "Login email".
- [ ] Settings > Sales Tools: tick them and save.
- [ ] Sales Command Center > Materials: set the starter bag's cost to $1.92 and give Kabasa 50 bags.
- [ ] Assignments: plan **January 5** for Kabasa: their code, territory 1A, one area, the targets, and "3 to 6 PM" in the note.
- [ ] Ask Kabasa to save nobody in the field app until the clean-up is done: anything saved before it is deleted.

## 2. Plan the day (Mia)

8. [ ] Neighbourhoods: the real 1A areas are already there, so only try a wrong one: territory 1A, name "Test", ZIP `75093`, "Add area". It's refused: "Not in territory 1A: 75093."
9. [ ] Assignments: plan **today** for Ada and Bo (code, area, targets, a note). Save, change a target, save again: still one row each.
10. [ ] "Next day", then "Copy from today": Ada and Bo are both planned. Click "Remove" on Bo's row, so Bo has no plan for tomorrow. (AT-14)
11. [ ] Materials: the starter bag's cost shows $1.92. Give Ada 6 bags. Her stock shows 6.

## 3. Visits (Ada, phone 1)

12. [ ] Open `/rep` and add it to the home screen. Today shows the area, the note and the targets. (AT-1)
13. [ ] Record a visit: type an address, tap "Not home". Two taps or fewer after the address. (AT-2)
14. [ ] Record one of each: Not interested, Call back later, Already a customer. Mia's Visits tab shows them within a minute. (AT-2)
15. [ ] Record a visit with "Handed out a starter bag" ticked. Today says 5 bags on hand. (AT-6)
16. [ ] Starter bag: hand out one to an address. Ada has 4. Mia's Materials shows who, where and when, and "Low" for Ada. (AT-6)
17. [ ] At a new address tap "Do not knock again" (it asks twice). As **Bo**, type the same address: "Do not knock", with no reason or name. (AT-5)

## 4. Prospects and consent (Ada, then Bo)

18. [ ] Ada: record "Interested", then "Add them as a prospect". The address is carried over. Mobile `(214) 555-0101`, an email you can read **that has never booked or had an account here** (an alias such as `you+f11@…`), tick "Call me" and "Email me", follow-up by Call for **today**. "Prospect saved." (AT-3)
19. [ ] Mia > Prospects: it shows call and email "yes (2027-01.2)" and the follow-up. (AT-3)
20. [ ] Ada: "New prospect" tab, another person with mobile `-0102`, **no address and no box ticked**. "By" says "No consent yet" and no follow-up can be set. (With an address, "Visit again" is still offered: a visit needs no consent.) (AT-3)
21. [ ] Ada: add the first person again with the same mobile: "Already in your prospects". (AT-4)
22. [ ] Bo: add someone with the same mobile and a different email. Bo sees only "Prospect saved." (AT-4)
23. [ ] Bo: add someone with the phone or email of a customer account of yours: only "Already a First Eleven customer." (AT-4)
24. [ ] Bo's Prospects tab lists only Bo's people. (AT-12)

## 5. Follow-ups (Ada)

25. [ ] Today shows "Follow-ups due today: 1". Open it and tap "Call": the dialler opens. Don't call. (AT-1)
26. [ ] "No answer, try again": keep the suggested day and save. The follow-up moves two days ahead.
27. [ ] Add a prospect at a new address, open them and tap "Do not contact" twice. Their follow-ups are gone. Recording a visit there shows "Do not knock". (AT-5)
28. [ ] Mia > Follow-ups > "Pass to": first, Ada adds one more prospect with "Call me" ticked and a follow-up for tomorrow. Pass **that one** to Bo. It leaves Ada's phone and shows on Bo's.

## 6. Weak signal (Ada, phone 1)

29. [ ] Airplane mode on. Record 5 visits and 2 prospects: "7 waiting to send". (AT-9)
30. [ ] Close the app completely, then reopen it: still 7. (AT-10)
31. [ ] Airplane mode off: all are sent within a minute. Mia sees each one exactly once. (AT-9, AT-10)
32. [ ] Airplane mode on, record one visit, then try to sign out: it warns you. Go back, airplane mode off, let it send, then sign out and in again: nothing is waiting. (AT-11)

## 7. Book with them (Ada, phone 2, your card)

33. [ ] Ada: open the first prospect, "Book with them". Scan the QR code with phone 2. The form has their name, mobile, email and address, and the address bar shows no "lead". (AT-7)
34. [ ] Replace the mobile with your own (one that hasn't booked before, or there's no $15 offer) but **keep the email**. Finish with your card. The price, hold and $15 offer are as on any booking. (AT-7)
35. [ ] The prospect shows Booked, with no follow-ups open. Mia's Conversions tab shows the booking with Ada's name (the code isn't shown on the order's own screen). (AT-7)
36. [ ] My QR: scan it. An empty form opens, with Ada's code on the last step. Don't book.
37. [ ] Airplane mode on: add a prospect with "Save and book with them": Ada's own code is shown. Airplane mode off: theirs replaces it.

The 14-day limit of the link (AT-8) is proved by the automated tests. To see it yourself, keep a photo of one QR code and scan it after 15 days: the form opens empty.

## 8. Duplicates and CSV (Mia)

38. [ ] Prospects > "Possible duplicates": Bo's person from step 22 is there. Review shows both side by side.
39. [ ] Merge and confirm. One is left, and it's gone from Bo's phone. (AT-4)
40. [ ] Ada and Bo each add a person at one address, with different phones. Review > "Not a duplicate": both stay, no flag.
41. [ ] Bo, offline, taps "Do not contact" twice on the prospect passed to him in step 28 (passing needs an open follow-up). Mia > Follow-ups passes it back to Ada. Bo back online: it becomes Do not contact.
42. [ ] Export CSV with a name in the search box: only the matches, and it opens in Excel. Export all: anyone marked Do not contact has no phone or email.

## 9. Reports (Mia, then the owner)

43. [ ] Associates: this week's doors and prospects match what you recorded. "Past days" shows today's plan. No order totals anywhere.
44. [ ] Conversions: the booking from step 34 shows the prospect, Ada and Booked.
45. [ ] Overview: try Today, This week and This month. "Needs you" lists Bo's missing plan for tomorrow (and Kabasa's, unless tomorrow is January 5) and Ada's low stock. Each button opens the right tab.
46. [ ] Pipeline: tap each stage. The list matches the number.
47. [ ] Open Overview and Pipeline on a phone: nothing is cut off at the right.
48. [ ] Ada > My earnings: her own rank and counts, and nobody else's name or figures.
49. [ ] Owner: Growth > "Open the Sales Command Center" opens it.

## 10. One paid order (owner; this charges your card)

50. [ ] Take the order from step 34 through to delivered, with the smallest order allowed. Conversions shows it as paid. Overview's Mission 1,000 goes up by one if it's your first paid order.
51. [ ] Growth > Weekly payouts for this week: paid orders and commission for Ada match the Associates tab. (AT-15)
52. [ ] Refund it in full in Mission Control. The paid count goes back down in both places.

To skip the charge, cancel the order instead within 15 minutes of booking it. Conversions then shows Cancelled, and AT-15 is checked in the field test.

## 11. Privacy tools (Supabase SQL Editor)

Follow `web/supabase/runbooks/privacy-requests.md`, "Someone the field team met":

53. [ ] Find: use the mobile of a test prospect **that didn't book**. It's listed, and the search changes nothing.
54. [ ] Export it: details, visits, follow-ups and consent are there, and no staff names.
55. [ ] Erase it. It's gone from Ada's phone, Mia's list and the CSV. The Associates counts are unchanged.
56. [ ] Find again: nothing is left, or only "do not contact".

## 12. Audit and the rest of the site

57. [ ] The audit log has the merge, "not a duplicate", stock given, plans, the reassignment, the export (without what you searched for) and the switch changes, each with who and when. (AT-16) It has no screen, so in the SQL Editor:
    ```sql
    select created_at, admin_email, action, details from admin_audit_logs order by created_at desc limit 50;
    ```
58. [ ] The next day, Ada's Today shows the plan from step 10. (AT-14)
59. [ ] The website, a normal booking page, intake and the driver screen look as before. (AT-17)
60. [ ] Signed in as a driver, `/rep` shows only My earnings.

AT-18 (all automated checks) is on each pull request.

## 13. Clean up, then the field test

61. [ ] Cancel any test order still open, then clear the cancelled ones with `web/supabase/runbooks/clear-test-orders.md`, with your own test order numbers in its list. The refunded one from section 10 can't be cleared: it stays as a refunded order.
62. [ ] `web/supabase/runbooks/clear-sales-test-data.md`: the preview, then **Part A**, then "Test plans and stock" with only Ada's and Bo's emails.
63. [ ] Overview: no prospects or visits are left. Kabasa still has 50 bags and the January 5 plan.
64. [ ] Untick Ada and Bo in Settings > Sales Tools and deactivate the test logins (Mia too) and their codes. Keep Kabasa ticked. Add other associates as they're hired.
65. [ ] Run the field test with real people (3 to 5 days, [deployment.md](deployment.md)).
66. [ ] Afterwards, **Part B** of the same runbook: Sales Tools to **On**, the preview, then the block.
