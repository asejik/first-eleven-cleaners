# Clearing sales test data (Phase 2)

While **Settings > Sales Tools** is on "Field test", every prospect, visit and hand-out is marked
as test, **including real people met at the door**. So there are two clean-ups:

- **Part A**, after your own test with made-up people: everything marked as test goes.
- **Part B**, after the real field test: only the leftovers you list go. Everyone else becomes a real record.

Deleting is **permanent**. Before each part, take a database backup (Supabase > Database >
Backups) and check that every associate's phone has nothing waiting to send. Run each block in
the Supabase **SQL Editor**, one at a time.

## 1. Preview (changes nothing)

```sql
-- preview-people
select p.id, p.full_name, p.phone, p.email, p.street, p.zip, p.stage, c.full_name as associate, p.created_at,
       case when p.merged_at is not null then 'merged into ' || p.duplicate_of end as merged,
       (select string_agg(o.order_number, ', ') from orders o where o.prospect_id = p.id) as orders
from prospects p left join customers c on c.id = p.owner_id
where p.is_test order by p.created_at;
```

```sql
-- preview-visits
select v.id, c.full_name as associate, v.street, v.unit, v.zip, v.outcome, v.notes, v.prospect_id, v.recorded_at
from sales_visits v left join customers c on c.id = v.associate_id
where v.is_test order by v.recorded_at;
```

```sql
-- preview-hand-outs
select m.id, c.full_name as associate, i.name as item, m.quantity, m.street, m.zip, m.prospect_id, m.visit_id, m.recorded_at
from material_issues m join sales_materials i on i.id = m.material_id left join customers c on c.id = m.associate_id
where m.is_test order by m.recorded_at;
```

Keep a copy: use **Export > CSV** on each result, save the files outside the project folder, and
delete them once you've checked the result.

If the people list shows orders, cancel or refund them in Mission Control, then clear them with
`clear-test-orders.md`. An order that was charged can't be cleared, even once refunded: it isn't
counted as paid, but it stays in Conversions as one of that associate's bookings.

## 2. Part A: delete everything marked as test

Only when every record in the preview is made up. **After the real field test, use Part B.**

It also removes do-not-contact entries that only a test made. One that also matches a real
prospect or visit stays.

```sql
-- part-a
do $$
declare
  n_blocked int; n_materials int; n_visits int; n_people int;
begin
  -- Consent rows can only be deleted while this is on, and only inside this block
  perform set_config('app.consent_delete', 'on', true);
  delete from contact_suppressions s
  where (exists (select 1 from prospects p where p.is_test and s.created_at >= p.created_at - interval '5 minutes'
                 and ((s.kind = 'phone' and s.value = p.phone) or (s.kind = 'email' and s.value = p.email) or (s.kind = 'address' and s.value = p.home_key)))
      or exists (select 1 from sales_visits v where v.is_test and s.kind = 'address' and s.value = v.home_key and s.created_at >= v.created_at - interval '5 minutes'))
    and not exists (select 1 from prospects p where not p.is_test
                 and ((s.kind = 'phone' and s.value = p.phone) or (s.kind = 'email' and s.value = p.email) or (s.kind = 'address' and s.value = p.home_key)))
    and not exists (select 1 from sales_visits v where not v.is_test and s.kind = 'address' and s.value = v.home_key);
  get diagnostics n_blocked = row_count;
  delete from material_issues where is_test;
  get diagnostics n_materials = row_count;
  delete from sales_visits where is_test;
  get diagnostics n_visits = row_count;
  delete from prospects where is_test; -- their follow-ups and consent go with them
  get diagnostics n_people = row_count;
  perform set_config('app.consent_delete', 'off', true);
  raise notice 'Deleted % prospects, % visits, % hand-outs, % do-not-contact entries', n_people, n_visits, n_materials, n_blocked;
end $$;
```

### Test plans and stock

Plans and stock counts have no test mark, so name the **test logins** to clear. Everyone else's
plans and stock stay, so a real associate can be set up before the test. This shows who has any:

