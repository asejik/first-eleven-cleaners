'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { FOLLOW_UP_CHANNELS, stageLabel } from '@/lib/sales-prospects';
import { formatDeliveryDate } from '@/lib/order-progress';
import { salesCell, salesInput, salesSmall } from './AssignmentsPlanner';

/**
 * The team's follow-ups (docs/phase-2/screens.md, Sales Command Center "Follow-ups"): overdue,
 * then due today, then the next two weeks, by associate. The manager can pass one to another
 * associate; the prospect and its open follow-ups move with it (audit-logged).
 */
interface Row {
  id: string;
  due_at: string;
  due_date: string;
  channel: string;
  owner_id: string | null;
  owner_name: string;
  prospect: { id: string; full_name: string; stage: string };
}
interface Data {
  today: string;
  limited: boolean;
  associates: Array<{ id: string; name: string }>;
  followUps: Row[];
}

const channelLabel = (key: string) => FOLLOW_UP_CHANNELS.find((c) => c.key === key)?.label ?? key;

export function FollowUpsPanel() {
  const queryClient = useQueryClient();
  const addToast = useUIStore((st) => st.addToast);
  const [busy, setBusy] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery<Data>({
    queryKey: ['sales', 'follow-ups'],
    queryFn: async () => {
      const res = await fetch('/api/sales/follow-ups');
      if (!res.ok) throw new Error('Could not load the follow-ups.');
      return res.json();
    },
    refetchInterval: 60_000,
  });

  const reassign = async (row: Row, ownerId: string) => {
    if (!ownerId || ownerId === row.owner_id) return;
    setBusy(row.id);
    try {
      const res = await fetch('/api/sales/follow-ups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reassign', follow_up_id: row.id, owner_id: ownerId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not pass it on.');
      addToast({ type: 'success', title: `${row.prospect.full_name} passed to ${data?.associates.find((a) => a.id === ownerId)?.name ?? 'the associate'}` });
      await queryClient.invalidateQueries({ queryKey: ['sales'] });
    } catch (e) {
      addToast({ type: 'error', title: 'Not passed on', message: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const today = data?.today ?? '';
  const rows = data?.followUps ?? [];
  const groups = [
    { title: 'Overdue', list: rows.filter((f) => f.due_date < today) },
    { title: 'Due today', list: rows.filter((f) => f.due_date === today) },
    { title: 'Next two weeks', list: rows.filter((f) => f.due_date > today) },
  ];

  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <h2 style={{ color: '#ffffff', fontSize: '18px', margin: '0 0 12px' }}>Follow-ups</h2>
      {isLoading ? (
        <p style={salesSmall}>Loading the follow-ups…</p>
      ) : error || !data ? (
        <p style={salesSmall} role="alert">
          {(error as Error)?.message || 'Could not load the follow-ups.'}
        </p>
      ) : rows.length === 0 ? (
        <p style={salesSmall}>No follow-ups due in the next two weeks.</p>
      ) : (
        groups
          .filter((g) => g.list.length > 0)
          .map((g) => (
            <div key={g.title} style={{ marginBottom: '16px', overflowX: 'auto' }}>
              <h3 style={{ color: g.title === 'Overdue' ? '#fca5a5' : '#e2e8f0', fontSize: '14px', margin: '0 0 6px' }}>
                {g.title} ({g.list.length})
              </h3>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '720px' }}>
                <thead>
                  <tr>
                    {['Associate', 'Prospect', 'How', 'Due', 'Pass to'].map((h) => (
                      <th key={h} style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...g.list]
                    .sort((a, b) => a.owner_name.localeCompare(b.owner_name) || a.due_at.localeCompare(b.due_at))
                    .map((f) => (
                      <tr key={f.id}>
                        <td style={salesCell}>{f.owner_name}</td>
                        <td style={salesCell}>
                          <strong>{f.prospect.full_name}</strong>
                          <div style={salesSmall}>{stageLabel(f.prospect.stage)}</div>
                        </td>
                        <td style={salesCell}>{channelLabel(f.channel)}</td>
                        <td style={salesCell}>{formatDeliveryDate(f.due_date)}</td>
                        <td style={salesCell}>
                          <select
                            aria-label={`Pass ${f.prospect.full_name} to`}
                            value=""
                            disabled={busy === f.id}
                            onChange={(e) => void reassign(f, e.target.value)}
                            style={salesInput}
                          >
                            <option value="">Choose…</option>
                            {data.associates
                              .filter((a) => a.id !== f.owner_id)
                              .map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                </option>
                              ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ))
      )}
      {data?.limited && <p style={salesSmall}>Showing the first 1,000.</p>}
    </Card>
  );
}
