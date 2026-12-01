'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { intakePieceCount } from '@/lib/plant-handover';
import type { Order } from '@/types';
import styles from '@/app/mission-control/intake/page.module.css';

const input = { background: '#0b1220', color: '#ffffff', border: '1px solid #334155', borderRadius: '8px', padding: '12px', fontSize: '16px', width: '100%' } as const;

/** "Handed to plant": the plant's ticket number and its piece count (client 2026-12-01). */
export function PlantHandover({ order, onDone }: { order: Order; onDone: () => void }) {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const [ticket, setTicket] = useState(order.plant_ticket_number || '');
  const [count, setCount] = useState('');
  const [busy, setBusy] = useState(false);
  const ours = intakePieceCount(order.items);
  const plantCount = /^\d+$/.test(count.trim()) ? Number(count) : null;
  const differs = ours !== null && plantCount !== null && ours !== plantCount;

  const handOver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket.trim() || plantCount === null) return;
    setBusy(true);
    try {
      const res = await fetch('/api/mission-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'advance_stage', order_id: order.id, new_stage: 'in_cleaning', plant_ticket_number: ticket.trim(), plant_piece_count: plantCount }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Not saved');
      addToast({ type: differs ? 'warning' : 'success', title: differs ? 'Handed to plant: counts differ' : 'Handed to plant' });
      onDone();
      await Promise.all(['intake_queue', 'driver_manifest', 'mission_control'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={styles.sectionCard} onSubmit={handOver} style={{ display: 'grid', gap: '14px', color: '#e2e8f0' }}>
      <h2 style={{ margin: 0, fontSize: 'var(--text-xl)', color: '#ffffff' }}>
        Hand to plant: #{order.order_number || order.id.slice(0, 8)} · {order.customer?.full_name}
      </h2>
      <p style={{ margin: 0 }}>{ours === null ? 'This order is weighed laundry, so there is no intake piece count to compare.' : `Intake counted ${ours} piece${ours === 1 ? '' : 's'}.`}</p>
      <label>
        Plant ticket number
        <input required maxLength={40} value={ticket} onChange={(e) => setTicket(e.target.value)} style={input} />
      </label>
      <label>
        Plant&apos;s piece count
        <input required type="number" inputMode="numeric" min={0} step={1} value={count} onChange={(e) => setCount(e.target.value)} style={input} />
      </label>
      {differs && (
        <p role="alert" style={{ margin: 0, color: '#fde68a', fontWeight: 'bold' }}>
          The counts differ: the plant has {plantCount}, intake has {ours}. Recount together. If you hand it over anyway, the difference is flagged.
        </p>
      )}
      <Button type="submit" variant="primary" size="lg" isLoading={busy} disabled={busy || !ticket.trim() || plantCount === null}>
        Handed to plant
      </Button>
    </form>
  );
}
