'use client';

import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { stockFlag } from '@/lib/sales-materials';
import { dayLabel, salesCell, salesInput, salesSmall, shiftDay } from './AssignmentsPlanner';

/**
 * Materials (docs/phase-2/screens.md, AT-6): the items, each associate's stock with "Give" and
 * "Take back", and a week's hand-outs: who, what, where and when, with totals by associate and area.
 */
interface Material {
  id: string;
  name: string;
  unit_cost: number | null;
  active: boolean;
}
interface Total {
  key: string;
  name: string;
  items: Record<string, number>;
}
interface Data {
  week: string;
  weekEnd: string;
  thisWeek: string;
  materials: Material[];
  associates: { id: string; name: string }[];
  stock: { associate_id: string; material_id: string; name: string; given: number; handed_out: number; returned: number; on_hand: number }[];
  byAssociate: Total[];
  byArea: Total[];
  handOuts: { id: string; material_id: string; quantity: number; associate_name: string; prospect_name: string | null; address: string; recorded_at: string; is_test: boolean }[];
  limited: boolean;
}

const card = { background: '#0d1527', borderColor: '#1e293b' };
const heading = { color: '#ffffff', fontSize: '18px', margin: '0 0 4px' };
const time = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
/** "" is "not set"; undefined when it isn't an amount */
const parseCost = (text: string): number | null | undefined => {
  const t = text.trim().replace(/^\$/, '');
  if (!t) return null;
  return /^\d{1,4}(\.\d{1,2})?$/.test(t) ? Number(t) : undefined;
};

