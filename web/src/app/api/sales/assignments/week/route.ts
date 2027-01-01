import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { allRows } from '@/lib/supabase/all-rows';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { isPlanDate } from '@/lib/sales-assignments';
import { PlanImportSchema, checkPlanRows, mondayOf, type PlanToSave } from '@/lib/week-plan';
import { activeStaffOnly } from '@/lib/staff-active';
import { addDaysToDate, texasDate } from '@/lib/texas-time';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/**
 * A week of plans (lib/week-plan.ts). Sales managers and the owner.
 * GET ?week=: who is planned where, Monday to Sunday.
 * POST: a pasted or uploaded week. Every row is checked here again; without `save` nothing is
 * written and the answer says what would be added, replaced and refused. With `save`, each row
 * that passes replaces that associate's plan for that day (a day with visits already recorded is
 * refused, as on the daily planner) and the load is audit-logged with its counts.
 */
export const dynamic = 'force-dynamic';

type Admin = ReturnType<typeof createAdminClient>;
const STARTED = 'Visits are already recorded for this day, so it can’t be changed.';

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'assignments' });
    if (guard.error) return guard.error;
    const asked = new URL(request.url).searchParams.get('week');
    const week = mondayOf(isPlanDate(asked) ? asked : texasDate());
    if (!isSalesDbConfigured()) return NextResponse.json({ week, today: texasDate(), plans: [] });
    const supabase = createAdminClient();
    const { data: plans, error } = await supabase
      .from('sales_assignments')
      .select('assignment_date, associate_id, neighbourhood_id, territory_id, blocks')
      .gte('assignment_date', week)
      .lte('assignment_date', addDaysToDate(week, 6))
      .limit(1000);
    if (error) throw error;
    const ids = (list: (string | null)[]) => [...new Set(list.filter((v): v is string => Boolean(v)))];
    const [people, areas] = await Promise.all([
      supabase.from('customers').select('id, full_name').in('id', ids((plans || []).map((p) => p.associate_id))),
      supabase.from('neighbourhoods').select('id, name').in('id', ids((plans || []).map((p) => p.neighbourhood_id))),
    ]);
    if (people.error) throw people.error;
    if (areas.error) throw areas.error;
    const name = new Map((people.data || []).map((p) => [p.id, p.full_name]));
    const area = new Map((areas.data || []).map((a) => [a.id, a.name]));
    return NextResponse.json({
      week,
      today: texasDate(),
      plans: (plans || []).map((p) => ({
        date: p.assignment_date,
        associate_id: p.associate_id,
        associate: name.get(p.associate_id) ?? 'Associate',
        area: p.neighbourhood_id ? area.get(p.neighbourhood_id) ?? 'Area' : `Whole territory ${p.territory_id}`,
        blocks: p.blocks ?? [],
      })),
    });
  } catch (err: unknown) {
    return apiError('api/sales/assignments/week', err, 500);
  }
}

/** Active associates with their active codes, active areas, and the blocks that have doors. */
async function planContext(supabase: Admin, areaNames: string[]) {
  const [associates, codes, areas] = await Promise.all([
    supabase.from('customers').select('id, full_name, auth_id').eq('role', 'rep'),
    supabase.from('reps').select('code, territory_id, login_customer_id').eq('active', true).not('login_customer_id', 'is', null),
    supabase.from('neighbourhoods').select('id, name, territory_id').eq('active', true),
  ]);
  for (const r of [associates, codes, areas]) if (r.error) throw r.error;
  // Only the doors of the areas the paste names
  const wanted = new Set(areaNames.map((n) => n.trim().toLowerCase().replace(/\s+/g, ' ')));
  const areaIds = (areas.data || []).filter((a) => wanted.has(a.name.trim().toLowerCase().replace(/\s+/g, ' '))).map((a) => a.id);
  const doors = areaIds.length
    ? await allRows<{ neighbourhood_id: string; block: number | null }>((a, b) =>
        supabase.from('doors').select('id, neighbourhood_id, block').in('neighbourhood_id', areaIds).eq('active', true).not('block', 'is', null).order('id').range(a, b)
      )
    : [];
  const active = await activeStaffOnly(supabase, associates.data || []);
  const blocksByArea = new Map<string, Set<number>>();
  for (const d of doors) {
    const set = blocksByArea.get(d.neighbourhood_id) ?? new Set<number>();
    set.add(d.block as number);
    blocksByArea.set(d.neighbourhood_id, set);
  }
  return {
    associates: active.map((a) => ({
      id: a.id,
      name: a.full_name ?? '',
      codes: (codes.data || []).filter((c) => c.login_customer_id === a.id).map((c) => ({ code: c.code, territory_id: c.territory_id })),
    })),
    areas: areas.data || [],
    blocksByArea,
  };
}

