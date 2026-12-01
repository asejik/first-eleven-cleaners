'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';

/** Where the driver's run starts and ends (client 2026-12-01). */
export function PlantAddressPanel() {
  const { data, error } = useQuery<{ address: string }>({
    queryKey: ['route_plant'],
    queryFn: async () => {
      const res = await fetch('/api/mission-control/plant');
      if (!res.ok) throw new Error('Could not load the plant address');
      return res.json();
    },
    refetchOnWindowFocus: false,
  });
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#ffffff', margin: '0 0 4px' }}>🏭 Plant address</h3>
      <p style={{ fontSize: '12px', color: '#94a3b8', margin: '0 0 12px' }}>
        The driver&apos;s run starts and ends here: morning stops first, then evening, each in Google&apos;s best driving order. While this is blank, stops are listed by ZIP code.
      </p>
      {data ? <PlantForm saved={data.address} /> : <p style={{ color: '#cbd5e1', margin: 0 }}>{error ? (error as Error).message : 'Loading…'}</p>}
    </Card>
  );
}

function PlantForm({ saved }: { saved: string }) {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const [address, setAddress] = useState(saved);
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/mission-control/plant', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: address.trim() }) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Not saved');
      addToast({ type: 'success', title: 'Saved' });
      await queryClient.invalidateQueries({ queryKey: ['route_plant'] });
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <label style={{ display: 'grid', gap: '4px', fontSize: '13px', color: '#e2e8f0', flex: 1, minWidth: '240px' }}>
        Street, city, state and ZIP
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          maxLength={300}
          style={{ background: '#0b1220', color: '#e2e8f0', border: '1px solid #334155', borderRadius: '6px', padding: '8px', fontSize: '14px', width: '100%' }}
        />
      </label>
      <Button type="submit" variant="outlineGold" size="sm" disabled={busy}>
        Save
      </Button>
    </form>
  );
}