```sql
-- plans-and-stock-preview
select c.full_name, c.email,
       (select count(*) from sales_assignments a where a.associate_id = c.id) as plans,
       (select count(*) from material_issues m where m.associate_id = c.id and m.kind <> 'handed_out') as stock_movements
from customers c
where exists (select 1 from sales_assignments a where a.associate_id = c.id)
   or exists (select 1 from material_issues m where m.associate_id = c.id and m.kind <> 'handed_out')
order by c.full_name;
```

Put the test logins' emails in the list, never a real associate's. It stops, changing nothing,
if an email isn't a staff login.

```sql
-- plans-and-stock
do $$
declare
  test_logins text[] := array['ada@example.com', 'bo@example.com']; -- change these
  ids uuid[]; missing text; n_plans int; n_stock int;
begin
  select string_agg(e, ', ') into missing from unnest(test_logins) e
    where not exists (select 1 from customers c where lower(c.email) = lower(trim(e)) and c.role <> 'customer');
  if missing is not null then
    raise exception 'Nothing changed: no staff login with this email: %', missing;
  end if;
  select array_agg(c.id) into ids from customers c join unnest(test_logins) e on lower(c.email) = lower(trim(e));
  delete from sales_assignments where associate_id = any(ids);
  get diagnostics n_plans = row_count;
  delete from material_issues where kind <> 'handed_out' and associate_id = any(ids);
  get diagnostics n_stock = row_count;
  raise notice 'Deleted % plans and % stock movements', n_plans, n_stock;
end $$;
```

Do this before removing the test logins from the staff list. Then run the preview again: only
real associates are left.

## 3. Part B: after the real field test

1. Turn Sales Tools to **On**. From now on, new records are real. The field test's own ones are left out of the counts until step 3.
2. Run the preview again. Copy the IDs of anything that was only a test into the three lists. Leave a list as `'{}'` if there's nothing. **Check the `merged` column**: a test row merged into a real person can be listed, but never list the real person's row.
3. Run the block. It deletes what you listed, then marks **everything else as real**.

It stops, changing nothing, if an ID isn't a test record, or if a listed person has another
record merged into theirs that isn't listed too (it could be a real person's).

```sql
-- part-b
do $$
declare
  test_people uuid[] := '{}'; -- for example: array['11111111-1111-1111-1111-111111111111']::uuid[]
  test_visits uuid[] := '{}';
  test_hand_outs uuid[] := '{}';
  others text;
  n int;
begin
  if exists (select 1 from unnest(test_people) x where not exists (select 1 from prospects p where p.id = x and p.is_test))
     or exists (select 1 from unnest(test_visits) x where not exists (select 1 from sales_visits v where v.id = x and v.is_test))
     or exists (select 1 from unnest(test_hand_outs) x where not exists (select 1 from material_issues m where m.id = x and m.is_test)) then
    raise exception 'Nothing changed: an ID in the lists is not a test record. Check them against the preview.';
  end if;
  select string_agg(p.id || ' (' || p.full_name || ')', ', ') into others from prospects p
    where p.duplicate_of = any(test_people) and p.merged_at is not null and p.id <> all(test_people);
  if others is not null then
    raise exception 'Nothing changed: these are merged into someone you listed. List them too if they are tests: %', others;
  end if;
  perform set_config('app.consent_delete', 'on', true);
  delete from material_issues where is_test and (id = any(test_hand_outs) or prospect_id = any(test_people) or visit_id = any(test_visits)
    or visit_id in (select id from sales_visits where prospect_id = any(test_people)));
  delete from sales_visits where is_test and (prospect_id = any(test_people) or id = any(test_visits));
  delete from prospects where is_test and id = any(test_people);
  perform set_config('app.consent_delete', 'off', true);

  update prospects set is_test = false where is_test;
  get diagnostics n = row_count;
  update sales_visits set is_test = false where is_test;
  update material_issues set is_test = false where is_test;
  raise notice 'Deleted % prospects. % are now real.', cardinality(test_people), n;
end $$;
```

A test that used "Do not contact" leaves its entry on the do-not-contact list. If the number,
email or address was made up it does no harm.

## 4. Check

- Run the preview again: all three lists are empty. If something is left, it was saved while you
  worked: run the same part again (Part B with empty lists).
- Mission Control > Sales > Overview: the counts are what you expect.
- Materials: each associate's stock on hand is right. Deleting test hand-outs puts those items
  back in their count, so correct it there if the bags really went out.
