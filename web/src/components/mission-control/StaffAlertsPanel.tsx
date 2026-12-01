'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';

/** Phone numbers for the booking and morning texts (client 2026-12-01). */
interface Settings {
  ownerPhone: string;
  driverPhone: string;
}

const input = { background: '#0b1220', color: '#e2e8f0', border: '1px solid #334155', borderRadius: '6px', padding: '8px', fontSize: '14px', width: '100%' } as const;
const label = { display: 'grid', gap: '4px', fontSize: '13px', color: '#e2e8f0', flex: 1, minWidth: '200px' } as const;

export function StaffAlertsPanel() {
  const { data, error } = useQuery<Settings>({
    queryKey: ['staff_alerts'],
    queryFn: async () => {
      const res = await fetch('/api/mission-control/alerts');
      if (!res.ok) throw new Error('Could not load the alert numbers');
      return res.json();
    },
    refetchOnWindowFocus: false,
  });
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#ffffff', margin: '0 0 4px' }}>📲 Staff text alerts</h3>
      <p style={{ fontSize: '12px', color: '#94a3b8', margin: '0 0 12px' }}>
        The owner gets a text as soon as a pickup is booked, except from 9 PM to 6 AM Dallas. At 6:30 AM both numbers get the day&apos;s stops and anything booked overnight. Leave a number blank to send it nothing.
      </p>
      {data ? <AlertForm saved={data} /> : <p style={{ color: '#cbd5e1', margin: 0 }}>{error ? (error as Error).message : 'Loading…'}</p>}
    </Card>
  );
}

function AlertForm({ saved }: { saved: Settings }) {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const [ownerPhone, setOwnerPhone] = useState(saved.ownerPhone);
  const [driverPhone, setDriverPhone] = useState(saved.driverPhone);
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/mission-control/alerts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerPhone: ownerPhone.trim(), driverPhone: driverPhone.trim() }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Not saved');
      setOwnerPhone(result.ownerPhone);
      setDriverPhone(result.driverPhone);
      addToast({ type: 'success', title: 'Alert numbers saved' });
      await queryClient.invalidateQueries({ queryKey: ['staff_alerts'] });
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <label style={label}>
        Owner&apos;s mobile
        <input type="tel" value={ownerPhone} onChange={(e) => setOwnerPhone(e.target.value)} placeholder="(214) 555-0100" style={input} />
      </label>
      <label style={label}>
        Driver&apos;s mobile
        <input type="tel" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} placeholder="(214) 555-0100" style={input} />
      </label>
      <Button type="submit" variant="outlineGold" size="sm" disabled={busy}>
        Save numbers
      </Button>
    </form>
  );
}
