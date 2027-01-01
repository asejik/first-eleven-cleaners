'use client';

import { useRef, useState } from 'react';
import { useAddressCoverage, useCoverage } from '@/hooks/useCoverage';
import { useDoNotKnock } from '@/hooks/useDoNotKnock';
import type { FieldQueue } from '@/lib/field-queue';
import { VISIT_OUTCOMES, type VisitOutcome } from '@/lib/sales-visits';
import type { ProspectStart } from './NewProspect';
import styles from './field.module.css';

/**
 * Record a visit (docs/phase-2/screens.md, AT-2, AT-5): the address, then one tap for the
 * outcome ("Do not knock again" asks for a second tap). The visit goes into the weak-signal
 * queue, so it's kept on the phone until the server has it. The street and ZIP stay filled in
 * for the next door, also after leaving this tab or reopening the app (client 2027-01-01); the
 * house number is the part that changes. The outcome buttons sit right under the address, so
 * there is no scrolling at the door: the note is folded away until it's wanted. After "Interested", "Call back
 * later" or "Booked now", the associate can add the person as a prospect, with the address and
 * the visit filled in. "Handed out a starter bag" goes with the visit (AT-6), so neither can be
 * sent without the other.
 */
const PROSPECT_OUTCOMES: VisitOutcome[] = ['interested', 'callback', 'booked'];

// The last door recorded on this phone: only the street and ZIP, no outcome and no person
const LAST_DOOR_KEY = 'fe_field_last_door';
function lastDoor(): { street: string; zip: string } {
  try {
    const saved = JSON.parse((typeof window !== 'undefined' && window.localStorage.getItem(LAST_DOOR_KEY)) || '{}');
    return { street: typeof saved.street === 'string' ? saved.street.slice(0, 200) : '', zip: typeof saved.zip === 'string' ? saved.zip.slice(0, 5) : '' };
  } catch {
    return { street: '', zip: '' };
  }
}
function keepLastDoor(street: string, zip: string) {
  try {
    window.localStorage.setItem(LAST_DOOR_KEY, JSON.stringify({ street, zip }));
  } catch {
    // Storage is full or switched off: the fields simply start empty next time
  }
}

