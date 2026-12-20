'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useStaffList } from '@/hooks/useStaff';
import { useUIStore } from '@/stores/ui-store';
import { ROUTES } from '@/lib/constants';
import type { SalesMode, SalesSwitch } from '@/lib/sales-switch';

const MODES: ReadonlyArray<readonly [SalesMode, string, string]> = [
  ['off', 'Off', 'Nobody sees the sales tools. The rest of the site is unchanged.'],
  ['field_test', 'Field test', 'Only you and the staff ticked below.'],
  ['on', 'On', 'You, every sales manager and every field rep.'],
];

/** The Phase 2 switch (docs/phase-2/deployment.md). */
export function SalesSwitchPanel() {
  const { data, error } = useQuery<SalesSwitch>({
    queryKey: ['sales_switch'],
    queryFn: async () => {
      const res = await fetch('/api/mission-control/sales-switch');
      if (!res.ok) throw new Error('Could not load the sales switch');
      return res.json();
    },
    refetchOnWindowFocus: false,
  });
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#ffffff', margin: '0 0 4px' }}>🎯 Sales tools</h3>
      <p style={{ fontSize: '12px', color: '#94a3b8', margin: '0 0 12px' }}>
        The Sales Command Center and the field app. Drivers with a referral-card code keep their page whatever this says.
      </p>
      {data ? <SwitchForm saved={data} /> : <p style={{ color: '#cbd5e1', margin: 0 }}>{error ? (error as Error).message : 'Loading…'}</p>}
    </Card>
  );
}

function SwitchForm({ saved }: { saved: SalesSwitch }) {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const { data: staffData } = useStaffList();
  const [mode, setMode] = useState<SalesMode>(saved.mode);
  const [testers, setTesters] = useState<string[]>(saved.testers);
  const [busy, setBusy] = useState(false);
  const salesStaff = (staffData?.staff || []).filter((s) => s.role === 'rep' || s.role === 'sales_manager');

  const toggle = (id: string) => setTesters((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/mission-control/sales-switch', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, testers }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Not saved');
      addToast({ type: 'success', title: 'Saved' });
      await queryClient.invalidateQueries({ queryKey: ['sales_switch'] });
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'grid', gap: '12px' }}>
      <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'grid', gap: '6px' }}>
        <legend style={{ fontSize: '13px', color: '#e2e8f0', marginBottom: '4px' }}>Switch</legend>
        {MODES.map(([value, label, hint]) => (
          <label key={value} style={{ display: 'flex', gap: '8px', alignItems: 'baseline', fontSize: '14px', color: '#e2e8f0', cursor: 'pointer' }}>
            <input type="radio" name="sales_mode" value={value} checked={mode === value} onChange={() => setMode(value)} />
            <span>
              <strong>{label}</strong> <span style={{ color: '#94a3b8', fontSize: '12px' }}>{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {mode === 'field_test' && (
        <fieldset style={{ border: '1px solid #334155', borderRadius: '6px', padding: '10px', margin: 0, display: 'grid', gap: '6px' }}>
          <legend style={{ fontSize: '13px', color: '#e2e8f0', padding: '0 4px' }}>In the field test</legend>
          {salesStaff.length === 0 ? (
            <p style={{ color: '#94a3b8', fontSize: '12px', margin: 0 }}>No field reps or sales managers yet. Add them in Staff.</p>
          ) : (
            salesStaff.map((s) => (
              <label key={s.id} style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px', color: '#e2e8f0', cursor: 'pointer' }}>
                <input type="checkbox" checked={testers.includes(s.id)} onChange={() => toggle(s.id)} />
                {s.full_name || s.email} <span style={{ color: '#94a3b8', fontSize: '12px' }}>{s.role === 'sales_manager' ? 'Sales manager' : 'Field rep'}</span>
              </label>
            ))
          )}
        </fieldset>
      )}

      <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <Button type="submit" variant="outlineGold" size="sm" disabled={busy}>
          Save
        </Button>
        {saved.mode !== 'off' && (
          <Link href={ROUTES.salesCommandCenter} style={{ color: '#C9A14A', fontSize: '13px' }}>
            Open the Sales Command Center
          </Link>
        )}
      </div>
    </form>
  );
}
