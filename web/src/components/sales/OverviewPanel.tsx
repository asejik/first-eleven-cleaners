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
  territories?: { id: string; name: string; count: number; target: number }[];
  needs: { duplicates: number; overdue: number; stock: { name: string; item: string; on_hand: number; flag: 'off' | 'low' }[]; unplanned: string[] };
}
export type OverviewTarget = 'plan' | 'duplicates' | 'pipeline' | 'follow-ups' | 'materials' | 'associates';

const PERIODS: { key: Period; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
];
export const salesPanel = { background: '#0d1527', borderColor: '#1e293b' } as const;
const h2 = { color: '#ffffff', fontSize: '16px', fontWeight: 700, margin: 0 } as const;
const GOLD = '#C9A14A';

/** A figure with its name above it, as in the client's design (2027-01-03). `accent` draws the number in gold. */
export function Tile({ label, value, note, accent = false }: { label: string; value: number; note?: string; accent?: boolean }) {
  return (
    <div style={{ background: '#131c2e', border: '1px solid #24304a', borderRadius: '12px', padding: '12px 16px' }}>
      <div style={{ color: '#a3b1c6', fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>{label}</div>
      <div style={{ color: accent ? GOLD : '#ffffff', fontSize: '26px', fontWeight: 800, lineHeight: 1.25 }}>{value.toLocaleString('en-US')}</div>
      {note && <div style={salesSmall}>{note}</div>}
    </div>
  );
}
export const tileGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' } as const;

/** One territory's bar: its name, how far along, and the count at the right. */
function TerritoryBar({ id, name, count, target }: { id: string; name: string; count: number; target: number }) {
  return (
    <li style={{ margin: '0 0 12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', color: '#e2e8f0', fontSize: '13px', marginBottom: '4px' }}>
        <span>{id} — {name}</span>
        <span style={{ color: GOLD, fontWeight: 600 }}>{count}/{target}</span>
      </div>
      <div role="progressbar" aria-label={`${id} ${name}`} aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(count, target)} style={{ height: '8px', borderRadius: '4px', background: '#24304a', overflow: 'hidden' }}>
        <div style={{ width: `${Math.min(100, (count / target) * 100)}%`, height: '100%', background: GOLD }} />
      </div>
    </li>
  );
}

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
  const periodNote = PERIODS.find((p) => p.key === data.period)?.label ?? '';
  // The leaderboard: paid first, then booked, prospects and doors
  const ranked = [...data.associates].sort((a, b) => b.paid - a.paid || b.bookings - a.bookings || b.prospects - a.prospects || b.doors - a.doors || a.name.localeCompare(b.name));
  const territories = data.territories ?? [];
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
  const num = { ...salesCell, textAlign: 'right' } as const;
  return (
    <>
      <div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
          <h2 style={{ ...h2, flex: '1 1 auto' }}>
            Field sales, {data.from === data.to ? dayLabel(data.from) : `${dayLabel(data.from)} to ${dayLabel(data.to)}`}
          </h2>
          {periodButtons}
        </div>
        <div style={tileGrid}>
          <Tile label="Doors approached" value={totals.doors} note={periodNote} />
          <Tile label="Prospects added" value={totals.prospects} note={periodNote} />
          <Tile label="First pickups booked" value={totals.bookings} note={periodNote} />
          <Tile label="New paying customers" value={totals.paid} note="First orders, once the card is charged" />
          <Tile label="Overdue follow-ups" value={totals.overdue} note="Right now" />
          <Tile label="Active field associates" value={data.associates.length} note="With the sales tools, or active this week" />
        </div>
      </div>

      <Card variant="bordered" padding="lg" style={salesPanel}>
        <h2 style={h2}>Mission 1,000</h2>
        <p style={{ color: '#e2e8f0', fontSize: '15px', margin: '8px 0' }}>
          <strong style={{ color: GOLD, fontSize: '26px' }}>{mission.count.toLocaleString('en-US')}</strong> of {mission.target.toLocaleString('en-US')} customers
        </p>
        <div role="progressbar" aria-label="Mission 1,000" aria-valuemin={0} aria-valuemax={mission.target} aria-valuenow={Math.min(mission.count, mission.target)} style={{ height: '8px', borderRadius: '4px', background: '#24304a', overflow: 'hidden' }}>
          <div style={{ width: `${percent}%`, height: '100%', background: GOLD }} />
        </div>
        <p style={{ ...salesSmall, marginTop: '8px' }}>Every customer with an order delivered and paid, from any source, counted once. Full refunds and lost chargebacks don’t count.</p>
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
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
          <h2 style={{ ...h2, flex: '1 1 auto' }}>Live Customer Acquisition Pipeline</h2>
          <Button size="sm" variant="ghostLight" onClick={() => onOpen('pipeline')}>Open Pipeline</Button>
        </div>
        <div style={tileGrid}>
          {data.stages.map((s) => <Tile key={s.key} label={s.label} value={s.count} accent />)}
        </div>
        <p style={{ ...salesSmall, marginTop: '8px' }}>Prospects at each stage right now.</p>
      </Card>

      <Card variant="bordered" padding="lg" style={salesPanel}>
        <h2 style={{ ...h2, marginBottom: '12px' }}>Territory Acquisition Performance</h2>
        {territories.length === 0 ? (
          <p style={salesSmall}>No territory has a field code or a first order yet.</p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {territories.map((t) => <TerritoryBar key={t.id} {...t} />)}
          </ul>
        )}
        <p style={salesSmall}>Starting XI: the first 11 paid first orders on a field code in each territory.</p>
      </Card>

      <Card variant="bordered" padding="lg" style={salesPanel}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
          <h2 style={{ ...h2, flex: '1 1 auto' }}>Field Sales Leaderboard</h2>
          <Button size="sm" variant="ghostLight" onClick={() => onOpen('associates')}>Open Associates</Button>
        </div>
        {ranked.length === 0 ? (
          <p style={salesSmall}>No associates have the sales tools yet.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table aria-label="Field sales leaderboard, this week" style={{ width: '100%', borderCollapse: 'collapse', minWidth: '420px' }}>
              <thead>
                <tr>
                  {['Associate', 'Doors', 'Prospects', 'Booked', 'Paid'].map((h, i) => <th key={h} scope="col" style={{ ...(i ? num : salesCell), borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {ranked.map((a) => (
                  <tr key={a.person}>
                    <th scope="row" style={{ ...salesCell, fontWeight: 400 }}>{a.name}</th>
                    <td style={num}>{a.doors}</td>
                    <td style={num}>{a.prospects}</td>
                    <td style={num}>{a.bookings}</td>
                    <td style={{ ...num, color: '#86efac', fontWeight: 600 }}>{a.paid}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p style={{ ...salesSmall, marginTop: '8px' }}>This week, Monday to Sunday. Paid means a first order once the card is charged.</p>
      </Card>
    </>
  );
}
