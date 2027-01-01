'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { formatBlocks, parseBlocks } from '@/lib/week-plan';
import { WeekPlan } from './WeekPlan';

/**
 * Tomorrow's plan (docs/phase-2/screens.md "Assignments", AT-14): one row per associate with the
 * territory, the area and the day's targets. "Copy from today" fills in anyone not yet planned.
 */
interface Associate {
  id: string;
  name: string;
  codes: { code: string; territory_id: string }[];
}
interface Assignment {
  id: string;
  associate_id: string;
  rep_code: string | null;
  territory_id: string;
  neighbourhood_id: string | null;
  target_doors: number;
  target_prospects: number;
  target_bookings: number;
  notes: string | null;
  blocks?: number[] | null;
}
interface Plan {
  date: string;
  today: string;
  associates: Associate[];
  assignments: Assignment[];
  neighbourhoods: { id: string; territory_id: string; name: string }[];
  territories: { id: string; name: string }[];
  lastKnocked: { neighbourhoods: Record<string, string>; territories: Record<string, string> };
}
/** `blocksText` is what's typed in the Blocks box ("1-3, 7") until it's saved */
type Draft = Omit<Assignment, 'id' | 'associate_id'> & { blocksText?: string };

export const salesCell = { padding: '8px', borderTop: '1px solid #1e293b', fontSize: '13px', color: '#e2e8f0', textAlign: 'left', verticalAlign: 'top' } as const;
export const salesInput = { background: '#0b1220', color: '#e2e8f0', border: '1px solid #334155', borderRadius: '6px', padding: '6px 8px', fontSize: '13px' } as const;
export const salesSmall = { fontSize: '12px', color: '#94a3b8', margin: 0 } as const;
export const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
export const shiftDay = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

// Associate, Code, Territory, Area, Doors, Prospects, Bookings, Note, buttons. Blank = shares what's left.
const COLUMN_WIDTHS = ['13%', '116px', '', '', '72px', '80px', '78px', '', '164px'];
const fill = { width: '100%', boxSizing: 'border-box' } as const;

const blank = (a: Associate): Draft => ({
  rep_code: a.codes[0]?.code ?? null,
  territory_id: a.codes[0]?.territory_id ?? '',
  neighbourhood_id: null,
  target_doors: 40,
  target_prospects: 5,
  target_bookings: 1,
  notes: '',
});

