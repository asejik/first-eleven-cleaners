'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Loader } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { moveStop } from '@/lib/route-run';
import type { Run } from '@/lib/route-plan';
import type { Order } from '@/types';
import styles from '@/app/staff/driver/page.module.css';
import { DriverStopCard, type DriverStopCardProps } from './DriverStopCard';

type TodaysRunProps = Pick<DriverStopCardProps, 'onActionClick' | 'onArrived' | 'isActionPending'> & {
  /** Today's pickups still to collect, and the deliveries in the van */
  pickups: Order[];
  deliveries: Order[];
};

/** Pickups and deliveries as one run, in driving order, with moves by hand (client 2026-12-01). */
export function TodaysRun({ pickups, deliveries, onActionClick, onArrived, isActionPending }: TodaysRunProps) {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const orders = [...pickups, ...deliveries];
  // Asked again only when the set of stops changes
  const queryKey = ['driver_run', orders.map((o) => `${o.id}:${o.status}`).sort().join(',')];
  const { data, isLoading, error } = useQuery<Run>({
    queryKey,
    queryFn: async () => {
      const res = await fetch('/api/driver/run');
      if (!res.ok) throw new Error('The route order could not be loaded.');
      return res.json();
    },
    enabled: orders.length > 0,
    refetchOnWindowFocus: false,
  });

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch('/api/driver/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Not saved');
      queryClient.setQueryData(queryKey, result);
    } catch (err) {
      addToast({ type: 'error', title: 'Route not changed', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (orders.length === 0) {
    return (
      <div className={styles.emptyState}>
        <h3>No stops right now</h3>
        <p>Today&apos;s pickups and loaded deliveries appear here.</p>
      </div>
    );
  }
  if (isLoading) return <Loader text="Planning your route..." />;

  // The ordered stops the screen has, then any the route doesn't know (never hide a stop)
  const byId = new Map(orders.map((o) => [o.id, o]));
  const ordered = (data?.stops || []).filter((s) => byId.has(s.id));
  const rest = orders.filter((o) => !ordered.some((s) => s.id === o.id));
  const list = [...ordered.map((s) => ({ order: byId.get(s.id)!, movable: true })), ...rest.map((order) => ({ order, movable: false }))];

  return (
    <div className={styles.stopsList}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', color: '#cbd5e1', fontSize: 'var(--text-sm)' }}>
        <span role="status">
          {error
            ? (error as Error).message
            : data?.manual
              ? 'Your own order.'
              : data?.planned
                ? 'Best driving order from the plant and back.'
                : data?.plantSet === false
                  ? 'Listed by ZIP code: the plant address isn’t set yet.'
                  : 'Listed by ZIP code: the route couldn’t be planned just now.'}
        </span>
        <Button variant="outlineLight" size="sm" type="button" disabled={busy} onClick={() => post({ action: 'replan' })}>
          Plan again
        </Button>
      </div>
      {list.map(({ order, movable }, i) => (
        <div key={order.id}>
          {movable && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginBottom: '4px' }}>
              {([[-1, '↑ Earlier'], [1, '↓ Later']] as const).map(([step, label]) => {
                const next = moveStop(ordered, order.id, step);
                const stuck = next.every((id, n) => id === ordered[n].id);
                return (
                  <Button key={step} variant="outlineLight" size="sm" type="button" disabled={busy || stuck} onClick={() => post({ action: 'move', ids: next })} aria-label={`Move stop ${i + 1} ${step < 0 ? 'earlier' : 'later'}`}>
                    {label}
                  </Button>
                );
              })}
            </div>
          )}
          <DriverStopCard
            order={order}
            stopIndex={i}
            type={order.status === 'booked' ? 'to_pickup' : 'to_deliver'}
            onActionClick={onActionClick}
            onArrived={onArrived}
            isActionPending={isActionPending}
          />
        </div>
      ))}
    </div>
  );
}
