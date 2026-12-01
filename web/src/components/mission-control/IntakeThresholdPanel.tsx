'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import type { IntakeThreshold } from '@/lib/intake-threshold';

const input = { background: '#0b1220', color: '#e2e8f0', border: '1px solid #334155', borderRadius: '6px', padding: '8px', fontSize: '14px', width: '100%' } as const;
const label = { display: 'grid', gap: '4px', fontSize: '13px', color: '#e2e8f0', flex: 1, minWidth: '180px' } as const;

/** How far above the estimate is "well above" (client 2026-12-01). */
export function IntakeThresholdPanel() {
  const { data, error } = useQuery<IntakeThreshold>({
    queryKey: ['intake_threshold'],
    queryFn: async () => {
      const res = await fetch('/api/mission-control/intake-threshold');
      if (!res.ok) throw new Error('Could not load the setting');
      return res.json();
    },
    refetchOnWindowFocus: false,
  });
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#ffffff', margin: '0 0 4px' }}>⚖️ Final total above the estimate</h3>
      <p style={{ fontSize: '12px', color: '#94a3b8', margin: '0 0 12px' }}>
        When intake&apos;s total is more than this above the customer&apos;s estimate, a note or photo is required and the customer is texted before the card is charged. With both filled, whichever allows more applies (10% or $10: a $50 estimate allows $10, a $200 estimate allows $20). Both blank turns this off.
      </p>
      {data ? <ThresholdForm saved={data} /> : <p style={{ color: '#cbd5e1', margin: 0 }}>{error ? (error as Error).message : 'Loading…'}</p>}
    </Card>
  );
}

function ThresholdForm({ saved }: { saved: IntakeThreshold }) {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const [percent, setPercent] = useState(saved.percent === null ? '' : String(saved.percent));
  const [dollars, setDollars] = useState(saved.dollars === null ? '' : String(saved.dollars));
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const amount = (v: string) => (v.trim() === '' ? null : Number(v));
      const res = await fetch('/api/mission-control/intake-threshold', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ percent: amount(percent), dollars: amount(dollars) }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Not saved');
      addToast({ type: 'success', title: 'Saved' });
      await queryClient.invalidateQueries({ queryKey: ['intake_threshold'] });
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <label style={label}>
        Percent above the estimate
        <input type="number" min={0} step="any" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="e.g. 15" style={input} />
      </label>
      <label style={label}>
        Dollars above the estimate
        <input type="number" min={0} step="0.01" value={dollars} onChange={(e) => setDollars(e.target.value)} placeholder="e.g. 20" style={input} />
      </label>
      <Button type="submit" variant="outlineGold" size="sm" disabled={busy}>
        Save
      </Button>
    </form>
  );
}
