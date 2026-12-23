'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { VISIT_OUTCOMES, outcomeLabel, type VisitOutcome } from '@/lib/sales-visits';
import { dayLabel, salesCell, salesSmall, shiftDay } from './AssignmentsPlanner';

/** Visits for a day across the team (AT-2): doors against target and each outcome, then the latest visits. */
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
  const { data, isLoading } = useQuery<{ date: string; associates: Summary[]; latest: Visit[] }>({
    queryKey: ['sales', 'visits', date],
    queryFn: async () => {
      const res = await fetch(`/api/sales/visits${date ? `?date=${date}` : ''}`);
      if (!res.ok) throw new Error('Could not load the visits.');
      return res.json();
    },
    refetchInterval: 60_000,
  });
  if (isLoading || !data) return <p style={salesSmall}>Loading the visits…</p>;
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <h2 style={{ color: '#ffffff', fontSize: '18px', margin: 0, flex: '1 1 auto' }}>Visits, {dayLabel(data.date)}</h2>
        <Button variant="ghostLight" size="sm" onClick={() => setDate(shiftDay(data.date, -1))}>Previous day</Button>
        <Button variant="ghostLight" size="sm" onClick={() => setDate(shiftDay(data.date, 1))}>Next day</Button>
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
