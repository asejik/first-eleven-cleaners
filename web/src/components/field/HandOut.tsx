'use client';

import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDoNotKnock } from '@/hooks/useDoNotKnock';
import type { FieldQueue, QueueState } from '@/lib/field-queue';
import { MAX_HAND_OUT, STARTER_BAG_ID, waitingHandOuts } from '@/lib/sales-materials';
import styles from './field.module.css';

/**
 * Starter bag (docs/phase-2/screens.md, AT-6): hand out a bag or a printed piece to one of the
 * associate's prospects or to an address. It goes through the weak-signal queue, and "on hand"
 * counts what's still waiting. A do-not-knock address is blocked, as on Record a visit.
 */
export interface FieldMaterial {
  id: string;
  name: string;
  on_hand: number;
}
export interface HandOutProspect {
  id: string;
  full_name: string;
  street: string | null;
  unit: string | null;
  zip: string | null;
}

export function HandOut({ queue, state, materials, prospect: from }: { queue: FieldQueue | null; state: QueueState; materials: FieldMaterial[]; prospect: HandOutProspect | null }) {
  const [materialId, setMaterialId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [who, setWho] = useState(from?.id ?? '');
  const [street, setStreet] = useState('');
  const [unit, setUnit] = useState('');
  const [zip, setZip] = useState('');
  const [last, setLast] = useState('');
  // A second tap within a few seconds is the same hand-out. The number isn't part of the key:
  // it's back to 1 by the second tap.
  const lastTap = useRef({ key: '', at: 0 });

  const { data, isError } = useQuery<{ prospects: Array<HandOutProspect & { do_not_contact?: boolean }>; limited: boolean }>({
    queryKey: ['field', 'prospects', ''],
    queryFn: async () => {
      const res = await fetch('/api/field/prospects', { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not load your prospects.');
      return res.json();
    },
  });
  const stopping = new Set(state.items.filter((i) => i.kind === 'prospect_action' && i.payload.action === 'do_not_contact').map((i) => i.payload.prospect_id));
  const stopped = (id: string) => stopping.has(id) || Boolean(data?.prospects.find((p) => p.id === id)?.do_not_contact);
  const listed = (data?.prospects ?? []).filter((p) => !stopped(p.id));
  // The one it was opened from is always there, even with no signal or past the newest 200
  const prospects = from && !stopped(from.id) && !listed.some((p) => p.id === from.id) ? [from, ...listed] : listed;
  const prospect = who ? prospects.find((p) => p.id === who) : undefined;

  const item = materials.find((m) => m.id === materialId) ?? materials.find((m) => m.id === STARTER_BAG_ID) ?? materials[0];
  const count = Number(quantity);
  const countOk = Number.isInteger(count) && count >= 1 && count <= MAX_HAND_OUT;
  const place = who
    ? { street: prospect?.street ?? '', unit: prospect?.unit ?? '', zip: prospect?.zip ?? '' }
    : { street, unit, zip: zip.replace(/\D/g, '').slice(0, 5) };
  const { ready, checking, doNotKnock, unknown } = useDoNotKnock(place);
  const canSave = Boolean(queue && item && countOk && !checking && !doNotKnock && (who ? prospect : ready));

  const save = async (tappedAt: number) => {
    if (!queue || !item || !canSave) return;
    const key = JSON.stringify([item.id, who, place]);
    if (lastTap.current.key === key && tappedAt - lastTap.current.at < 4_000) return;
    lastTap.current = { key, at: tappedAt };
    const to = prospect?.full_name ?? [street.trim(), unit.trim()].filter(Boolean).join(', ');
    const label = `${to}: ${count > 1 ? `${count} × ` : ''}${item.name}`;
    const now = new Date().toISOString();
    setUnit('');
    setQuantity('1');
    setLast(`Handed out: ${label}`);
    await queue.add({
      client_id: crypto.randomUUID(),
      kind: 'hand_out',
      label,
      payload: {
        material_id: item.id,
        quantity: count,
        ...(who ? { prospect_id: who } : { street: street.trim(), unit: unit.trim() || null, zip: place.zip }),
        recorded_at: now,
      },
      queued_at: now,
    });
  };

  return (
    <section className={styles.card} aria-labelledby="hand-out">
      <h2 id="hand-out">Starter bag</h2>
      {!item ? (
        <p className={styles.muted}>No items to hand out yet. Your manager adds them.</p>
      ) : (
        <>
          <div className={styles.twoFields}>
            <label className={styles.field}>
              Item
              <select className={styles.input} value={item.id} onChange={(e) => setMaterialId(e.target.value)}>
                {materials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              How many
              <input className={styles.input} type="number" inputMode="numeric" min={1} max={MAX_HAND_OUT} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </label>
          </div>
          <p className={styles.muted}>On hand: {item.on_hand - waitingHandOuts(state.items, item.id)}</p>
          <label className={styles.field}>
            Who for
            <select className={styles.input} value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">An address</option>
              {who && !prospect && <option value={who}>Do not contact</option>}
              {prospects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name}
                </option>
              ))}
            </select>
          </label>
          {who && !prospect && <p className={styles.stop}>Do not contact</p>}
          {isError && <p className={styles.muted}>Couldn’t load your prospects. Use the address instead.</p>}
          {data?.limited && <p className={styles.muted}>Showing your newest 200. For an older one, open them in Prospects.</p>}
          {!who && (
            <div className={styles.fields}>
              <label className={styles.field}>
                House number and street
                <input className={styles.input} value={street} onChange={(e) => setStreet(e.target.value)} autoComplete="off" maxLength={200} placeholder="1234 Elm St" />
              </label>
              <label className={styles.field}>
                Unit
                <input className={styles.input} value={unit} onChange={(e) => setUnit(e.target.value)} autoComplete="off" maxLength={40} />
              </label>
              <label className={styles.field}>
                ZIP
                <input className={styles.input} value={zip} onChange={(e) => setZip(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={5} />
              </label>
            </div>
          )}
          {doNotKnock && (
            <p className={styles.stop} role="alert">
              Do not knock
            </p>
          )}
          {checking && <p className={styles.muted}>Checking this address…</p>}
          {unknown && <p className={styles.muted}>Couldn’t check the do-not-knock list (weak signal). Knock only if you’re sure.</p>}
          <button type="button" className={styles.bigButton} disabled={!canSave} onClick={(e) => void save(e.timeStamp)}>
            Hand out
          </button>
          {last && (
            <p className={styles.saved} role="status">
              {last}
            </p>
          )}
        </>
      )}
    </section>
  );
}
