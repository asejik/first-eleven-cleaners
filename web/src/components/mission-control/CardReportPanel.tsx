'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import type { CardReport } from '@/lib/card-report';

/**
 * The $15 card per rep (client 2026-12-18): new customers who used a rep's code for $15 off
 * their first order, and the customers they named as the one who shared the card.
 */
const cell = { padding: '6px 8px', borderTop: '1px solid #1e293b', fontSize: '13px', color: '#e2e8f0', textAlign: 'left' } as const;
const head = { ...cell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 } as const;
const small = { fontSize: '12px', color: '#94a3b8', margin: 0 } as const;
const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const RANGES = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 0, label: 'Since the start' },
];
const HEADINGS = ['Rep code', 'Used the $15', 'Delivered and paid', 'Refunded', '$15s given', 'Named a sharer', 'Sharer paid', 'Taken back'];

export function CardReportPanel() {
  const [days, setDays] = useState(30);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['card-report', days],
    queryFn: async (): Promise<CardReport> => {
      const res = await fetch(`/api/mission-control/card-report?days=${days}`);
      if (!res.ok) throw new Error('Could not load the card report');
      return res.json();
    },
  });

  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#ffffff', margin: '0 0 4px' }}>$15 cards by rep</h3>
      <p style={small}>
        New customers who used a rep&apos;s code for $15 off their first order, and how many named the customer who shared the card. A sharer&apos;s $15 lands once that first
        order is delivered and paid, and comes back off if it is fully refunded or charged back.
      </p>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', margin: '12px 0' }}>
        <span style={{ color: '#cbd5e1', fontSize: '13px' }}>Booked in the last</span>
        {RANGES.map((r) => (
          <Button key={r.days} variant={r.days === days ? 'outlineGold' : 'outlineLight'} size="sm" onClick={() => setDays(r.days)} aria-pressed={r.days === days}>
            {r.label}
          </Button>
        ))}
      </div>
      {isError ? (
        <p style={{ color: '#fca5a5', margin: 0 }}>Could not load the card report.</p>
      ) : isLoading || !data ? (
        <p style={{ color: '#cbd5e1', margin: 0 }}>Loading…</p>
      ) : data.rows.length === 0 ? (
        <p style={{ color: '#cbd5e1', margin: 0 }}>No one has used a rep&apos;s $15 in this time.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {HEADINGS.map((h) => (
                  <th key={h} style={head}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.code}>
                  <td style={cell}>
                    <strong>{r.code}</strong> <span style={{ color: '#94a3b8' }}>{r.repName}</span>
                  </td>
                  <td style={cell}>{r.used}</td>
                  <td style={cell}>{r.paid}</td>
                  <td style={cell}>{r.refunded}</td>
                  <td style={cell}>{usd(r.discount)}</td>
                  <td style={cell}>{r.sharers}</td>
                  <td style={cell}>{r.sharersPaid}</td>
                  <td style={cell}>{r.sharersVoid}</td>
                </tr>
              ))}
              <tr>
                <td style={{ ...cell, fontWeight: 700 }}>Total</td>
                {[data.totals.used, data.totals.paid, data.totals.refunded, usd(data.totals.discount), data.totals.sharers, data.totals.sharersPaid, data.totals.sharersVoid].map(
                  (v, i) => (
                    <td key={i} style={{ ...cell, fontWeight: 700 }}>
                      {v}
                    </td>
                  )
                )}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
