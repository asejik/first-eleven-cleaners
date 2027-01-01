'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { salesCell, salesInput, salesSmall } from './AssignmentsPlanner';
import { DoorListImport } from './DoorListImport';

/** Neighbourhoods: named areas inside a territory for the daily plan. Switched off, never deleted. */
interface Area {
  id: string;
  territory_id: string;
  name: string;
  zips: string[];
  notes: string | null;
  active: boolean;
}

const zipList = (text: string) => text.split(/[\s,]+/).filter(Boolean);

export function NeighbourhoodsPanel() {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery<{ neighbourhoods: Area[]; territories: { id: string; name: string }[] }>({
    queryKey: ['sales', 'neighbourhoods'],
    queryFn: async () => {
      const res = await fetch('/api/sales/neighbourhoods');
      if (!res.ok) throw new Error('Could not load the areas.');
      return res.json();
    },
  });
  // How many doors and blocks each area has (door lists)
  const { data: doorCounts } = useQuery<{ areas: Record<string, { doors: number; blocks: number }> }>({
    queryKey: ['sales', 'doors'],
    queryFn: async () => {
      const res = await fetch('/api/sales/doors');
      if (!res.ok) throw new Error('Could not load the door counts.');
      return res.json();
    },
  });
  const [form, setForm] = useState({ territory_id: '', name: '', zips: '', notes: '' });
  const [busy, setBusy] = useState(false);

  const send = async (method: 'POST' | 'PATCH', body: unknown, done: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/sales/neighbourhoods', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save.');
      addToast({ type: 'success', title: done });
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      return true;
    } catch (e) {
      addToast({ type: 'error', title: 'Not saved', message: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const ok = await send('POST', { territory_id: form.territory_id, name: form.name, zips: zipList(form.zips), notes: form.notes || null }, 'Area added.');
    if (ok) setForm({ territory_id: form.territory_id, name: '', zips: '', notes: '' });
  };

  if (isLoading || !data) return <p style={salesSmall}>Loading the areas…</p>;
  return (
    <>
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <h2 style={{ color: '#ffffff', fontSize: '18px', margin: '0 0 4px' }}>Neighbourhoods</h2>
      <p style={{ ...salesSmall, marginBottom: '12px' }}>Areas inside a territory for the daily plan. Each ZIP must belong to the territory.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
        <select aria-label="Territory" style={salesInput} value={form.territory_id} onChange={(e) => setForm({ ...form, territory_id: e.target.value })}>
          <option value="">Territory</option>
          {data.territories.map((t) => <option key={t.id} value={t.id}>{t.id} {t.name}</option>)}
        </select>
        <input aria-label="Area name" placeholder="Area name" style={{ ...salesInput, width: '220px' }} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input aria-label="ZIPs" placeholder="ZIPs, e.g. 75093 75024" style={{ ...salesInput, width: '200px' }} value={form.zips} onChange={(e) => setForm({ ...form, zips: e.target.value })} />
        <input aria-label="Notes" placeholder="Streets, complexes, gate notes" style={{ ...salesInput, flex: '1 1 220px' }} maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        <Button size="sm" onClick={add} disabled={busy || !form.territory_id || form.name.trim().length < 2}>Add area</Button>
      </div>
      {data.neighbourhoods.length === 0 ? (
        <p style={salesSmall}>No areas yet. Without one, an associate can still be planned for a whole territory.</p>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {['Territory', 'Area', 'ZIPs', 'Doors', 'Notes', ''].map((h) => (
                <th key={h} style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.neighbourhoods.map((n) => (
              <tr key={n.id} style={{ opacity: n.active ? 1 : 0.55 }}>
                <td style={salesCell}>{n.territory_id}</td>
                <td style={salesCell}>{n.name}</td>
                <td style={salesCell}>{n.zips.join(', ') || 'Any'}</td>
                <td style={salesCell}>
                  {doorCounts?.areas[n.id] ? `${doorCounts.areas[n.id].doors.toLocaleString('en-US')}${doorCounts.areas[n.id].blocks ? ` in ${doorCounts.areas[n.id].blocks} block${doorCounts.areas[n.id].blocks === 1 ? '' : 's'}` : ''}` : 'None'}
                </td>
                <td style={salesCell}>{n.notes}</td>
                <td style={salesCell}>
                  <Button size="sm" variant="ghostLight" disabled={busy} onClick={() => send('PATCH', { id: n.id, active: !n.active }, n.active ? 'Area switched off.' : 'Area switched on.')}>
                    {n.active ? 'Switch off' : 'Switch on'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
    <DoorListImport territories={data.territories} />
    </>
  );
}
