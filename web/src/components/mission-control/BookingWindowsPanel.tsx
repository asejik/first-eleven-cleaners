'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import type { BookingWindowSettings } from '@/lib/booking-windows';

const FIELDS = [
  ['stopsPerDriver', 'Stops per window per driver'],
  ['drivers', 'Drivers on the road'],
  ['closeMinutes', 'Window closes (minutes before it ends)'],
] as const;

/** Same-day booking limits (client 2026-12-02). */
export function BookingWindowsPanel() {
  const { data, error } = useQuery<BookingWindowSettings>({
    queryKey: ['booking_windows'],
    queryFn: async () => {
      const res = await fetch('/api/mission-control/booking-windows');
      if (!res.ok) throw new Error('Could not load the booking window settings');
      return res.json();
    },
    refetchOnWindowFocus: false,
  });
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#ffffff', margin: '0 0 4px' }}>🕒 Booking windows</h3>
      <p style={{ fontSize: '12px', color: '#94a3b8', margin: '0 0 12px' }}>
        Pickups and deliveries both count as stops. A full or closed window isn&apos;t offered. Routine pickups count but are never turned away.
      </p>
      {data ? <WindowsForm saved={data} /> : <p style={{ color: '#cbd5e1', margin: 0 }}>{error ? (error as Error).message : 'Loading…'}</p>}
    </Card>
  );
}

function WindowsForm({ saved }: { saved: BookingWindowSettings }) {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const [values, setValues] = useState({ stopsPerDriver: String(saved.stopsPerDriver), drivers: String(saved.drivers), closeMinutes: String(saved.closeMinutes) });
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = Object.fromEntries(FIELDS.map(([key]) => [key, values[key].trim() === '' ? null : Number(values[key])]));
      const res = await fetch('/api/mission-control/booking-windows', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Not saved');
      addToast({ type: 'success', title: 'Saved' });
      await queryClient.invalidateQueries({ queryKey: ['booking_windows'] });
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
      {FIELDS.map(([key, label]) => (
        <label key={key} style={{ display: 'grid', gap: '4px', fontSize: '13px', color: '#e2e8f0' }}>
          {label}
          <input
            type="number"
            min={0}
            value={values[key]}
            onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
            style={{ background: '#0b1220', color: '#e2e8f0', border: '1px solid #334155', borderRadius: '6px', padding: '8px', fontSize: '14px', width: '120px' }}
          />
        </label>
      ))}
      <Button type="submit" variant="outlineGold" size="sm" disabled={busy}>
        Save
      </Button>
    </form>
  );
}