function Table({ heads, children }: { heads: string[]; children: React.ReactNode }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            {heads.map((h, i) => (
              <th key={`${h}${i}`} style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function ItemRow({ item, held, busy, save }: { item: Material; held: number; busy: boolean; save: (body: Record<string, unknown>, done: string) => Promise<boolean> }) {
  const [name, setName] = useState(item.name);
  const [cost, setCost] = useState(item.unit_cost == null ? '' : String(item.unit_cost));
  const unitCost = parseCost(cost);
  const changed = name.trim() !== item.name || unitCost !== item.unit_cost;
  return (
    <tr style={{ opacity: item.active ? 1 : 0.55 }}>
      <td style={salesCell}>
        <input aria-label={`Name of ${item.name}`} style={{ ...salesInput, width: '200px' }} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </td>
      <td style={salesCell}>
        <input aria-label={`Cost of ${item.name}`} placeholder="Not set" inputMode="decimal" style={{ ...salesInput, width: '90px' }} value={cost} onChange={(e) => setCost(e.target.value)} />
      </td>
      <td style={salesCell}>{held}</td>
      <td style={salesCell}>
        <Button size="sm" disabled={busy || !changed || name.trim().length < 2 || unitCost === undefined} onClick={() => void save({ action: 'update_item', id: item.id, name: name.trim(), unit_cost: unitCost }, 'Item saved.')}>
          Save
        </Button>{' '}
        <Button size="sm" variant="ghostLight" disabled={busy} onClick={() => void save({ action: 'update_item', id: item.id, active: !item.active }, item.active ? 'Item switched off.' : 'Item switched on.')}>
          {item.active ? 'Switch off' : 'Switch on'}
        </Button>
      </td>
    </tr>
  );
}

export function MaterialsPanel() {
  const addToast = useUIStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const [week, setWeek] = useState('');
  const [busy, setBusy] = useState(false);
  const [newItem, setNewItem] = useState({ name: '', cost: '' });
  const [move, setMove] = useState({ associate_id: '', material_id: '', quantity: '' });
  // Kept until the server answers, so pressing again after a lost reply can't count twice
  const pending = useRef<{ key: string; client_id: string } | null>(null);
  const { data, isLoading, error } = useQuery<Data>({
    queryKey: ['sales', 'materials', week],
    queryFn: async () => {
      const res = await fetch(`/api/sales/materials${week ? `?week=${week}` : ''}`);
      if (!res.ok) throw new Error('Could not load the materials.');
      return res.json();
    },
    placeholderData: (previous) => previous,
  });

  const save = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/sales/materials', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save.');
      addToast({ type: 'success', title: done });
      await queryClient.invalidateQueries({ queryKey: ['sales', 'materials'] });
      return true;
    } catch (e) {
      addToast({ type: 'error', title: 'Not saved', message: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <p style={salesSmall}>Loading the materials…</p>;
  if (!data) {
    return (
      <p style={salesSmall} role="alert">
        {(error as Error)?.message}
      </p>
    );
  }

  const itemName = (id: string) => data.materials.find((m) => m.id === id)?.name ?? 'Item';
  const active = data.materials.filter((m) => m.active);
  const materialId = move.material_id || active[0]?.id || '';
  const quantity = /^\d{1,4}$/.test(move.quantity.trim()) ? Number(move.quantity) : 0;
  // Everyone who can be given stock, and anyone who still holds some
  const people = [...data.associates];
  for (const s of data.stock) if (!people.some((p) => p.id === s.associate_id)) people.push({ id: s.associate_id, name: s.name });

  const moveStock = async (action: 'give' | 'take_back') => {
    const body = { action, associate_id: move.associate_id, material_id: materialId, quantity };
    const key = JSON.stringify(body);
    if (pending.current?.key !== key) pending.current = { key, client_id: crypto.randomUUID() };
    const ok = await save({ ...body, client_id: pending.current.client_id }, action === 'give' ? 'Stock given.' : 'Stock taken back.');
    if (ok) {
      pending.current = null;
      setMove({ ...move, quantity: '' });
    }
  };
  const canMove = !busy && Boolean(move.associate_id && materialId) && quantity >= 1 && quantity <= 1000;
  const newCost = parseCost(newItem.cost);
  const counts = (t: Total) => Object.entries(t.items).map(([id, n]) => `${itemName(id)}: ${n}`).join(', ');

  return (
    <>
      <Card variant="bordered" padding="lg" style={card}>
        <h2 style={heading}>Stock</h2>
        <p style={{ ...salesSmall, marginBottom: '12px' }}>What each associate is holding. It goes down when they hand something out.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
          <select aria-label="Associate" style={salesInput} value={move.associate_id} onChange={(e) => setMove({ ...move, associate_id: e.target.value })}>
            <option value="">Associate</option>
            {people.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select aria-label="Item" style={salesInput} value={materialId} onChange={(e) => setMove({ ...move, material_id: e.target.value })}>
            {data.materials.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.active ? '' : ' (off)'}
              </option>
            ))}
          </select>
          <input aria-label="How many" placeholder="How many" inputMode="numeric" style={{ ...salesInput, width: '100px' }} value={move.quantity} onChange={(e) => setMove({ ...move, quantity: e.target.value })} />
          <Button size="sm" disabled={!canMove} onClick={() => void moveStock('give')}>
            Give
          </Button>
          <Button size="sm" variant="ghostLight" disabled={!canMove} onClick={() => void moveStock('take_back')}>
            Take back
          </Button>
        </div>
        {data.stock.length === 0 ? (
          <p style={salesSmall}>No stock given yet.</p>
        ) : (
          <Table heads={['Associate', 'Item', 'Given', 'Handed out', 'Taken back', 'On hand', '']}>
            {data.stock.map((s) => {
              const flag = stockFlag(s.on_hand);
              return (
                <tr key={`${s.associate_id}:${s.material_id}`}>
                  <td style={salesCell}>{s.name}</td>
                  <td style={salesCell}>{itemName(s.material_id)}</td>
                  <td style={salesCell}>{s.given}</td>
                  <td style={salesCell}>{s.handed_out}</td>
                  <td style={salesCell}>{s.returned}</td>
                  <td style={{ ...salesCell, fontWeight: 700 }}>{s.on_hand}</td>
                  <td style={{ ...salesCell, color: flag === 'off' ? '#fca5a5' : '#fcd34d' }}>{flag === 'off' ? 'Count is off' : flag === 'low' ? 'Low' : ''}</td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <Card variant="bordered" padding="lg" style={card}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: '12px' }}>
          <h2 style={{ ...heading, margin: 0, flex: '1 1 auto' }}>
            Handed out, {dayLabel(data.week)} to {dayLabel(data.weekEnd)}
          </h2>
          <Button size="sm" variant="ghostLight" onClick={() => setWeek(shiftDay(data.week, -7))}>
            Week before
          </Button>
          <Button size="sm" variant="ghostLight" disabled={data.week >= data.thisWeek} onClick={() => setWeek(shiftDay(data.week, 7))}>
            Week after
          </Button>
        </div>
        {data.handOuts.length === 0 ? (
          <p style={salesSmall}>Nothing handed out this week.</p>
        ) : (
          <div style={{ display: 'grid', gap: '16px' }}>
            <Table heads={['Associate', 'Handed out']}>
              {data.byAssociate.map((t) => (
                <tr key={t.key}>
                  <td style={salesCell}>{t.name}</td>
                  <td style={salesCell}>{counts(t)}</td>
                </tr>
              ))}
            </Table>
            <Table heads={['Area', 'Handed out']}>
              {data.byArea.map((t) => (
                <tr key={t.key}>
                  <td style={salesCell}>{t.name}</td>
                  <td style={salesCell}>{counts(t)}</td>
                </tr>
              ))}
            </Table>
            <Table heads={['When', 'Associate', 'What', 'Where']}>
              {data.handOuts.map((h) => (
                <tr key={h.id}>
                  <td style={salesCell}>{time(h.recorded_at)}</td>
                  <td style={salesCell}>{h.associate_name}</td>
                  <td style={salesCell}>
                    {h.quantity > 1 ? `${h.quantity} × ` : ''}
                    {itemName(h.material_id)}
                    {h.is_test ? ' (test)' : ''}
                  </td>
                  <td style={salesCell}>{[h.prospect_name, h.address].filter(Boolean).join(', ') || 'Not known'}</td>
                </tr>
              ))}
            </Table>
            {data.limited && <p style={salesSmall}>Showing the newest 200. The totals count them all.</p>}
          </div>
        )}
      </Card>

      <Card variant="bordered" padding="lg" style={card}>
        <h2 style={heading}>Items</h2>
        <p style={{ ...salesSmall, marginBottom: '12px' }}>What associates can hand out. Only managers see the cost of each one.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
          <input aria-label="New item name" placeholder="Name, e.g. Door hanger" style={{ ...salesInput, width: '220px' }} maxLength={120} value={newItem.name} onChange={(e) => setNewItem({ ...newItem, name: e.target.value })} />
          <input aria-label="New item cost" placeholder="Cost (optional)" inputMode="decimal" style={{ ...salesInput, width: '120px' }} value={newItem.cost} onChange={(e) => setNewItem({ ...newItem, cost: e.target.value })} />
          <Button
            size="sm"
            disabled={busy || newItem.name.trim().length < 2 || newCost === undefined}
            onClick={async () => {
              if (await save({ action: 'add_item', name: newItem.name.trim(), unit_cost: newCost }, 'Item added.')) setNewItem({ name: '', cost: '' });
            }}
          >
            Add item
          </Button>
        </div>
        <Table heads={['Item', 'Cost each ($)', 'On hand with the team', '']}>
          {data.materials.map((m) => (
            <ItemRow key={`${m.id}:${m.name}:${m.unit_cost}`} item={m} held={data.stock.filter((s) => s.material_id === m.id).reduce((n, s) => n + s.on_hand, 0)} busy={busy} save={save} />
          ))}
        </Table>
      </Card>
    </>
  );
}
