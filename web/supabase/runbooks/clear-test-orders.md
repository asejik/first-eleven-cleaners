# Clearing test orders before launch (client 2026-12-01)

Deleting orders is **permanent**. Their items, events, photos rows, claims and checks go with
them. Take a database backup first (Supabase > Database > Backups). Run each block in the
Supabase SQL editor.

## 1. Preview (changes nothing)

```sql
select o.order_number, o.status, o.pickup_date, o.total, o.payment_status, o.hold_status,
       c.full_name, c.email,
       (select count(*) from order_payments p where p.order_id = o.id) as square_payments
from orders o join customers c on c.id = o.customer_id
order by o.created_at;
```

Never delete a real customer's order. As of 2026-12-01, `F11-2026-5F3C139D` is the client's
own real order.

## 2. Delete the SEC26 test orders

Add other order numbers to the list only after the owner confirms each is a test. The block
stops, deleting nothing, if any listed order has a live card hold or was ever charged. Cancelling
an order in Mission Control releases its hold, and then it can be deleted. A charged order stays
for the tax records: refund it instead.

```sql
do $$
declare
  targets text[] := array['F11-2026-A26FD077', 'F11-2026-F7C240FB', 'F11-2026-A1CD90A8', 'F11-2026-062F23ED'];
  blocked text;
  removed int;
begin
  select string_agg(order_number, ', ') into blocked
  from orders o
  where o.order_number = any(targets)
    and (o.hold_status = 'held' or o.payment_status in ('charged', 'refunded') or exists (select 1 from order_payments p where p.order_id = o.id and p.status in ('approved', 'completed')));
  if blocked is not null then
    raise exception 'Nothing deleted. These have a live hold or were charged: %', blocked;
  end if;
  delete from orders where order_number = any(targets);
  get diagnostics removed = row_count;
  raise notice 'Deleted % order(s)', removed;
end $$;
```

Then run the preview again. Photo files stay in storage; they are no longer linked to anything.
The test customer account stays: remove it with `privacy-requests.md` if wanted.
