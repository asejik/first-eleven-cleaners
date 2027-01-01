import { activeStaffOnly } from '@/lib/staff-active';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { allRows } from '@/lib/supabase/all-rows';
import { FIELD_ROLES, SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { MaterialActionSchema, STARTER_BAG_ID, onHand } from '@/lib/sales-materials';
import { isPlanDate } from '@/lib/sales-assignments';
import { payoutWeekOf } from '@/lib/rep-payouts';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { addDaysToDate, texasDayStartUtc } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * Materials (docs/phase-2/screens.md, Sales Command Center "Materials", AT-6, AT-16). Sales
 * managers and the owner.
 *
 * GET ?week=YYYY-MM-DD (any day in the week, this week by default): the items, each associate's
 * stock, and that week's hand-outs (who, what, where, when) with totals by associate and area.
 *
 * POST: add_item, update_item (rename, cost, switch on or off; items are never deleted), give and
 * take_back (stock to and from an associate, counted once per client_id). Audit-logged.
 */
export const dynamic = 'force-dynamic';

const LISTED = 200;

interface IssueRow {
  id: string;
  material_id: string;
  quantity: number;
  associate_id: string;
  prospect_id: string | null;
  visit_id: string | null;
  street: string | null;
  unit: string | null;
  zip: string | null;
  territory_id: string | null;
  is_test: boolean;
  recorded_at: string;
}

/** Rows by id, 100 at a time so the request's address stays short. */
async function byIds<T>(ids: string[], read: (part: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await read(ids.slice(i, i + 100));
    if (error) throw error;
    out.push(...(data ?? []));
  }
  return out;
}

/** Quantities per item for each key (associate or area), biggest first. */
function totals(rows: IssueRow[], keyOf: (r: IssueRow) => string, nameOf: (key: string) => string) {
  const out = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const items = out.get(keyOf(r)) ?? {};
    items[r.material_id] = (items[r.material_id] ?? 0) + r.quantity;
    out.set(keyOf(r), items);
  }
  const sum = (items: Record<string, number>) => Object.values(items).reduce((a, b) => a + b, 0);
  return [...out].map(([key, items]) => ({ key, name: nameOf(key), items })).sort((a, b) => sum(b.items) - sum(a.items) || a.name.localeCompare(b.name));
}

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-materials' });
    if (guard.error) return guard.error;
    const asked = new URL(request.url).searchParams.get('week');
    const thisWeek = payoutWeekOf(new Date());
    const week = isPlanDate(asked) ? payoutWeekOf(`${asked}T18:00:00Z`) : thisWeek;
    const shape = { week, weekEnd: addDaysToDate(week, 6), thisWeek };
    if (!isSalesDbConfigured()) {
      const starter = { id: STARTER_BAG_ID, name: 'Starter bag', unit_cost: null, active: true };
      return NextResponse.json({ ...shape, materials: [starter], associates: [], stock: [], byAssociate: [], byArea: [], handOuts: [], limited: false });
    }

    const supabase = createAdminClient();
    const [materials, staff, stock, territories, issues] = await Promise.all([
      supabase.from('sales_materials').select('id, name, unit_cost, active').order('name'),
      supabase.from('customers').select('id, full_name, auth_id').in('role', FIELD_ROLES).order('full_name'),
      supabase.from('material_stock').select('associate_id, material_id, given, handed_out, returned'),
      supabase.from('territories').select('id, name'),
      allRows<IssueRow>((from, to) =>
        supabase
          .from('material_issues')
          .select('id, material_id, quantity, associate_id, prospect_id, visit_id, street, unit, zip, territory_id, is_test, recorded_at')
          .eq('kind', 'handed_out')
          .gte('recorded_at', texasDayStartUtc(week))
          .lt('recorded_at', texasDayStartUtc(addDaysToDate(week, 7)))
          .order('recorded_at', { ascending: false })
          .order('id')
          .range(from, to)
      ),
    ]);
    for (const r of [materials, staff, stock, territories]) if (r.error) throw r.error;

    // Someone who has left still shows by name
    const names = new Map((staff.data || []).map((c) => [c.id, c.full_name]));
    const missing = [...new Set([...(stock.data || []).map((s) => s.associate_id), ...issues.map((i) => i.associate_id)])].filter((id) => !names.has(id));
    if (missing.length) {
      const { data, error } = await supabase.from('customers').select('id, full_name').in('id', missing);
      if (error) throw error;
      for (const c of data || []) names.set(c.id, c.full_name);
    }
    const personName = (id: string) => names.get(id) || 'Staff member';
    const areas = new Map((territories.data || []).map((t) => [t.id, t.name]));

    // "Where" comes from the visit or the prospect, unless the hand-out has its own address
    const listed = issues.slice(0, LISTED);
    const ids = (key: 'prospect_id' | 'visit_id') => [...new Set(listed.map((i) => i[key]).filter((id): id is string => Boolean(id)))];
    const [prospects, visits] = await Promise.all([
      byIds(ids('prospect_id'), (part) => supabase.from('prospects').select('id, full_name, street, unit, zip').in('id', part)),
      byIds(ids('visit_id'), (part) => supabase.from('sales_visits').select('id, street, unit, zip').in('id', part)),
    ]);
    const prospectOf = new Map(prospects.map((p) => [p.id, p]));
    const visitOf = new Map(visits.map((v) => [v.id, v]));

    return NextResponse.json({
      ...shape,
      materials: materials.data || [],
      // Stock is given only to staff who can still sign in; what a deactivated person holds still shows below
      associates: (await activeStaffOnly(supabase, staff.data || [])).map((c) => ({ id: c.id, name: c.full_name })),
      stock: (stock.data || [])
        .map((s) => ({ ...s, name: personName(s.associate_id), on_hand: onHand(s) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      byAssociate: totals(issues, (i) => i.associate_id, personName),
      byArea: totals(issues, (i) => i.territory_id ?? '', (id) => (id ? `${id} ${areas.get(id) ?? ''}`.trim() : 'Outside the territories')),
      limited: issues.length > LISTED,
      handOuts: listed.map((i) => {
        const prospect = i.prospect_id ? prospectOf.get(i.prospect_id) : undefined;
        const place = (i.visit_id && visitOf.get(i.visit_id)) || prospect || i;
        return {
          id: i.id,
          material_id: i.material_id,
          quantity: i.quantity,
          associate_name: personName(i.associate_id),
          prospect_name: prospect?.full_name ?? null,
          address: [place.street, place.unit, place.zip].filter(Boolean).join(', '),
          recorded_at: i.recorded_at,
          is_test: i.is_test,
        };
      }),
    });
  } catch (err: unknown) {
    return apiError('api/sales/materials', err, 500);
  }
}

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-materials-write', max: 60 });
    if (guard.error) return guard.error;
    const parsed = MaterialActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Check the item, the associate and the number.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const input = parsed.data;
    const supabase = createAdminClient();
    const audit = (action: string, targetType: string, targetId: string, details: Parameters<typeof recordAdminAction>[1]['details']) =>
      recordAdminAction(supabase, { actor: guard.caller, action, targetType, targetId, details, ip: getClientIp(request) });
    const sameName = () => NextResponse.json({ error: 'There’s already an item with this name.' }, { status: 409 });

    if (input.action === 'add_item') {
      const { data, error } = await supabase.from('sales_materials').insert({ name: input.name, unit_cost: input.unit_cost ?? null }).select('id, name, unit_cost').single();
      if (error?.code === '23505') return sameName();
      if (error) throw error;
      await audit('sales.material.create', 'sales_material', data.id, { name: data.name, unit_cost: data.unit_cost });
      return NextResponse.json({ ok: true });
    }

    if (input.action === 'update_item') {
      const changes = {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.unit_cost !== undefined && { unit_cost: input.unit_cost }),
        ...(input.active !== undefined && { active: input.active }),
      };
      if (Object.keys(changes).length === 0) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });
      const { data: before, error: readErr } = await supabase.from('sales_materials').select('name, unit_cost, active').eq('id', input.id).maybeSingle();
      if (readErr) throw readErr;
      if (!before) return NextResponse.json({ error: 'Not found' }, { status: 404 });
      const from = { name: before.name, unit_cost: before.unit_cost, active: before.active };
      const { error } = await supabase.from('sales_materials').update(changes).eq('id', input.id);
      if (error?.code === '23505') return sameName();
      if (error) throw error;
      await audit('sales.material.update', 'sales_material', input.id, { from, to: changes });
      return NextResponse.json({ ok: true });
    }

    const { material_id, associate_id, quantity, client_id } = input;
    const [repeat, material, associate, stock] = await Promise.all([
      supabase.from('material_issues').select('id').eq('client_id', client_id).maybeSingle(),
      supabase.from('sales_materials').select('id, name, active').eq('id', material_id).maybeSingle(),
      supabase.from('customers').select('id, role').eq('id', associate_id).maybeSingle(),
      supabase.from('material_stock').select('given, handed_out, returned').eq('associate_id', associate_id).eq('material_id', material_id).maybeSingle(),
    ]);
    for (const r of [repeat, material, associate, stock]) if (r.error) throw r.error;
    if (repeat.data) return NextResponse.json({ ok: true, already: true });
    if (!material.data) return NextResponse.json({ error: 'Choose an item.' }, { status: 400 });
    if (!associate.data) return NextResponse.json({ error: 'Choose an associate.' }, { status: 400 });
    if (input.action === 'give') {
      if (!material.data.active) return NextResponse.json({ error: 'This item is switched off.' }, { status: 409 });
      if (!(FIELD_ROLES as string[]).includes(associate.data.role ?? '')) return NextResponse.json({ error: 'Choose an associate.' }, { status: 400 });
    } else {
      // Stock can come back from someone who has left, but never more than they hold
      const held = stock.data ? onHand(stock.data) : 0;
      if (quantity > held) return NextResponse.json({ error: `They have ${Math.max(0, held)} on hand.` }, { status: 409 });
    }
    const { error } = await supabase
      .from('material_issues')
      .insert({ client_id, material_id, associate_id, quantity, kind: input.action === 'give' ? 'stock_in' : 'returned', created_by: guard.caller.id });
    if (error?.code === '23505') return NextResponse.json({ ok: true, already: true });
    if (error) throw error;
    await audit(input.action === 'give' ? 'sales.stock.give' : 'sales.stock.take_back', 'customer', associate_id, { material_id, item: material.data.name, quantity });
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return apiError('api/sales/materials', err, 500);
  }
}
