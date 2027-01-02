'use client';

import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { dayLabel, salesCell, salesSmall, shiftDay } from './AssignmentsPlanner';

/** Performance per associate for one payout week (AT-15), and each one's planned days. */
interface Line {
  person: string;
  name: string;
  codes: string[];
  doors: number;
  prospects: number;
  prospectsBooked: number;
  prospectsOpen: number;
  bookings: number;
  paid: number;
  cardPaid: number;
  commission: number;
  adjustment: number;
  owedAfter: number;
}
interface Data {
  week: string;
  weekEnd: string;
  thisWeek: string;
  associates: Line[];
  testLeftOut: number;
}
interface Day {
  id: string;
  date: string;
  territory: string;
  neighbourhood: string | null;
  target_doors: number;
  target_prospects: number;
  target_bookings: number;
  doors: number;
}

const HEAD = ['Associate', 'Doors', 'Prospects', 'Bookings', 'Paid orders', 'Conversion', 'Commission', ''];
const head = { ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 } as const;

/** "40% (4 of 10)": of the prospects registered that week, how many have booked since. */
export const conversionText = (l: Pick<Line, 'prospectsBooked' | 'prospectsOpen'>) =>
  l.prospectsOpen ? `${Math.round((l.prospectsBooked / l.prospectsOpen) * 100)}% (${l.prospectsBooked} of ${l.prospectsOpen})` : '—';

export function AssociatesPanel() {
  const [week, setWeek] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, refetch } = useQuery<Data>({
    queryKey: ['sales', 'associates', week],
    queryFn: async () => {
      const res = await fetch(`/api/sales/associates${week ? `?week=${week}` : ''}`);
      if (!res.ok) throw new Error('Could not load the associates.');
      return res.json();
    },
  });
  if (error) return <LoadError message={(error as Error).message} onRetry={() => void refetch()} />;
  if (!data) return <p style={salesSmall}>Loading the associates…</p>;
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
        <h2 style={{ color: '#ffffff', fontSize: '18px', margin: 0, flex: '1 1 auto' }}>
          Associates, {dayLabel(data.week)} to {dayLabel(data.weekEnd)}
        </h2>
        <Button variant="ghostLight" size="sm" onClick={() => setWeek(shiftDay(data.week, -7))}>Previous week</Button>
        <Button variant="ghostLight" size="sm" disabled={data.week >= data.thisWeek} onClick={() => setWeek(shiftDay(data.week, 7))}>Next week</Button>
      </div>
      <p style={{ ...salesSmall, marginBottom: '12px' }}>
        Paid orders and commission are the weekly payout report’s figures: a first order counts when the card is charged, before delivery. Conversion is how many of the week’s new prospects have booked so far from their own link. Prospects count for whoever holds them now.
      </p>
      {data.associates.length === 0 ? (
        <p style={salesSmall}>No associates have the sales tools yet, and nothing was recorded this week.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '820px' }}>
            <thead>
              <tr>{HEAD.map((h) => <th key={h} scope="col" style={head}>{h || <span style={{ position: 'absolute', clip: 'rect(0 0 0 0)' }}>History</span>}</th>)}</tr>
            </thead>
            <tbody>
              {data.associates.map((a) => {
                const isPerson = !a.person.startsWith('code:');
                return (
                  <Fragment key={a.person}>
                    <tr>
                      <td style={salesCell}>
                        {a.name}
                        {a.codes.length > 0 && <div style={salesSmall}>{a.codes.join(', ')}</div>}
                      </td>
                      <td style={salesCell}>{a.doors}</td>
                      <td style={salesCell}>{a.prospects}</td>
                      <td style={salesCell}>{a.bookings}</td>
                      <td style={salesCell}>
                        {a.paid}
                        {a.cardPaid > 0 && <div style={salesSmall}>{a.cardPaid} from driver cards</div>}
                      </td>
                      <td style={salesCell}>{conversionText(a)}</td>
                      <td style={salesCell}>
                        ${a.commission.toFixed(2)}
                        {a.adjustment > 0 && <div style={salesSmall}>After ${a.adjustment.toFixed(2)} for refunds and chargebacks</div>}
                        {a.owedAfter > 0 && <div style={salesSmall}>${a.owedAfter.toFixed(2)} still to recover</div>}
                      </td>
                      <td style={salesCell}>
                        {isPerson && (
                          <Button variant="ghostLight" size="sm" aria-expanded={open === a.person} aria-label={`Past assignments of ${a.name}`} onClick={() => setOpen(open === a.person ? null : a.person)}>
                            {open === a.person ? 'Hide' : 'Past days'}
                          </Button>
                        )}
                      </td>
                    </tr>
                    {open === a.person && (
                      <tr>
                        <td colSpan={HEAD.length} style={{ ...salesCell, background: '#0b1220' }}>
                          <History id={a.person} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <TestNote count={data.testLeftOut} also=" Paid orders and commission still include every paid order." />
    </Card>
  );
}

function History({ id }: { id: string }) {
  const { data, error, refetch } = useQuery<{ days: Day[] }>({
    queryKey: ['sales', 'associates', 'history', id],
    queryFn: async () => {
      const res = await fetch(`/api/sales/associates?history=${id}`);
      if (!res.ok) throw new Error('Could not load the past days.');
      return res.json();
    },
  });
  if (error) return <LoadError message={(error as Error).message} onRetry={() => void refetch()} />;
  if (!data) return <p style={salesSmall}>Loading…</p>;
  if (data.days.length === 0) return <p style={salesSmall}>No days planned so far.</p>;
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead>
        <tr>{['Day', 'Area', 'Doors', 'Prospect target', 'Booking target'].map((h) => <th key={h} scope="col" style={head}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {data.days.map((d) => (
          <tr key={d.id}>
            <td style={salesCell}>{dayLabel(d.date)}</td>
            <td style={salesCell}>{d.neighbourhood ? `${d.neighbourhood}, ${d.territory}` : d.territory}</td>
            <td style={salesCell}>{d.doors} / {d.target_doors}</td>
            <td style={salesCell}>{d.target_prospects}</td>
            <td style={salesCell}>{d.target_bookings}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
      <p style={{ ...salesSmall, color: '#fca5a5' }}>{message}</p>
      <Button variant="ghostLight" size="sm" onClick={onRetry}>Try again</Button>
    </div>
  );
}

/** Once the sales tools are fully on, what was recorded in the field test is left out of the counts. */
export function TestNote({ count, also = '' }: { count: number; also?: string }) {
  if (!count) return null;
  return <p style={{ ...salesSmall, marginTop: '12px' }}>{count} field-test record{count === 1 ? ' is' : 's are'} left out.{also}</p>;
}
