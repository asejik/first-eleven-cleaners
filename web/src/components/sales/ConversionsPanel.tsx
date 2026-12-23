'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { LoadError, TestNote } from './AssociatesPanel';
import { dayLabel, salesCell, salesSmall } from './AssignmentsPlanner';

/** Bookings from field sales, and what became of each (docs/phase-2/screens.md "Conversions"). */
type Status = 'booked' | 'paid' | 'delivered' | 'delivered_paid' | 'refunded' | 'charged_back' | 'cancelled';
interface Data {
  days: number;
  counts: Partial<Record<Status, number>>;
  limited: boolean;
  testLeftOut: number;
  sales: { id: string; name: string; from_prospect: boolean; associate: string; code: string | null; booked_on: string; pickup_date: string; status: Status }[];
}

const STATUS: { key: Status; label: string; color: string }[] = [
  { key: 'booked', label: 'Booked', color: '#e2e8f0' },
  { key: 'paid', label: 'Paid, not delivered yet', color: '#93c5fd' },
  { key: 'delivered', label: 'Delivered, not paid', color: '#fcd34d' },
  { key: 'delivered_paid', label: 'Delivered and paid', color: '#86efac' },
  { key: 'refunded', label: 'Refunded in full', color: '#fca5a5' },
  { key: 'charged_back', label: 'Charged back', color: '#fca5a5' },
  { key: 'cancelled', label: 'Cancelled', color: '#94a3b8' },
];
const PERIODS = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 0, label: 'All time' },
];

export function ConversionsPanel() {
  const [days, setDays] = useState(30);
  const { data, error, refetch } = useQuery<Data>({
    queryKey: ['sales', 'conversions', days],
    queryFn: async () => {
      const res = await fetch(`/api/sales/conversions?days=${days}`);
      if (!res.ok) throw new Error('Could not load the conversions.');
      return res.json();
    },
  });
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
        <h2 style={{ color: '#ffffff', fontSize: '18px', margin: 0, flex: '1 1 auto' }}>Conversions</h2>
        {PERIODS.map((p) => (
          <Button key={p.days} variant={days === p.days ? 'primary' : 'ghostLight'} size="sm" aria-pressed={days === p.days} onClick={() => setDays(p.days)}>
            {p.label}
          </Button>
        ))}
      </div>
      <p style={{ ...salesSmall, marginBottom: '12px' }}>
        Each customer won by an associate, by the day they booked: from a prospect’s own link, or a first order with an associate’s code. Driver referral cards aren’t included.
      </p>
      {error ? (
        <LoadError message={(error as Error).message} onRetry={() => void refetch()} />
      ) : !data ? (
        <p style={salesSmall}>Loading the conversions…</p>
      ) : data.sales.length === 0 ? (
        <p style={salesSmall}>No bookings from field sales in this period.</p>
      ) : (
        <>
          <p style={{ color: '#e2e8f0', fontSize: '14px', margin: '0 0 12px' }}>
            {STATUS.filter((s) => data.counts[s.key]).map((s) => `${s.label}: ${data.counts[s.key]}`).join(' · ')}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '720px' }}>
              <thead>
                <tr>
                  {['Booked', 'Customer', 'Associate', 'Pickup', 'Now'].map((h) => (
                    <th key={h} scope="col" style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.sales.map((s) => {
                  const status = STATUS.find((x) => x.key === s.status)!;
                  return (
                    <tr key={s.id}>
                      <td style={salesCell}>{dayLabel(s.booked_on)}</td>
                      <td style={salesCell}>
                        {s.name}
                        <div style={salesSmall}>{s.from_prospect ? 'Prospect' : 'By code only'}</div>
                      </td>
                      <td style={salesCell}>
                        {s.associate}
                        {s.code && <div style={salesSmall}>{s.code}</div>}
                      </td>
                      <td style={salesCell}>{dayLabel(s.pickup_date)}</td>
                      <td style={{ ...salesCell, color: status.color }}>{status.label}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.limited && <p style={{ ...salesSmall, marginTop: '12px' }}>Showing the newest 500. The counts above include them all.</p>}
        </>
      )}
      <TestNote count={data?.testLeftOut ?? 0} />
    </Card>
  );
}
