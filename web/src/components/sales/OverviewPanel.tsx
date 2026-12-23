'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { LoadError } from './AssociatesPanel';
import { dayLabel, salesCell, salesSmall } from './AssignmentsPlanner';

/** The manager's first screen (docs/phase-2/screens.md "Overview"). */
type Period = 'today' | 'week' | 'month';
interface Data {
  period: Period;
  from: string;
  to: string;
  tomorrow: string;
  mission: { count: number; target: number };
  totals: { doors: number; prospects: number; bookings: number; paid: number; overdue: number };
  associates: { person: string; name: string; doors: number; prospects: number; bookings: number; paid: number }[];
  stages: { key: string; label: string; count: number }[];
  needs: { duplicates: number; overdue: number; stock: { name: string; item: string; on_hand: number; flag: 'off' | 'low' }[]; unplanned: string[] };
}
export type OverviewTarget = 'plan' | 'duplicates' | 'pipeline' | 'follow-ups' | 'materials' | 'associates';

const PERIODS: { key: Period; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
];
export const salesPanel = { background: '#0d1527', borderColor: '#1e293b' } as const;
const h2 = { color: '#ffffff', fontSize: '18px', margin: 0 } as const;

export function Tile({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div style={{ background: '#0b1220', border: '1px solid #1e293b', borderRadius: '10px', padding: '12px 16px' }}>
      <div style={{ color: '#ffffff', fontSize: '26px', fontWeight: 800 }}>{value.toLocaleString('en-US')}</div>
      <div style={{ color: '#e2e8f0', fontSize: '13px' }}>{label}</div>
      {note && <div style={salesSmall}>{note}</div>}
    </div>
  );
}
export const tileGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '12px' } as const;

