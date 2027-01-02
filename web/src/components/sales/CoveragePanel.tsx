'use client';

import { Fragment, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { knockedPercent, leftToKnock, type AreaCoverage, type CoverageCount } from '@/lib/door-coverage';
import { LoadError } from './AssociatesPanel';
import { dayLabel, salesCell, salesInput, salesSmall } from './AssignmentsPlanner';

/**
 * Coverage (door lists part 4): each area's doors, how many have been knocked, how many are due
 * a second visit and how many nobody has been to, with the same by block. Counts only.
 */
interface Data {
  today: string;
  territory: string | null;
  territories: { id: string; name: string; doors: number }[];
  total: CoverageCount;
  areas: AreaCoverage[];
}

const HEADS = ['Area', 'Doors', 'Knocked', 'Due a second visit', 'Never visited', 'Do not knock', 'Last knocked'];
const num = (n: number) => n.toLocaleString('en-US');
const right = { ...salesCell, textAlign: 'right' } as const;

function Counts({ c, strong = false }: { c: CoverageCount; strong?: boolean }) {
  const cell = strong ? { ...right, fontWeight: 700 } : right;
  return (
    <>
      <td style={cell}>{num(c.doors)}</td>
      <td style={cell}>
        {num(c.knocked)} <span style={{ color: '#94a3b8' }}>({knockedPercent(c)}%)</span>
      </td>
      <td style={{ ...cell, color: c.again ? '#fcd34d' : cell.color }}>{num(c.again)}</td>
      <td style={cell}>{num(c.never)}</td>
      <td style={cell}>{num(c.dnk)}</td>
      <td style={{ ...salesCell, fontWeight: strong ? 700 : undefined }}>{c.last ? dayLabel(c.last) : 'Never'}</td>
    </>
  );
}

export function CoveragePanel() {
  const [territory, setTerritory] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const { data, error, refetch, isFetching } = useQuery<Data>({
    queryKey: ['sales', 'coverage', territory],
    queryFn: async () => {
      const res = await fetch(`/api/sales/coverage${territory ? `?territory=${encodeURIComponent(territory)}` : ''}`);
      if (!res.ok) throw new Error('Could not load the coverage.');
      return res.json();
    },
    // The last territory stays on screen (and the picker with it) while the next one loads
    placeholderData: keepPreviousData,
  });
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
        <h2 style={{ color: '#ffffff', fontSize: '18px', margin: 0, flex: '1 1 auto' }}>Coverage</h2>
        {data && data.territories.length > 1 && (
          <select aria-label="Territory" style={salesInput} value={territory || data.territory || ''} onChange={(e) => setTerritory(e.target.value)}>
            {data.territories.map((t) => (
              <option key={t.id} value={t.id}>{t.id} {t.name} ({num(t.doors)} doors)</option>
            ))}
          </select>
        )}
        <Button variant="ghostLight" size="sm" disabled={isFetching} onClick={() => void refetch()}>Refresh</Button>
      </div>
      <p style={{ ...salesSmall, marginBottom: '12px' }}>
        The doors on each area’s list, and what has happened at them. A door counts as knocked once anyone has recorded a visit there. “Due a second visit” means the
        latest visit was Not home.
      </p>
      {error ? (
        <LoadError message={(error as Error).message} onRetry={() => void refetch()} />
      ) : !data ? (
        <p style={salesSmall}>Loading the coverage…</p>
      ) : data.areas.length === 0 ? (
        <p style={salesSmall}>No door lists yet. Load an area’s doors on the Neighbourhoods tab and they appear here.</p>
      ) : (
        <>
          <p style={{ color: '#e2e8f0', fontSize: '14px', margin: '0 0 12px' }}>
            {data.territories.length === 1 && `${data.territories[0].id} ${data.territories[0].name}: `}
            {num(data.total.knocked)} of {num(data.total.doors)} doors knocked ({knockedPercent(data.total)}%). Still to knock: {num(leftToKnock(data.total))} (
            {num(data.total.never)} never visited, {num(data.total.again)} due a second visit).
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table aria-label="Coverage by area" style={{ width: '100%', borderCollapse: 'collapse', minWidth: '760px' }}>
              <thead>
                <tr>
                  {HEADS.map((h, i) => (
                    <th key={h} scope="col" style={{ ...(i > 0 && i < 6 ? right : salesCell), borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.areas.map((a) => (
                  <Fragment key={a.id}>
                    <tr>
                      <th scope="row" style={{ ...salesCell, fontWeight: 600 }}>
                        {a.name}
                        {!a.active && <span style={{ color: '#94a3b8', fontWeight: 400 }}> (switched off)</span>}
                        {a.blocks.length > 0 && (
                          <div style={{ marginTop: '4px' }}>
                            <Button
                              variant="ghostLight"
                              size="sm"
                              aria-expanded={Boolean(open[a.id])}
                              aria-label={`${open[a.id] ? 'Hide' : 'Show'} blocks: ${a.name}`}
                              onClick={() => setOpen({ ...open, [a.id]: !open[a.id] })}
                            >
                              {open[a.id] ? 'Hide blocks' : 'Show blocks'}
                            </Button>
                          </div>
                        )}
                      </th>
                      <Counts c={a} />
                    </tr>
                    {open[a.id] &&
                      a.blocks.map((b) => (
                        <tr key={`${a.id}:${b.block ?? 'none'}`} style={{ background: '#0b1220' }}>
                          <th scope="row" style={{ ...salesCell, fontWeight: 400, paddingLeft: '24px', color: '#94a3b8' }}>
                            {b.block === null ? 'No block' : `Block ${b.block}`}
                          </th>
                          <Counts c={b} />
                        </tr>
                      ))}
                  </Fragment>
                ))}
                {data.areas.length > 1 && (
                  <tr>
                    <th scope="row" style={{ ...salesCell, fontWeight: 700 }}>All areas</th>
                    <Counts c={data.total} strong />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p style={{ ...salesSmall, marginTop: '12px' }}>
            Doors on the do-not-knock list are never counted as still to knock. Visits at an address that isn’t on a door list are on the Visits tab, not here.
          </p>
        </>
      )}
    </Card>
  );
}
