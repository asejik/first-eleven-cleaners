'use client';

import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDoNotKnock } from '@/hooks/useDoNotKnock';
import type { FieldQueue, QueueState } from '@/lib/field-queue';
import { VISIT_OUTCOMES, outcomeLabel, type VisitOutcome } from '@/lib/sales-visits';
import { countToDo, doorKeyOf, doorLabel, groupDoors, isToDo, localVisitFrom, searchDoors, withLocalVisits, type LocalVisit, type WalkDoor, type WalkList as WalkListData } from '@/lib/walk-list';
import { formatDeliveryDate } from '@/lib/order-progress';
import { texasDate } from '@/lib/texas-time';
import { blocksLabel } from '@/lib/week-plan';
import type { ProspectStart } from './NewProspect';
import styles from './field.module.css';

/**
 * Walk list (client 2027-01-01): today's doors, so a visit is two taps: the address, then what
 * happened. Visits go into the same weak-signal queue as Record a visit. The list is kept on the
 * phone for the day, so it still opens with no signal, and what was tapped shows at once. "Add a
 * door" is for an address that isn't on the list: it's recorded, and joins the list for the next
 * person. Doors on the do-not-knock list are marked and can't be recorded.
 */
const PROSPECT_OUTCOMES: VisitOutcome[] = ['interested', 'callback', 'booked'];
const SHOWN = 200;
const cacheKey = (userId: string) => `fe_walk_list:${userId}`;

function readCache(userId: string, date: string): WalkListData | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(cacheKey(userId)) || 'null') as WalkListData | null;
    return saved && saved.date === date && Array.isArray(saved.areas) ? saved : null;
  } catch {
    return null;
  }
}

function writeCache(userId: string, data: WalkListData) {
  try {
    window.localStorage.setItem(cacheKey(userId), JSON.stringify({ date: data.date, areas: data.areas }));
  } catch {
    // No room on the phone: the list still works while there's signal
  }
}

function Outcomes({ disabled, confirmDnk, onTap }: { disabled: boolean; confirmDnk: boolean; onTap: (o: VisitOutcome, at: number) => void }) {
  return (
    <div className={styles.outcomes} role="group" aria-label="Outcome">
      {VISIT_OUTCOMES.map((o) => {
        const dnk = o.key === 'do_not_knock';
        return (
          <button key={o.key} type="button" className={`${styles.outcome} ${dnk ? styles.outcomeDanger : ''} ${dnk && confirmDnk ? styles.outcomeConfirm : ''}`} disabled={disabled} onClick={(e) => onTap(o.key, e.timeStamp)}>
            {dnk && confirmDnk ? 'Tap again to confirm' : o.label}
          </button>
        );
      })}
    </div>
  );
}

interface Props {
  queue: FieldQueue | null;
  state: QueueState;
  userId: string;
  hasStarterBag: boolean;
  onProspect: (start: ProspectStart) => void;
  onTyped: () => void;
}