export function OverviewPanel({ onOpen }: { onOpen: (tab: OverviewTarget) => void }) {
  const [period, setPeriod] = useState<Period>('week');
  const { data, error, refetch } = useQuery<Data>({
    queryKey: ['sales', 'overview', period],
    queryFn: async () => {
      const res = await fetch(`/api/sales/overview?period=${period}`);
      if (!res.ok) throw new Error('Could not load the overview.');
      return res.json();
    },
    refetchInterval: 120_000,
    placeholderData: (previous) => previous,
  });
  const periodButtons = PERIODS.map((p) => (
    <Button key={p.key} size="sm" variant={period === p.key ? 'primary' : 'ghostLight'} aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}>{p.label}</Button>
  ));
  // The period buttons stay, so one that fails to load isn't a dead end
  if (error && !data) {
    return (
      <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>{periodButtons}</div>
        <LoadError message={(error as Error).message} onRetry={() => void refetch()} />
      </>
    );
  }
  if (!data) return <p style={salesSmall}>Loading the overview…</p>;
  const { mission, totals, needs } = data;
  const percent = Math.min(100, (mission.count / mission.target) * 100);
  const todo: { key: string; text: string; tab: OverviewTarget; action: string }[] = [
    ...(needs.duplicates ? [{ key: 'dup', text: `${needs.duplicates} possible duplicate${needs.duplicates === 1 ? '' : 's'} to review`, tab: 'duplicates' as const, action: 'Review duplicates' }] : []),
    ...(needs.overdue ? [{ key: 'due', text: `${needs.overdue} overdue follow-up${needs.overdue === 1 ? '' : 's'}`, tab: 'follow-ups' as const, action: 'Open Follow-ups' }] : []),
    ...needs.stock.map((s) => ({
      key: `${s.name}|${s.item}`,
      text: s.flag === 'off' ? `${s.name}: the ${s.item} count is off (${s.on_hand})` : `${s.name} is low on ${s.item}: ${s.on_hand} left`,
      tab: 'materials' as const,
      action: 'Open Materials',
    })),
    ...(needs.unplanned.length ? [{ key: 'plan', text: `No plan for ${dayLabel(data.tomorrow)}: ${needs.unplanned.join(', ')}`, tab: 'plan' as const, action: 'Open Assignments' }] : []),
  ];
  return (
    <>
      <Card variant="bordered" padding="lg" style={salesPanel}>
        <h2 style={h2}>Mission 1,000</h2>
        <p style={{ color: '#e2e8f0', fontSize: '15px', margin: '8px 0' }}>
          <strong style={{ color: '#C9A14A', fontSize: '26px' }}>{mission.count.toLocaleString('en-US')}</strong> of {mission.target.toLocaleString('en-US')} customers
        </p>
        <div role="progressbar" aria-label="Mission 1,000" aria-valuemin={0} aria-valuemax={mission.target} aria-valuenow={Math.min(mission.count, mission.target)} style={{ height: '10px', borderRadius: '5px', background: '#1e293b', overflow: 'hidden' }}>
          <div style={{ width: `${percent}%`, height: '100%', background: '#C9A14A' }} />
        </div>
        <p style={{ ...salesSmall, marginTop: '8px' }}>Every customer with an order delivered and paid, from any source, counted once. Full refunds and lost chargebacks don’t count.</p>
      </Card>

      <Card variant="bordered" padding="lg" style={salesPanel}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
          <h2 style={{ ...h2, flex: '1 1 auto' }}>
            Field sales, {data.from === data.to ? dayLabel(data.from) : `${dayLabel(data.from)} to ${dayLabel(data.to)}`}
          </h2>
          {periodButtons}
        </div>
        <div style={tileGrid}>
          <Tile label="Doors" value={totals.doors} />
          <Tile label="Prospects" value={totals.prospects} />
          <Tile label="Bookings" value={totals.bookings} />
          <Tile label="Paid customers" value={totals.paid} note="First orders, once the card is charged" />
          <Tile label="Overdue follow-ups" value={totals.overdue} note="Right now" />
        </div>
      </Card>

      <Card variant="bordered" padding="lg" style={salesPanel}>
        <h2 style={{ ...h2, marginBottom: '8px' }}>Needs you</h2>
        {todo.length === 0 ? (
          <p style={salesSmall}>Nothing needs you right now.</p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {todo.map((t) => (
              <li key={t.key} style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid #1e293b', padding: '6px 0', color: '#e2e8f0', fontSize: '14px' }}>
                <span>{t.text}</span>
                <Button size="sm" variant="ghostLight" onClick={() => onOpen(t.tab)}>{t.action}</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card variant="bordered" padding="lg" style={salesPanel}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
          <h2 style={{ ...h2, flex: '1 1 auto' }}>Pipeline</h2>
          <Button size="sm" variant="ghostLight" onClick={() => onOpen('pipeline')}>Open Pipeline</Button>
        </div>
        <p style={{ color: '#e2e8f0', fontSize: '14px', margin: 0 }}>{data.stages.map((s) => `${s.label}: ${s.count.toLocaleString('en-US')}`).join(' · ')}</p>
      </Card>

      <Card variant="bordered" padding="lg" style={salesPanel}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
          <h2 style={{ ...h2, flex: '1 1 auto' }}>Associates this week</h2>
          <Button size="sm" variant="ghostLight" onClick={() => onOpen('associates')}>Open Associates</Button>
        </div>
        {data.associates.length === 0 ? (
          <p style={salesSmall}>No associates have the sales tools yet.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '420px' }}>
              <thead>
                <tr>{['Associate', 'Doors', 'Prospects', 'Bookings', 'Paid orders'].map((h) => <th key={h} scope="col" style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {data.associates.map((a) => (
                  <tr key={a.person}>
                    <td style={salesCell}>{a.name}</td>
                    <td style={salesCell}>{a.doors}</td>
                    <td style={salesCell}>{a.prospects}</td>
                    <td style={salesCell}>{a.bookings}</td>
                    <td style={salesCell}>{a.paid}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
