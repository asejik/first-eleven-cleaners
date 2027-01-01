'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { VISIT_OUTCOMES, outcomeLabel, type VisitOutcome } from '@/lib/sales-visits';
import { useUIStore } from '@/stores/ui-store';
import { dayLabel, salesCell, salesInput, salesSmall, shiftDay } from './AssignmentsPlanner';

/**
 * Visits for a day across the team (AT-2): doors against target and each outcome, then the latest
 * visits. Export CSV downloads every visit between two days, for one associate or area or all.
 */
interface Summary {
  associate_id: string;
  name: string;
  doors: number;
  byOutcome: Record<VisitOutcome, number>;
  target_doors: number;
  last_visit_at: string | null;
}
interface Visit {
  id: string;
  associate_name: string;
  street: string | null;
  unit: string | null;
  zip: string | null;
  outcome: string;
  notes: string | null;
  is_test: boolean;
  recorded_at: string;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });

export function VisitsTodayPanel() {
  const [date, setDate] = useState('');
  const addToast = useUIStore((s) => s.addToast);
  // The export's own days and filters; blank days mean the day on screen
  const [range, setRange] = useState({ from: '', to: '', associate: '', area: '' });
  const [exporting, setExporting] = useState(false);
  const { data, isLoading } = useQuery<{ date: string; associates: Summary[]; latest: Visit[]; team?: { id: string; name: string }[]; areas?: { id: string; name: string }[] }>({
    queryKey: ['sales', 'visits', date],
    queryFn: async () => {
      const res = await fetch(`/api/sales/visits${date ? `?date=${date}` : ''}`);
      if (!res.ok) throw new Error('Could not load the visits.');
      return res.json();
    },
    refetchInterval: 60_000,
  });
  if (isLoading || !data) return <p style={salesSmall}>Loading the visits…</p>;
  const from = range.from || data.date;
  const to = range.to || from;
  const exportCsv = async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams({ format: 'csv', from, to });
      if (range.associate) params.set('associate', range.associate);
      if (range.area) params.set('area', range.area);
      const res = await fetch(`/api/sales/visits?${params}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not export the visits.');
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] ?? 'visits.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      addToast({ type: 'error', title: 'Not exported', message: (e as Error).message });
    } finally {
      setExporting(false);
    }
  };
  const label = { display: 'grid', gap: '2px', fontSize: '12px', color: '#94a3b8' } as const;
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <h2 style={{ color: '#ffffff', fontSize: '18px', margin: 0, flex: '1 1 auto' }}>Visits, {dayLabel(data.date)}</h2>
        <Button variant="ghostLight" size="sm" onClick={() => setDate(shiftDay(data.date, -1))}>Previous day</Button>
        <Button variant="ghostLight" size="sm" onClick={() => setDate(shiftDay(data.date, 1))}>Next day</Button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '8px', marginBottom: '16px' }}>
        <label style={label}>
          Export from
          <input type="date" style={salesInput} value={from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
        </label>
        <label style={label}>
          To
          <input type="date" style={salesInput} value={to} min={from} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
        </label>
        <label style={label}>
          Associate
          <select style={salesInput} value={range.associate} onChange={(e) => setRange((r) => ({ ...r, associate: e.target.value }))}>
            <option value="">Everyone</option>
            {(data.team ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label style={label}>
          Area
          <select style={salesInput} value={range.area} onChange={(e) => setRange((r) => ({ ...r, area: e.target.value }))}>
            <option value="">All areas</option>
            {(data.areas ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => void exportCsv()} disabled={exporting} style={{ ...salesInput, minHeight: '32px', cursor: 'pointer' }}>
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>
      {data.associates.length === 0 ? (
        <p style={salesSmall}>No visits recorded and nobody planned for this day.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '820px' }}>
            <thead>
              <tr>
                {['Associate', 'Doors', ...VISIT_OUTCOMES.map((o) => o.label), 'Last visit'].map((h) => (
                  <th key={h} style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.associates.map((a) => (
                <tr key={a.associate_id}>
                  <td style={salesCell}>{a.name}</td>
                  <td style={salesCell}>{a.doors}{a.target_doors ? ` / ${a.target_doors}` : ''}</td>
                  {VISIT_OUTCOMES.map((o) => <td key={o.key} style={salesCell}>{a.byOutcome[o.key] || ''}</td>)}
                  <td style={salesCell}>{a.last_visit_at ? time(a.last_visit_at) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.latest.length > 0 && (
        <>
          <h3 style={{ color: '#ffffff', fontSize: '15px', margin: '20px 0 8px' }}>Latest visits</h3>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {data.latest.map((v) => (
                <tr key={v.id}>
                  <td style={salesCell}>{time(v.recorded_at)}</td>
                  <td style={salesCell}>{v.associate_name}</td>
                  <td style={salesCell}>{[v.street, v.unit, v.zip].filter(Boolean).join(', ')}</td>
                  <td style={salesCell}>{outcomeLabel(v.outcome)}{v.is_test ? ' (test)' : ''}</td>
                  <td style={salesCell}>{v.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}
