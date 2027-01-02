import { activeStaffOnly } from '@/lib/staff-active';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { AssignmentSchema, copyPlan, isPlanDate, lastKnocked } from '@/lib/sales-assignments';
import { addDaysToDate, texasDate } from '@/lib/texas-time';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';
import { noDoorsInBlocks } from '@/lib/week-plan';

/**
 * The daily plan (docs/phase-2/screens.md "Assignments", AT-14): one row per associate per
 * Dallas day. Sales managers and the owner. Saving replaces that associate's plan for the day;
 * "Copy from today" fills in associates not yet planned. Every change is audit-logged (AT-16).
 */
export const dynamic = 'force-dynamic';

type Admin = ReturnType<typeof createAdminClient>;
const COLUMNS = 'id, assignment_date, associate_id, rep_code, territory_id, neighbourhood_id, target_doors, target_prospects, target_bookings, notes, blocks';
const KNOCKED_DAYS = 120;

const Copy = z.object({ action: z.literal('copy'), from: z.string(), to: z.string() });
const Remove = z.object({ associate_id: z.string().uuid(), assignment_date: z.string() });

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'assignments' });
    if (guard.error) return guard.error;
    const today = texasDate();
    const asked = new URL(request.url).searchParams.get('date');
    const date = isPlanDate(asked) ? asked : addDaysToDate(today, 1);
    if (!isSalesDbConfigured()) {
      return NextResponse.json({ date, today, associates: [], assignments: [], neighbourhoods: [], territories: [], lastKnocked: { neighbourhoods: {}, territories: {} } });
    }
    const supabase = createAdminClient();
    const since = addDaysToDate(today, -KNOCKED_DAYS);
    const [associates, codes, assignments, neighbourhoods, territories, recent] = await Promise.all([
      supabase.from('customers').select('id, full_name, auth_id').eq('role', 'rep').order('full_name'),
      supabase.from('reps').select('code, territory_id, login_customer_id').eq('active', true).not('login_customer_id', 'is', null),
      supabase.from('sales_assignments').select(COLUMNS).eq('assignment_date', date),
      supabase.from('neighbourhoods').select('id, territory_id, name').eq('active', true).order('name'),
      supabase.from('territories').select('id, name').order('id'),
      supabase.from('sales_assignments').select('id, assignment_date, territory_id, neighbourhood_id').gte('assignment_date', since).lte('assignment_date', today).order('assignment_date', { ascending: false }).limit(1000),
    ]);
    for (const r of [associates, codes, assignments, neighbourhoods, territories, recent]) if (r.error) throw r.error;

    // Deactivated staff keep their role until removed, but can't be planned
    const planned = new Set((assignments.data || []).map((r) => r.associate_id));
    const active = new Set((await activeStaffOnly(supabase, associates.data || [])).map((a) => a.id));
    const listed = (associates.data || []).filter((a) => active.has(a.id) || planned.has(a.id));
    const knocked = await lastKnocked(recent.data || [], (id) => hasVisits(supabase, id));

    const codesByLogin = new Map<string, { code: string; territory_id: string }[]>();
    for (const c of codes.data || []) {
      const list = codesByLogin.get(c.login_customer_id as string) ?? [];
      list.push({ code: c.code, territory_id: c.territory_id });
      codesByLogin.set(c.login_customer_id as string, list);
    }

    return NextResponse.json({
      date,
      today,
      associates: listed.map((a) => ({ id: a.id, name: a.full_name, codes: codesByLogin.get(a.id) ?? [] })),
      assignments: assignments.data || [],
      neighbourhoods: neighbourhoods.data || [],
      territories: territories.data || [],
      lastKnocked: knocked,
    });
  } catch (err: unknown) {
    return apiError('api/sales/assignments', err, 500);
  }
}