export function RecordVisit({ queue, hasStarterBag, onProspect }: { queue: FieldQueue | null; hasStarterBag: boolean; onProspect: (start: ProspectStart) => void }) {
  const coverage = useCoverage();
  const [street, setStreetValue] = useState(() => lastDoor().street);
  const [unit, setUnitValue] = useState('');
  const [zip, setZipValue] = useState(() => lastDoor().zip);
  const [notes, setNotes] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [bag, setBag] = useState(false);
  const [confirmDnk, setConfirmDnk] = useState(false);
  const [last, setLast] = useState('');
  const [prospectStart, setProspectStart] = useState<ProspectStart | null>(null);
  // The address and time of the last tap: a second tap on the same door within a few seconds is ignored
  const lastTap = useRef({ address: '', at: 0 });

  // A new address starts fresh: the bag is ticked, and "Do not knock again" confirmed, at this door
  const setStreet = (v: string) => {
    setStreetValue(v);
    setBag(false);
    setConfirmDnk(false);
  };
  const setUnit = (v: string) => {
    setUnitValue(v);
    setBag(false);
    setConfirmDnk(false);
  };
  const setZip = (v: string) => {
    setZipValue(v);
    setBag(false);
    setConfirmDnk(false);
  };

  const zip5 = zip.replace(/\D/g, '').slice(0, 5);
  const { resolution } = useAddressCoverage({ street, zip: zip5 }, coverage);
  const { ready, address, checking, doNotKnock, unknown } = useDoNotKnock({ street, unit, zip: zip5 });

  const record = async (outcome: VisitOutcome, tappedAt: number) => {
    if (!queue || !ready || checking) return;
    if (outcome === 'do_not_knock' && !confirmDnk) {
      setConfirmDnk(true);
      return;
    }
    const now = tappedAt;
    if (lastTap.current.address === address && now - lastTap.current.at < 4_000) return;
    lastTap.current = { address, at: now };
    const label = VISIT_OUTCOMES.find((o) => o.key === outcome)?.label ?? outcome;
    const gaveBag = hasStarterBag && bag;
    const where = [street.trim(), unit.trim()].filter(Boolean).join(', ');
    const item = {
      client_id: crypto.randomUUID(),
      kind: 'visit' as const,
      label: `${where}: ${label}${gaveBag ? ', starter bag' : ''}`,
      payload: { street: street.trim(), unit: unit.trim() || null, zip: zip5, outcome, notes: notes.trim() || null, starter_bag: gaveBag, recorded_at: new Date().toISOString() },
      queued_at: new Date().toISOString(),
    };
    setProspectStart(PROSPECT_OUTCOMES.includes(outcome) ? { visitClientId: item.client_id, street: street.trim(), unit: unit.trim(), zip: zip5 } : null);
    // Clear the door-specific fields at once: the associate is already walking to the next one
    keepLastDoor(street.trim(), zip5);
    setUnitValue('');
    setNotes('');
    setNoteOpen(false);
    setBag(false);
    setConfirmDnk(false);
    setLast(`Recorded: ${item.label}`);
    await queue.add(item);
  };

  const served =
    resolution.status === 'served'
      ? `${resolution.zone.name}: we serve this address`
      : resolution.status === 'waitlist'
        ? 'Not served yet: this address can join the waitlist'
        : '';

  return (
    <section className={styles.card} aria-labelledby="record-visit">
      <h2 id="record-visit">Record a visit</h2>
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
      {doNotKnock ? (
        <p className={styles.stop} role="alert">
          Do not knock
        </p>
      ) : (
        served && <p className={`${styles.coverage} ${resolution.status === 'served' ? styles.served : ''}`}>{served}</p>
      )}
      {checking && <p className={styles.muted}>Checking this address…</p>}
      {unknown && <p className={styles.muted}>Couldn’t check the do-not-knock list (weak signal). Knock only if you’re sure.</p>}
      <details className={styles.visitNote} open={noteOpen} onToggle={(e) => setNoteOpen(e.currentTarget.open)}>
        <summary>Add a note first (optional)</summary>
        <label className={styles.field}>
          Notes
          <textarea
            className={`${styles.input} ${styles.textarea}`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={500}
            placeholder="For the service only, e.g. gate code needed. Nothing personal or sensitive."
          />
        </label>
      </details>
      {hasStarterBag && (
        <label className={styles.check}>
          <input type="checkbox" checked={bag} onChange={(e) => setBag(e.target.checked)} />
          Handed out a starter bag
        </label>
      )}
      <div className={styles.outcomes} role="group" aria-label="Outcome">
        {VISIT_OUTCOMES.map((o) => {
          const dnk = o.key === 'do_not_knock';
          return (
            <button
              key={o.key}
              type="button"
              className={`${styles.outcome} ${dnk ? styles.outcomeDanger : ''} ${dnk && confirmDnk ? styles.outcomeConfirm : ''}`}
              disabled={!ready || !queue || checking || (doNotKnock && !dnk)}
              onClick={(e) => void record(o.key, e.timeStamp)}
            >
              {dnk && confirmDnk ? 'Tap again to confirm' : o.label}
            </button>
          );
        })}
      </div>
      {!ready && <p className={styles.muted}>Enter the house number, street and ZIP, then tap what happened.</p>}
      {last && (
        <p className={styles.saved} role="status">
          {last}
        </p>
      )}
      {prospectStart && (
        <button type="button" className={styles.secondaryButton} onClick={() => onProspect(prospectStart)}>
          Add them as a prospect
        </button>
      )}
    </section>
  );
}