export function WalkList({ queue, state, userId, hasStarterBag, onProspect, onTyped }: Props) {
  const today = texasDate();
  const queryClient = useQueryClient();
  const list = useQuery<WalkListData & { offline?: boolean }>({
    queryKey: ['field', 'walk-list', userId],
    queryFn: async () => {
      try {
        const res = await fetch('/api/field/walk-list', { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
        // Signed out, or the sales tools closed: not a signal problem, so no list from earlier
        if (res.status < 500 && !res.ok) return { date: texasDate(), areas: [] };
        if (!res.ok) throw new Error('Could not load');
        const data = (await res.json()) as WalkListData;
        writeCache(userId, data);
        return data;
      } catch {
        // No signal: the list loaded earlier today
        const saved = readCache(userId, texasDate());
        if (saved) return { ...saved, offline: true };
        throw new Error('Could not load your walk list. Check your signal and try again.');
      }
    },
    networkMode: 'always',
    retry: false,
    staleTime: 60_000,
  });

  const [areaId, setAreaId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [openId, setOpenId] = useState('');
  const [search, setSearch] = useState('');
  const [toDoOnly, setToDoOnly] = useState(false);
  const [notes, setNotes] = useState('');
  const [bag, setBag] = useState(false);
  const [confirmDnk, setConfirmDnk] = useState(false);
  const [adding, setAdding] = useState(false);
  const [add, setAdd] = useState({ street: '', unit: '', zip: '' });
  const [last, setLast] = useState('');
  const [prospectStart, setProspectStart] = useState<ProspectStart | null>(null);
  // Tapped in this sitting: shown until the server's list has them
  const [done, setDone] = useState<LocalVisit[]>([]);
  const lastTap = useRef({ address: '', at: 0 });

  const areas = useMemo(() => list.data?.areas ?? [], [list.data]);
  const area = areas.find((a) => a.id === areaId) ?? areas[0];
  const doors = useMemo(() => {
    if (!area) return [];
    const waiting = state.items.map((i) => localVisitFrom(i, texasDate, today)).filter((v): v is LocalVisit => v !== null);
    return withLocalVisits(area, [...done, ...waiting]);
  }, [area, done, state.items, today]);
  const groups = useMemo(() => groupDoors(doors), [doors]);
  const group = groups.find((g) => g.id === groupId) ?? groups[0];
  const searching = search.trim().length > 0;
  const shown = (searching ? searchDoors(doors, search) : group?.doors ?? []).filter((d) => !toDoOnly || isToDo(d, today) || d.id === openId);

  // A ZIP picked for another area never carries over
  const addZip = area && area.zips.length > 0 ? (area.zips.includes(add.zip) ? add.zip : area.zips[0]) : add.zip;
  const addCheck = useDoNotKnock({ street: adding ? add.street : '', unit: add.unit, zip: addZip.replace(/\D/g, '').slice(0, 5) });
  const addKey = addCheck.ready ? doorKeyOf({ street: add.street, unit: add.unit, zip: addZip }) : '';
  const onList = addKey ? doors.find((d) => doorKeyOf(d) === addKey) : undefined;

  const openDoor = (id: string) => {
    setOpenId((was) => (was === id ? '' : id));
    setNotes('');
    setBag(false);
    setConfirmDnk(false);
    setAdding(false);
  };

  const record = async (where: { street: string; unit: string | null; zip: string }, outcome: VisitOutcome, tappedAt: number, addTo?: { neighbourhood_id: string; block: number | null }) => {
    if (!queue) return;
    if (outcome === 'do_not_knock' && !confirmDnk) {
      setConfirmDnk(true);
      return;
    }
    const address = doorKeyOf(where);
    if (lastTap.current.address === address && tappedAt - lastTap.current.at < 4_000) return;
    lastTap.current = { address, at: tappedAt };
    const gaveBag = hasStarterBag && bag;
    const now = new Date().toISOString();
    const item = {
      client_id: crypto.randomUUID(),
      kind: 'visit' as const,
      label: `${doorLabel(where)}: ${outcomeLabel(outcome)}${gaveBag ? ', starter bag' : ''}`,
      payload: { street: where.street, unit: where.unit || null, zip: where.zip, outcome, notes: notes.trim() || null, starter_bag: gaveBag, recorded_at: now, ...(addTo ? { door: addTo } : {}) },
      queued_at: now,
    };
    const visit: LocalVisit = { street: where.street, unit: where.unit, zip: where.zip, outcome, date: texasDate(now), add: addTo };
    setDone((d) => [...d, visit]);
    // Into the list kept on the phone too, so it's still marked after leaving this tab or losing signal
    queryClient.setQueryData<WalkListData & { offline?: boolean }>(['field', 'walk-list', userId], (was) => {
      if (!was) return was;
      const next = { ...was, areas: was.areas.map((a) => ({ ...a, doors: withLocalVisits(a, [visit]) })) };
      writeCache(userId, next);
      return next;
    });
    setProspectStart(PROSPECT_OUTCOMES.includes(outcome) ? { visitClientId: item.client_id, street: where.street, unit: where.unit ?? '', zip: where.zip } : null);
    setLast(`Recorded: ${item.label}`);
    setOpenId('');
    setNotes('');
    setBag(false);
    setConfirmDnk(false);
    if (addTo) {
      setAdding(false);
      setAdd((a) => ({ street: '', unit: '', zip: a.zip }));
    }
    await queue.add(item);
  };

  const extras = (
    <>
      <details className={styles.visitNote}>
        <summary>Add a note first (optional)</summary>
        <label className={styles.field}>
          Notes
          <textarea className={`${styles.input} ${styles.textarea}`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="For the service only, e.g. gate code needed. Nothing personal or sensitive." />
        </label>
      </details>
      {hasStarterBag && (
        <label className={styles.check}>
          <input type="checkbox" checked={bag} onChange={(e) => setBag(e.target.checked)} />
          Handed out a starter bag
        </label>
      )}
    </>
  );

  if (list.isLoading) return <section className={styles.card}><p className={styles.muted}>Loading your walk list…</p></section>;
  if (list.error || !list.data) {
    return (
      <section className={styles.card} aria-labelledby="walk-list">
        <h2 id="walk-list">Walk list</h2>
        <p className={styles.muted} role="alert">{(list.error as Error)?.message}</p>
        <button type="button" className={styles.secondaryButton} onClick={onTyped}>Record a visit by typing the address</button>
      </section>
    );
  }
  if (!area) {
    return (
      <section className={styles.card} aria-labelledby="walk-list">
        <h2 id="walk-list">Walk list</h2>
        <p className={styles.muted}>No area with a door list is planned for you today. You can still record visits by typing the address.</p>
        <button type="button" className={styles.secondaryButton} onClick={onTyped}>Record a visit</button>
      </section>
    );
  }

  const toDo = countToDo(doors, today);
  const status = (d: WalkDoor) => (d.dnk ? 'Do not knock' : d.last ? `${outcomeLabel(d.last.outcome)}, ${d.last.date === today ? 'today' : formatDeliveryDate(d.last.date)}` : '');
  return (
    <section className={styles.card} aria-labelledby="walk-list">
      <h2 id="walk-list">Walk list: {area.name}{area.blocks?.length ? `, ${blocksLabel(area.blocks)}` : ''}</h2>
      <p className={styles.muted}>
        {doors.length} door{doors.length === 1 ? '' : 's'}, {toDo} still to do.{list.data.offline ? ' No signal: showing the list loaded earlier today.' : ''}
      </p>
      {areas.length > 1 && (
        <label className={styles.field}>
          Area
          <select className={styles.input} value={area.id} onChange={(e) => { setAreaId(e.target.value); setGroupId(''); setOpenId(''); }}>
            {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      {doors.length === 0 && <p className={styles.muted}>No doors are loaded for this area yet. Add them as you go, or record visits by typing the address.</p>}
      {doors.length > 0 && (
        <>
          <div className={styles.twoFields}>
            <label className={styles.field}>
              {groups[0]?.id.startsWith('s:') ? 'Street' : 'Block'}
              <select className={styles.input} value={group?.id ?? ''} disabled={searching} onChange={(e) => { setGroupId(e.target.value); setOpenId(''); }}>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.label} ({countToDo(g.doors, today)} of {g.doors.length} to do)</option>)}
              </select>
            </label>
            <label className={styles.field}>
              Find a door
              <input className={styles.input} value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" maxLength={80} placeholder="Number, street or business" />
            </label>
          </div>
          <label className={styles.check}>
            <input type="checkbox" checked={toDoOnly} onChange={(e) => setToDoOnly(e.target.checked)} />
            Show only doors still to do
          </label>
        </>
      )}
      {last && <p className={styles.saved} role="status">{last}</p>}
      {prospectStart && (
        <button type="button" className={styles.secondaryButton} onClick={() => onProspect(prospectStart)}>Add them as a prospect</button>
      )}
      <ul className={styles.doorList} aria-label="Doors">
        {shown.slice(0, SHOWN).map((d) => {
          const open = d.id === openId;
          const note = status(d);
          return (
            <li key={d.id}>
              <button type="button" className={`${styles.door} ${d.dnk ? styles.doorStop : !isToDo(d, today) ? styles.doorDone : ''}`} aria-expanded={open} onClick={() => openDoor(d.id)}>
                <span className={styles.doorAddress}>{doorLabel(d)}</span>
                {d.business_name && <span className={styles.doorSub}>{d.business_name}</span>}
                {note && <span className={styles.doorSub}>{note}</span>}
              </button>
              {open && (
                <div className={styles.doorPanel}>
                  {d.dnk ? (
                    <p className={styles.stop} role="alert">Do not knock</p>
                  ) : (
                    <>
                      <Outcomes disabled={!queue} confirmDnk={confirmDnk} onTap={(o, at) => void record(d, o, at)} />
                      {extras}
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {doors.length > 0 && shown.length === 0 && <p className={styles.muted}>{searching ? 'No door matches.' : 'Every door here is done.'}</p>}
      {shown.length > SHOWN && <p className={styles.muted}>Showing the first {SHOWN}. Use “Find a door” to narrow it.</p>}
      {!adding ? (
        <button type="button" className={styles.secondaryButton} onClick={() => { setAdding(true); setOpenId(''); setNotes(''); setBag(false); setConfirmDnk(false); }}>Add a door</button>
      ) : (
        <div className={styles.doorPanel}>
          <h3 className={styles.groupTitle}>Add a door{group && !group.id.startsWith('s:') && group.id !== 'none' ? ` to ${group.label}` : ''}</h3>
          <div className={styles.fields}>
            <label className={styles.field}>
              House number and street
              <input className={styles.input} value={add.street} onChange={(e) => { setAdd({ ...add, street: e.target.value }); setConfirmDnk(false); }} autoComplete="off" maxLength={200} placeholder="1234 Elm St" />
            </label>
            <label className={styles.field}>
              Unit
              <input className={styles.input} value={add.unit} onChange={(e) => { setAdd({ ...add, unit: e.target.value }); setConfirmDnk(false); }} autoComplete="off" maxLength={40} />
            </label>
            <label className={styles.field}>
              ZIP
              {area.zips.length > 0 ? (
                <select className={styles.input} value={addZip} onChange={(e) => setAdd({ ...add, zip: e.target.value })}>
                  {area.zips.map((z) => <option key={z} value={z}>{z}</option>)}
                </select>
              ) : (
                <input className={styles.input} value={add.zip} onChange={(e) => setAdd({ ...add, zip: e.target.value })} inputMode="numeric" autoComplete="off" maxLength={5} />
              )}
            </label>
          </div>
          {onList ? (
            <p className={styles.muted}>This address is already on the list{onList.last ? ` (${status(onList)})` : ''}. Use “Find a door”.</p>
          ) : addCheck.doNotKnock ? (
            <p className={styles.stop} role="alert">Do not knock</p>
          ) : (
            <>
              {addCheck.checking && <p className={styles.muted}>Checking this address…</p>}
              {addCheck.unknown && <p className={styles.muted}>Couldn’t check the do-not-knock list (weak signal). Knock only if you’re sure.</p>}
              <Outcomes
                disabled={!queue || !addCheck.ready || addCheck.checking}
                confirmDnk={confirmDnk}
                onTap={(o, at) => void record({ street: add.street.trim(), unit: add.unit.trim() || null, zip: addZip.replace(/\D/g, '').slice(0, 5) }, o, at, { neighbourhood_id: area.id, block: group && /^b\d+$/.test(group.id) ? Number(group.id.slice(1)) : null })}
              />
              {extras}
            </>
          )}
          <button type="button" className={styles.linkButton} onClick={() => setAdding(false)}>Cancel</button>
        </div>
      )}
    </section>
  );
}