/** Whether any door was recorded against this assignment (a one-row lookup). */
async function hasVisits(supabase: Admin, assignmentId: string): Promise<boolean> {
  const { count, error } = await supabase.from('sales_visits').select('id', { count: 'exact', head: true }).eq('assignment_id', assignmentId);
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** A day with visits already recorded can't be changed or removed: they'd lose their area. */
async function anyVisits(supabase: Admin, ids: string[]): Promise<boolean> {
  for (const id of ids) if (await hasVisits(supabase, id)) return true;
  return false;
}

const STARTED = 'Visits are already recorded for this day, so it can’t be changed.';

/** Checks the row against the database: a rep, their own active code, an active area in the territory. */
async function rowProblem(supabase: Admin, row: z.infer<typeof AssignmentSchema>): Promise<string | null> {
  const { data: associate } = await supabase.from('customers').select('id, role').eq('id', row.associate_id).maybeSingle();
  if (!associate || associate.role !== 'rep') return 'Choose an associate.';
  const { data: territory } = await supabase.from('territories').select('id').eq('id', row.territory_id).maybeSingle();
  if (!territory) return 'Choose a territory.';
  if (row.rep_code) {
    const { data: rep } = await supabase.from('reps').select('code, login_customer_id, active').eq('code', row.rep_code).maybeSingle();
    if (!rep || !rep.active || rep.login_customer_id !== row.associate_id) return 'That code isn’t linked to this associate.';
  }
  if (row.neighbourhood_id) {
    const { data: area } = await supabase.from('neighbourhoods').select('name, territory_id, active').eq('id', row.neighbourhood_id).maybeSingle();
    if (!area || !area.active || area.territory_id !== row.territory_id) return 'Choose an area in that territory.';
    // A block with no doors would give the associate an empty walk list
    const blocks = [...new Set(row.blocks ?? [])];
    if (blocks.length) {
      const { data: doors, error } = await supabase.from('doors').select('block').eq('neighbourhood_id', row.neighbourhood_id).eq('active', true).in('block', blocks).limit(1000);
      if (error) throw error;
      const have = new Set((doors || []).map((d) => d.block));
      // 1,000 rows may not reach every block: only a block none of them shows is looked up on its own
      const missing: number[] = [];
      for (const b of blocks.filter((x) => !have.has(x))) {
        const { count, error: cErr } = await supabase.from('doors').select('id', { count: 'exact', head: true }).eq('neighbourhood_id', row.neighbourhood_id).eq('active', true).eq('block', b);
        if (cErr) throw cErr;
        if (!count) missing.push(b);
      }
      if (missing.length) return noDoorsInBlocks(area.name, missing.sort((a, b) => a - b));
    }
  }
  return null;
}

export async function PUT(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'assignments-write', max: 60 });
    if (guard.error) return guard.error;
    const parsed = AssignmentSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success || !isPlanDate(parsed.data.assignment_date)) return NextResponse.json({ error: 'Check the day, the territory and the targets.' }, { status: 400 });
    if (parsed.data.assignment_date < texasDate()) return NextResponse.json({ error: 'Past days can’t be changed.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const problem = await rowProblem(supabase, parsed.data);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    // Blocks belong to an area: a whole-territory day has none
    const row = { ...parsed.data, rep_code: parsed.data.rep_code || null, neighbourhood_id: parsed.data.neighbourhood_id || null, notes: parsed.data.notes || null, blocks: parsed.data.neighbourhood_id ? [...new Set(parsed.data.blocks ?? [])].sort((a, b) => a - b) : [] };
    const { data: existing, error: exErr } = await supabase
      .from('sales_assignments')
      .select('id')
      .eq('associate_id', row.associate_id)
      .eq('assignment_date', row.assignment_date)
      .order('created_at');
    if (exErr) throw exErr;
    let saved;
    if (existing && existing.length) {
      if (await anyVisits(supabase, existing.map((e) => e.id))) return NextResponse.json({ error: STARTED }, { status: 409 });
      const [keep, ...extra] = existing;
      // Extra rows (two saves at once) go first, so the update can't clash with one of them
      if (extra.length) {
        const { error: delErr } = await supabase.from('sales_assignments').delete().in('id', extra.map((e) => e.id));
        if (delErr) throw delErr;
      }
      const { data, error } = await supabase.from('sales_assignments').update(row).eq('id', keep.id).select(COLUMNS).single();
      if (error) throw error;
      saved = data;
    } else {
      const { data, error } = await supabase.from('sales_assignments').insert({ ...row, created_by: guard.caller.id }).select(COLUMNS).single();
      if (error) throw error;
      saved = data;
    }
    await recordAdminAction(supabase, {
      actor: guard.caller,
      action: 'sales.assignment.save',
      targetType: 'sales_assignment',
      targetId: saved.id,
      details: { ...row },
      ip: getClientIp(request),
    });
    return NextResponse.json({ assignment: saved });
  } catch (err: unknown) {
    return apiError('api/sales/assignments', err, 500);
  }
}

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'assignments-write', max: 60 });
    if (guard.error) return guard.error;
    const parsed = Copy.safeParse(await request.json().catch(() => null));
    if (!parsed.success || !isPlanDate(parsed.data.from) || !isPlanDate(parsed.data.to) || parsed.data.from === parsed.data.to) {
      return NextResponse.json({ error: 'Choose the day to copy from and the day to fill in.' }, { status: 400 });
    }
    if (parsed.data.to < texasDate()) return NextResponse.json({ error: 'Past days can’t be changed.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const [{ data: from, error: fErr }, { data: to, error: tErr }] = await Promise.all([
      supabase.from('sales_assignments').select(COLUMNS).eq('assignment_date', parsed.data.from),
      supabase.from('sales_assignments').select('associate_id').eq('assignment_date', parsed.data.to),
    ]);
    if (fErr) throw fErr;
    if (tErr) throw tErr;
    const [{ data: reps }, { data: codes }, { data: areas }] = await Promise.all([
      supabase.from('customers').select('id, auth_id').eq('role', 'rep'),
      supabase.from('reps').select('code, login_customer_id').eq('active', true),
      supabase.from('neighbourhoods').select('id, territory_id').eq('active', true),
    ]);
    // Copied rows follow today's rules: still an associate, their own active code, an active area
    const isRep = new Set((await activeStaffOnly(supabase, reps || [])).map((r) => r.id));
    const codeOwner = new Map((codes || []).map((c) => [c.code, c.login_customer_id]));
    const areaTerritory = new Map((areas || []).map((a) => [a.id, a.territory_id]));
    const rows = copyPlan(from || [], parsed.data.to, new Set((to || []).map((r) => r.associate_id)))
      .filter((r) => isRep.has(r.associate_id) && (!r.neighbourhood_id || areaTerritory.get(r.neighbourhood_id) === r.territory_id))
      .map((r) => ({ ...r, rep_code: r.rep_code && codeOwner.get(r.rep_code) === r.associate_id ? r.rep_code : null, created_by: guard.caller.id }));
    if (rows.length) {
      const { error } = await supabase.from('sales_assignments').insert(rows);
      if (error) throw error;
    }
    await recordAdminAction(supabase, {
      actor: guard.caller,
      action: 'sales.assignment.copy',
      targetType: 'sales_assignment',
      targetId: parsed.data.to,
      details: { from: parsed.data.from, to: parsed.data.to, copied: rows.length },
      ip: getClientIp(request),
    });
    return NextResponse.json({ copied: rows.length });
  } catch (err: unknown) {
    return apiError('api/sales/assignments', err, 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'assignments-write', max: 60 });
    if (guard.error) return guard.error;
    const parsed = Remove.safeParse(await request.json().catch(() => null));
    if (!parsed.success || !isPlanDate(parsed.data.assignment_date)) return NextResponse.json({ error: 'Choose the associate and the day.' }, { status: 400 });
    if (parsed.data.assignment_date < texasDate()) return NextResponse.json({ error: 'Past days can’t be changed.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const { data: existing, error: exErr } = await supabase
      .from('sales_assignments')
      .select('id')
      .eq('associate_id', parsed.data.associate_id)
      .eq('assignment_date', parsed.data.assignment_date);
    if (exErr) throw exErr;
    if (await anyVisits(supabase, (existing || []).map((e) => e.id))) return NextResponse.json({ error: STARTED }, { status: 409 });
    const { error } = await supabase.from('sales_assignments').delete().eq('associate_id', parsed.data.associate_id).eq('assignment_date', parsed.data.assignment_date);
    if (error) throw error;
    await recordAdminAction(supabase, {
      actor: guard.caller,
      action: 'sales.assignment.remove',
      targetType: 'sales_assignment',
      targetId: `${parsed.data.associate_id}:${parsed.data.assignment_date}`,
      details: { ...parsed.data },
      ip: getClientIp(request),
    });
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return apiError('api/sales/assignments', err, 500);
  }
}
