# Weak signal: offline recording

**What was agreed:** if a visit can't save because of weak signal, the phone keeps it and sends it automatically once the signal returns. It's part of Milestone 1.

**Out of scope:** working for hours with no signal at all. The app still needs signal to open and to load the day's assignment. If the field test shows long dead zones, full offline mode can be quoted separately.

## What gets queued

These are the actions an associate takes at the door:
- record a visit
- register a prospect, with their consent
- hand out a starter bag
- complete a follow-up

Viewing screens, the booking hand-off, and anything a manager does all need a connection. Booking always needs a connection, because the card is checked at booking.

## How it works

```mermaid
sequenceDiagram
  participant A as Associate's phone
  participant Q as Queue (on the phone)
  participant S as Server
  A->>Q: Tap "Interested" (item gets a client_id)
  Q->>S: Send
  S--xQ: No signal / timeout
  Q-->>A: "1 waiting to send"
  Note over Q: Retry when signal returns,<br/>when the app is reopened,<br/>and every 30 s / 1 / 2 / 5 min
  Q->>S: Send again (same client_id)
  S->>S: Save once (unique client_id)
  S-->>Q: Saved (or "already saved")
  Q-->>A: Note disappears
```

1. Every queued item gets a `client_id` (a UUID) on the phone, when it's tapped.
2. The app tries to send it straight away. If that fails (no network, a timeout of about 8 seconds, or a server error), the item stays in the queue.
3. The screen shows "1 visit waiting to send" (or "3 waiting"). The associate carries on; they don't have to do anything.
4. **When the queue retries:**
   - when the phone comes back online (the browser's `online` event)
   - when the app is brought back to the front or reopened
   - on a timer: 30 s, then 1 min, 2 min, then every 5 min
5. **The server saves each `client_id` once.** The unique index on `client_id` makes a second copy impossible. If the item was already saved (the first send worked but the reply was lost), the server answers "already saved" and the queue drops it.
6. **Items are sent in the order they were tapped.** A visit that refers to a prospect created offline is sent after that prospect.
7. **The duplicate check runs on the server when the item arrives.** If someone else registered that household meanwhile, it's flagged for the manager, as normal. The associate isn't shown the other person's data.
8. **An item the server refuses** (not allowed, or invalid data) is dropped from the queue. It shows in a "Couldn't save" list for the associate to check. It's never retried forever.

## Where the queue lives

- It's kept in the phone's browser storage (IndexedDB), under the signed-in associate's id.
- It holds only the unsent items, never the day's prospect list or anyone else's data.
- Signing out first tries once more to send, then wipes the queue. If items are still unsent, the app warns: "2 visits haven't been sent yet. Sign out anyway?"
- The service worker keeps its rule from PR-28: no private page or API response is ever cached on the phone.

## Tests

- **Automated:**
  - The queue sends, retries and drops in the right order.
  - The server treats the same `client_id` sent twice as one save.
  - A refused item lands in "Couldn't save".
  - Sign-out wipes the queue.
- **On a real phone, in airplane mode, during the field test:**
  - Record 5 visits and 2 prospects with airplane mode on. The count shows 7 waiting.
  - Turn airplane mode off. Everything sends within a minute, and the manager sees exactly 5 visits and 2 prospects.
  - Kill the app with items waiting, reopen it with signal, and they send.
