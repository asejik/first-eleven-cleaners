'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { PLAN_COLUMNS, PLAN_IMPORT_MAX, formatBlocks, mondayOf, readPlanRows, type RefusedPlanRow } from '@/lib/week-plan';
import { dayLabel, salesCell, salesInput, salesSmall, shiftDay } from './AssignmentsPlanner';

/**
 * Plan a week (client 2027-01-01): who is where, Monday to Sunday, and a box to load the week by
 * pasting rows from a spreadsheet or choosing a CSV file. "Check the plan" saves nothing: it
 * shows what would be added and replaced, and every refused row with the reason.
 */
interface Week {
  week: string;
  today: string;
  plans: { date: string; associate_id: string; associate: string; area: string; blocks: number[] }[];
}
interface Result {
  saved: boolean;
  added: number;
  replaced: number;
  refused: RefusedPlanRow[];
}

export function WeekPlan({ date }: { date: string }) {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  // Follows the day shown above until the manager picks a week here
  const [picked, setPicked] = useState('');
  const week = mondayOf(picked || date);
  const { data } = useQuery<Week>({
    queryKey: ['sales', 'assignments', 'week', week],
    queryFn: async () => {
      const res = await fetch(`/api/sales/assignments/week?week=${week}`);
      if (!res.ok) throw new Error('Could not load the week.');
      return res.json();
    },
  });
  const [text, setText] = useState('');
  // The check belongs to the week it was made for: it's gone when the week changes, from here or from the day above
  const [checked, setResult] = useState<(Result & { week: string }) | null>(null);
  const result = checked && checked.week === week ? checked : null;
  const [busy, setBusy] = useState(false);

  const { rows, hadHeader, problem } = readPlanRows(text);
  const tooMany = rows.length > PLAN_IMPORT_MAX;
  const change = (value: string) => {
    setText(value);
    setResult(null);
  };
  const goTo = (monday: string) => {
    setPicked(monday);
    setResult(null);
  };

  const send = async (save: boolean) => {
    setBusy(true);
    try {
      const res = await fetch('/api/sales/assignments/week', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ week_start: week, save, rows }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not read the plan.');
      setResult({ ...(json as Result), week });
      if (save) {
        addToast({ type: 'success', title: `${json.added + json.replaced} plans saved.` });
        setText('');
        await queryClient.invalidateQueries({ queryKey: ['sales', 'assignments'] });
      }
    } catch (e) {
      addToast({ type: 'error', title: save ? 'Not saved' : 'Not checked', message: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 500_000) {
      addToast({ type: 'error', title: 'File too large', message: `Load at most ${PLAN_IMPORT_MAX} rows at a time.` });
      return;
    }
    change(await file.text());
  };

  const days = Array.from({ length: 7 }, (_, i) => shiftDay(week, i));
  const people = [...new Map((data?.plans ?? []).map((p) => [p.associate_id, p.associate])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const shownDays = days.filter((d, i) => i < 5 || (data?.plans ?? []).some((p) => p.date === d));
  const ready = result ? result.added + result.replaced : 0;
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b', marginTop: '16px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <h2 style={{ color: '#ffffff', fontSize: '18px', margin: 0, flex: '1 1 auto' }}>Week of {dayLabel(week)}</h2>
        <Button variant="ghostLight" size="sm" onClick={() => goTo(shiftDay(week, -7))}>Previous week</Button>
        <Button variant="ghostLight" size="sm" onClick={() => goTo(shiftDay(week, 7))}>Next week</Button>
      </div>
      {people.length === 0 ? (
        <p style={salesSmall}>Nobody is planned this week yet.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table aria-label="The week’s plan" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {['Associate', ...shownDays.map(dayLabel)].map((h) => <th key={h} style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {people.map(([id, name]) => (
                <tr key={id}>
                  <td style={salesCell}>{name}</td>
                  {shownDays.map((d) => {
                    const plans = (data?.plans ?? []).filter((p) => p.associate_id === id && p.date === d);
                    return (
                      <td key={d} style={salesCell}>
                        {plans.length === 0 ? <span style={{ color: '#64748b' }}>Not planned</span> : plans.map((p, i) => (
                          <div key={i}>
                            {p.area}
                            <p style={salesSmall}>{p.blocks.length ? `Block${p.blocks.length === 1 ? '' : 's'} ${formatBlocks(p.blocks)}` : 'All blocks'}</p>
                          </div>
                        ))}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 style={{ color: '#ffffff', fontSize: '15px', margin: '20px 0 4px' }}>Load this week’s plan</h3>
      <p style={{ ...salesSmall, marginBottom: '8px' }}>
        Paste rows from a spreadsheet, or choose a CSV file: one row per associate per day. Columns: {PLAN_COLUMNS.join(', ')}. With a header row the columns can be in any order. Day is a weekday of this
        week (Mon) or a date. Associate is their name or rep code. Blocks like “1-3, 7”, or blank for the whole area. Blank targets are 40 doors, 5 prospects, 1 booking. A row replaces that
        associate’s plan for that day.
      </p>
      <label style={{ ...salesSmall, display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
        CSV file
        <input type="file" accept=".csv,.txt,text/csv,text/plain" disabled={busy} style={{ color: '#e2e8f0', fontSize: '13px' }} onChange={(e) => { void readFile(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      <textarea
        aria-label="Week plan rows"
        style={{ ...salesInput, width: '100%', boxSizing: 'border-box', minHeight: '120px', fontFamily: 'monospace', whiteSpace: 'pre' }}
        placeholder={'day\tassociate\tarea\tblocks\tdoors\tprospects\tbookings\tnote\nMon\tAda Obi\tAddison\t1-3\t40\t5\t1\t'}
        value={text}
        disabled={busy}
        onChange={(e) => change(e.target.value)}
      />
      {problem && <p role="alert" style={{ ...salesSmall, color: '#fde68a', marginTop: '6px' }}>{problem}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginTop: '8px' }}>
        <Button size="sm" variant="secondary" onClick={() => void send(false)} disabled={busy || rows.length === 0 || tooMany || Boolean(problem)}>Check the plan</Button>
        {result && !result.saved && ready > 0 && (
          <Button size="sm" onClick={() => void send(true)} disabled={busy}>Save {ready} plan{ready === 1 ? '' : 's'}</Button>
        )}
        <p style={salesSmall}>
          {rows.length === 0 ? 'Nothing pasted yet.' : `${rows.length} row${rows.length === 1 ? '' : 's'}${hadHeader ? ', with a header row' : ', no header row: taken in the order above'}.`}
          {tooMany && ` Load at most ${PLAN_IMPORT_MAX} rows at a time.`}
        </p>
      </div>
      {result && (
        <div role="status" style={{ marginTop: '12px' }}>
          <p style={{ color: '#e2e8f0', fontSize: '14px', margin: '0 0 8px' }}>
            {result.saved ? 'Saved' : 'Ready to save'}: {result.added} new, {result.replaced} replaced. {result.refused.length} refused{result.refused.length ? ' (not saved):' : '.'}
          </p>
          {result.refused.length > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>{['Line', 'Row', 'Why'].map((h) => <th key={h} style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {result.refused.map((r) => (
                  <tr key={r.line}>
                    <td style={salesCell}>{r.line}</td>
                    <td style={salesCell}>{r.what}</td>
                    <td style={{ ...salesCell, color: '#fde68a' }}>{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Card>
  );
}