async function send(method: string, body: unknown) {
  const res = await fetch('/api/sales/assignments', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Could not save.');
  return json;
}

export function AssignmentsPlanner() {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const [date, setDate] = useState('');
  const { data, isLoading } = useQuery<Plan>({
    queryKey: ['sales', 'assignments', date],
    queryFn: async () => {
      const res = await fetch(`/api/sales/assignments${date ? `?date=${date}` : ''}`);
      if (!res.ok) throw new Error('Could not load the plan.');
      return res.json();
    },
  });
  // Unsaved changes per associate, on top of what's saved (or a blank row); cleared on save or a new day.
  const [edits, setEdits] = useState<Record<string, Partial<Draft>>>({});
  const [busy, setBusy] = useState('');

  if (isLoading || !data) return <p style={salesSmall}>Loading the plan…</p>;
  const planned = new Set(data.assignments.map((r) => r.associate_id));
  const drafts: Record<string, Draft> = {};
  for (const a of data.associates) {
    const saved = data.assignments.find((r) => r.associate_id === a.id);
    drafts[a.id] = { ...(saved ? { ...saved, notes: saved.notes ?? '' } : blank(a)), ...edits[a.id] };
  }
  // Clear the row's unsaved changes only once the saved plan is back, so it never flashes old values
  const refresh = async (associateId?: string) => {
    await queryClient.invalidateQueries({ queryKey: ['sales', 'assignments'] });
    if (associateId) setEdits((e) => Object.fromEntries(Object.entries(e).filter(([id]) => id !== associateId)));
    else setEdits({});
  };
  const goTo = (day: string) => {
    setEdits({});
    setDate(day);
  };
  const edit = (id: string, change: Partial<Draft>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...change } }));
  const past = data.date < data.today;

  const save = async (associateId: string) => {
    const { blocksText, ...d } = drafts[associateId];
    const blocks = d.neighbourhood_id ? parseBlocks(blocksText ?? formatBlocks(d.blocks)) : [];
    if (!blocks) {
      addToast({ type: 'error', title: 'Not saved', message: 'Blocks must be numbers from 1 to 9999, like "1-3, 7", or blank for the whole area.' });
      return;
    }
    setBusy(associateId);
    try {
      await send('PUT', { ...d, blocks, associate_id: associateId, assignment_date: data.date, notes: d.notes || null });
      addToast({ type: 'success', title: 'Plan saved.' });
      await refresh(associateId);
    } catch (e) {
      addToast({ type: 'error', title: 'Not saved', message: (e as Error).message });
    } finally {
      setBusy('');
    }
  };
  const clear = async (associateId: string) => {
    setBusy(associateId);
    try {
      await send('DELETE', { associate_id: associateId, assignment_date: data.date });
      addToast({ type: 'success', title: 'Removed from this day.' });
      await refresh(associateId);
    } catch (e) {
      addToast({ type: 'error', title: 'Not saved', message: (e as Error).message });
    } finally {
      setBusy('');
    }
  };
  const copy = async () => {
    setBusy('copy');
    try {
      const { copied } = await send('POST', { action: 'copy', from: data.today, to: data.date });
      addToast({ type: 'success', title: copied ? `Copied ${copied} from today.` : 'Everyone planned today is already planned here.' });
      await refresh();
    } catch (e) {
      addToast({ type: 'error', title: 'Not saved', message: (e as Error).message });
    } finally {
      setBusy('');
    }
  };
  const knocked = (d: Draft) => {
    const last = d.neighbourhood_id ? data.lastKnocked.neighbourhoods[d.neighbourhood_id] : data.lastKnocked.territories[d.territory_id];
    return last ? `Last knocked ${dayLabel(last)}` : 'Not knocked yet';
  };

  return (
    <>
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <h2 style={{ color: '#ffffff', fontSize: '18px', margin: 0, flex: '1 1 auto' }}>Plan for {dayLabel(data.date)}</h2>
        <Button variant="ghostLight" size="sm" onClick={() => goTo(shiftDay(data.date, -1))}>Previous day</Button>
        <Button variant="ghostLight" size="sm" onClick={() => goTo(shiftDay(data.date, 1))}>Next day</Button>
        {data.date !== data.today && !past && (
          <Button variant="secondary" size="sm" onClick={copy} disabled={busy === 'copy'}>Copy from today</Button>
        )}
      </div>
      {past && <p style={{ ...salesSmall, marginBottom: '8px' }}>Past days are shown as they were planned and can’t be changed.</p>}
      {data.associates.length === 0 ? (
        <p style={salesSmall}>No associates yet. Add staff with the Field Rep role and link their code in Mission Control.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          {/* Fixed column widths: the whole row, Note and Save included, fits a 1,280px laptop without scrolling sideways */}
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '860px', tableLayout: 'fixed' }}>
            <colgroup>
              {COLUMN_WIDTHS.map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}
            </colgroup>
            <thead>
              <tr>
                {['Associate', 'Code', 'Territory', 'Area', 'Doors', 'Prospects', 'Bookings', 'Note', ''].map((h) => (
                  <th key={h} style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.associates.map((a) => {
                const d = drafts[a.id];
                if (!d) return null;
                const areas = data.neighbourhoods.filter((n) => n.territory_id === d.territory_id);
                return (
                  <tr key={a.id}>
                    <td style={{ ...salesCell, overflowWrap: 'anywhere' }}>
                      {a.name}
                      <p style={salesSmall}>{planned.has(a.id) ? 'Planned' : 'Not planned'}</p>
                    </td>
                    <td style={salesCell}>
                      <select aria-label={`Code for ${a.name}`} style={{ ...salesInput, ...fill }} value={d.rep_code ?? ''} disabled={past} onChange={(e) => edit(a.id, { rep_code: e.target.value || null })}>
                        <option value="">No code</option>
                        {a.codes.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
                      </select>
                    </td>
                    <td style={salesCell}>
                      <select aria-label={`Territory for ${a.name}`} title={data.territories.find((t) => t.id === d.territory_id)?.name} style={{ ...salesInput, ...fill }} value={d.territory_id} disabled={past} onChange={(e) => edit(a.id, { territory_id: e.target.value, neighbourhood_id: null, blocksText: '' })}>
                        <option value="">Choose</option>
                        {data.territories.map((t) => <option key={t.id} value={t.id}>{t.id} {t.name}</option>)}
                      </select>
                    </td>
                    <td style={salesCell}>
                      <select aria-label={`Area for ${a.name}`} style={{ ...salesInput, ...fill }} value={d.neighbourhood_id ?? ''} disabled={past || !d.territory_id} onChange={(e) => edit(a.id, { neighbourhood_id: e.target.value || null, blocksText: '' })}>
                        <option value="">Whole territory</option>
                        {areas.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                      </select>
                      {d.neighbourhood_id && (
                        <input
                          aria-label={`Blocks for ${a.name}`}
                          style={{ ...salesInput, ...fill, marginTop: '4px' }}
                          placeholder="Blocks, e.g. 1-3 (blank: all)"
                          maxLength={120}
                          value={d.blocksText ?? formatBlocks(d.blocks)}
                          disabled={past}
                          onChange={(e) => edit(a.id, { blocksText: e.target.value })}
                        />
                      )}
                      {d.territory_id && <p style={salesSmall}>{knocked(d)}</p>}
                    </td>
                    {(['target_doors', 'target_prospects', 'target_bookings'] as const).map((k) => (
                      <td key={k} style={salesCell}>
                        <input
                          aria-label={`${k.replace('target_', '')} target for ${a.name}`}
                          type="number"
                          min={0}
                          max={500}
                          style={{ ...salesInput, ...fill }}
                          value={d[k]}
                          disabled={past}
                          onChange={(e) => edit(a.id, { [k]: Math.max(0, Math.min(500, Number(e.target.value) || 0)) })}
                        />
                      </td>
                    ))}
                    <td style={salesCell}>
                      <input aria-label={`Note for ${a.name}`} style={{ ...salesInput, ...fill }} maxLength={500} title={d.notes ?? ''} value={d.notes ?? ''} disabled={past} onChange={(e) => edit(a.id, { notes: e.target.value })} />
                    </td>
                    <td style={{ ...salesCell, whiteSpace: 'nowrap', paddingRight: 0 }}>
                      {!past && (
                        <>
                          <Button size="sm" onClick={() => save(a.id)} disabled={busy === a.id || !d.territory_id}>Save</Button>{' '}
                          {planned.has(a.id) && <Button size="sm" variant="ghostLight" onClick={() => clear(a.id)} disabled={busy === a.id}>Remove</Button>}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
    <WeekPlan date={data.date} />
    </>
  );
}