/** The plans already saved for these associates and days, and which of them have visits. */
async function existingPlans(supabase: Admin, ready: PlanToSave[]) {
  const dates = [...new Set(ready.map((r) => r.assignment_date))];
  const people = [...new Set(ready.map((r) => r.associate_id))];
  if (ready.length === 0) return { byKey: new Map<string, string[]>(), started: new Set<string>() };
  const { data, error } = await supabase.from('sales_assignments').select('id, associate_id, assignment_date').in('assignment_date', dates).in('associate_id', people).limit(1000);
  if (error) throw error;
  const byKey = new Map<string, string[]>();
  for (const p of data || []) byKey.set(`${p.associate_id}|${p.assignment_date}`, [...(byKey.get(`${p.associate_id}|${p.assignment_date}`) ?? []), p.id]);
  const started = new Set<string>();
  const ids = (data || []).map((p) => p.id);
  for (let i = 0; i < ids.length; i += 100) {
    // One row per plan is enough to know it has started
    await Promise.all(
      ids.slice(i, i + 100).map(async (id) => {
        const { count, error: vErr } = await supabase.from('sales_visits').select('id', { count: 'exact', head: true }).eq('assignment_id', id);
        if (vErr) throw vErr;
        if ((count ?? 0) > 0) started.add(id);
      })
    );
  }
  return { byKey, started };
}

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'assignments-write', max: 60 });
    if (guard.error) return guard.error;
    const parsed = PlanImportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success || !isPlanDate(parsed.data.week_start)) return NextResponse.json({ error: 'Choose the week and give between 1 and 300 rows.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const { rows, save, week_start } = parsed.data;

    const checked = checkPlanRows(rows, { today: texasDate(), weekStart: week_start, ...(await planContext(supabase, rows.map((r) => r.area))) });
    const { byKey, started } = await existingPlans(supabase, checked.ready);
    const refused = [...checked.refused];
    const ready: PlanToSave[] = [];
    for (const r of checked.ready) {
      const had = byKey.get(`${r.associate_id}|${r.assignment_date}`) ?? [];
      if (had.some((id) => started.has(id))) refused.push({ line: r.line, what: `${r.assignment_date}, ${r.associate_name}, ${r.area_name}`, reason: STARTED });
      else ready.push(r);
    }
    refused.sort((a, b) => a.line - b.line);
    const replaced = ready.filter((r) => byKey.has(`${r.associate_id}|${r.assignment_date}`)).length;
    const summary = { added: ready.length - replaced, replaced, refused };
    if (!save) return NextResponse.json({ saved: false, ...summary });

    const values = (r: PlanToSave) => ({
      assignment_date: r.assignment_date,
      associate_id: r.associate_id,
      rep_code: r.rep_code ?? null,
      territory_id: r.territory_id,
      neighbourhood_id: r.neighbourhood_id ?? null,
      blocks: r.blocks,
      target_doors: r.target_doors,
      target_prospects: r.target_prospects,
      target_bookings: r.target_bookings,
      notes: r.notes ?? null,
    });
    // A plan that exists is changed in place (as the daily planner does), so a failure part-way
    // never leaves a day without its plan; extra rows for the same day go first
    for (const r of ready) {
      const [keep, ...extra] = byKey.get(`${r.associate_id}|${r.assignment_date}`) ?? [];
      if (!keep) continue;
      if (extra.length) {
        const { error } = await supabase.from('sales_assignments').delete().in('id', extra);
        if (error) throw error;
      }
      const { error } = await supabase.from('sales_assignments').update(values(r)).eq('id', keep);
      if (error) throw error;
    }
    const fresh = ready.filter((r) => !byKey.has(`${r.associate_id}|${r.assignment_date}`));
    if (fresh.length) {
      const { error } = await supabase.from('sales_assignments').insert(fresh.map((r) => ({ ...values(r), created_by: guard.caller.id })));
      if (error) throw error;
    }
    await recordAdminAction(supabase, {
      actor: guard.caller,
      action: 'sales.assignment.import',
      targetType: 'sales_assignment',
      targetId: week_start,
      details: { added: summary.added, replaced, refused: refused.length, days: [...new Set(ready.map((r) => r.assignment_date))].sort() },
      ip: getClientIp(request),
    });
    return NextResponse.json({ saved: true, ...summary });
  } catch (err: unknown) {
    return apiError('api/sales/assignments/week', err, 500);
  }
}
