import type { createAdminClient } from '@/lib/supabase/admin';
import { allRows } from '@/lib/supabase/all-rows';
import { csvLine } from '@/lib/csv';
import { isPlanDate } from '@/lib/sales-assignments';
import { outcomeLabel } from '@/lib/sales-visits';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';

/**
 * The Visits export (client 2027-01-01): every door knocked between two Dallas days, for one
 * associate or all, in one area or all, as a spreadsheet. A visit's area is the area its ZIP
 * belongs to (several when areas share a ZIP), which is also what the area filter matches on.
 */
type Admin = ReturnType<typeof createAdminClient>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const VISIT_EXPORT_MAX_DAYS = 92;

export interface VisitExportFilters {
  from: string;
  to: string;
  associate: string;
  area: string;
}

/** The days and filters asked for, made safe: today when no day is given, never more than about three months. */
export function visitExportFilters(params: URLSearchParams, today: string = texasDate()): VisitExportFilters {
  const day = (v: string | null) => (isPlanDate(v) ? v : today);
  let from = day(params.get('from'));
  let to = day(params.get('to'));
  if (to < from) [from, to] = [to, from];
  if (to > addDaysToDate(from, VISIT_EXPORT_MAX_DAYS - 1)) to = addDaysToDate(from, VISIT_EXPORT_MAX_DAYS - 1);
  const id = (v: string | null) => (v && UUID.test(v) ? v : '');
  return { from, to, associate: id(params.get('associate')), area: id(params.get('area')) };
}

export interface ExportVisit {
  associate_id: string;
  street: string | null;
  unit: string | null;
  zip: string | null;
  territory_id: string | null;
  outcome: string;
  notes: string | null;
  is_test: boolean;
  recorded_at: string;
}
export interface ExportArea {
  territory_id: string;
  name: string;
  zips: string[];
}

export const VISIT_EXPORT_HEADER = ['Date', 'Time', 'Associate', 'Street', 'Unit', 'ZIP', 'Territory', 'Area', 'Outcome', 'Notes', 'Field test'];
// A plain space before AM/PM (newer Node writes a narrow no-break one, which Excel reads as text)
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }).replace(/\s/g, ' ');

/** The areas a visit's ZIP belongs to, in its own territory when it has one. */
export function areasOfVisit(v: Pick<ExportVisit, 'zip' | 'territory_id'>, areas: readonly ExportArea[]): string {
  if (!v.zip) return '';
  return areas
    .filter((a) => a.zips.includes(v.zip!) && (!v.territory_id || a.territory_id === v.territory_id))
    .map((a) => a.name)
    .sort()
    .join(' / ');
}

/** The spreadsheet itself. Starts with a byte-order mark, so Excel reads accented names correctly. */
export function visitsCsvText(visits: readonly ExportVisit[], names: ReadonlyMap<string, string>, areas: readonly ExportArea[]): string {
  const lines = visits.map((v) =>
    csvLine([
      texasDate(v.recorded_at),
      time(v.recorded_at),
      names.get(v.associate_id) ?? 'Staff member',
      v.street ?? '',
      v.unit ?? '',
      v.zip ?? '',
      v.territory_id ?? '',
      areasOfVisit(v, areas),
      outcomeLabel(v.outcome),
      v.notes ?? '',
      v.is_test ? 'Yes' : 'No',
    ])
  );
  return `\uFEFF${[csvLine(VISIT_EXPORT_HEADER), ...lines].join('\r\n')}\r\n`;
}

export async function visitsCsv(supabase: Admin, filters: VisitExportFilters): Promise<{ csv: string; count: number }> {
  const { data: areaRows, error: areaErr } = await supabase.from('neighbourhoods').select('id, territory_id, name, zips').eq('active', true);
  if (areaErr) throw areaErr;
  const areas = areaRows || [];
  const area = filters.area ? areas.find((a) => a.id === filters.area) : null;
  // An area that no longer exists, or has no ZIPs, matches nothing
  if (filters.area && (!area || area.zips.length === 0)) return { csv: visitsCsvText([], new Map(), areas), count: 0 };

  const visits = await allRows<ExportVisit>((a, b) => {
    let q = supabase
      .from('sales_visits')
      .select('id, associate_id, street, unit, zip, territory_id, outcome, notes, is_test, recorded_at')
      .gte('recorded_at', texasDayStartUtc(filters.from))
      .lt('recorded_at', texasDayStartUtc(addDaysToDate(filters.to, 1)));
    if (filters.associate) q = q.eq('associate_id', filters.associate);
    // The same rule as the Area column: the ZIP is the area's, and the territory is the area's or not known
    if (area) q = q.in('zip', area.zips).or(`territory_id.eq.${area.territory_id},territory_id.is.null`);
    return q.order('recorded_at').order('id').range(a, b);
  });

  const ids = [...new Set(visits.map((v) => v.associate_id))];
  const names = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from('customers').select('id, full_name').in('id', ids.slice(i, i + 200));
    if (error) throw error;
    for (const c of data || []) names.set(c.id, c.full_name || 'Staff member');
  }
  return { csv: visitsCsvText(visits, names, areas), count: visits.length };
}
