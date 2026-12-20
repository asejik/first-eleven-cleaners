'use client';

import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAddressCoverage, useCoverage, useDebounced } from '@/hooks/useCoverage';
import type { FieldQueue } from '@/lib/field-queue';
import { addressIsUsable } from '@/lib/field-visits';
import { VISIT_OUTCOMES, type VisitOutcome } from '@/lib/sales-visits';
import type { ProspectStart } from './NewProspect';
import styles from './field.module.css';

/**
 * Record a visit (docs/phase-2/screens.md, AT-2, AT-5): the address, then one tap for the
 * outcome ("Do not knock again" asks for a second tap). The visit goes into the weak-signal
 * queue, so it's kept on the phone until the server has it. The street and ZIP stay filled in
 * for the next door; the house number is the part that changes. After "Interested", "Call back
 * later" or "Booked now", the associate can add the person as a prospect, with the address and
 * the visit filled in.
 */
const PROSPECT_OUTCOMES: VisitOutcome[] = ['interested', 'callback', 'booked'];

export function RecordVisit({ queue, onProspect }: { queue: FieldQueue | null; onProspect: (start: ProspectStart) => void }) {
  const coverage = useCoverage();
  const [street, setStreetValue] = useState('');
  const [unit, setUnitValue] = useState('');
  const [zip, setZipValue] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmDnk, setConfirmDnk] = useState(false);
  const [last, setLast] = useState('');
  const [prospectStart, setProspectStart] = useState<ProspectStart | null>(null);
  // The address and time of the last tap: a second tap on the same door within a few seconds is ignored
  const lastTap = useRef({ address: '', at: 0 });

  // A new address starts fresh: "Do not knock again" has to be confirmed at this door
  const setStreet = (v: string) => {
    setStreetValue(v);
    setConfirmDnk(false);
  };
  const setUnit = (v: string) => {
    setUnitValue(v);
    setConfirmDnk(false);
  };
  const setZip = (v: string) => {
    setZipValue(v);
    setConfirmDnk(false);
  };

  const zip5 = zip.replace(/\D/g, '').slice(0, 5);
  const ready = zip5.length === 5 && addressIsUsable({ street, unit, zip: zip5 });
  const { resolution } = useAddressCoverage({ street, zip: zip5 }, coverage);
  const address = ready ? JSON.stringify({ street: street.trim(), unit: unit.trim(), zip: zip5 }) : '';
  const key = useDebounced(address, 500);
  const { data: check } = useQuery<{ key: string; doNotKnock: boolean; unknown?: boolean }>({
    queryKey: ['field', 'address-check', key],
    queryFn: async () => {
      // With no signal the check can't run: the door can still be recorded, with a warning
      try {
        const res = await fetch('/api/field/address-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: key,
          signal: AbortSignal.timeout(5_000),
        });
        if (!res.ok) return { key, doNotKnock: false, unknown: true };
        return { key, doNotKnock: Boolean((await res.json()).doNotKnock) };
      } catch {
        return { key, doNotKnock: false, unknown: true };
      }
    },
    enabled: Boolean(key),
    staleTime: 60_000,
    retry: false,
    // Run even when the phone says it's offline (the default pauses the query), so with no signal
    // the 5-second limit gives "couldn't check" and the door can still be recorded
    networkMode: 'always',
  });
  // Only the answer for the address on screen counts; until it's in, the outcomes wait
  const current = check && check.key === address ? check : null;
  const checking = ready && !current;
  const doNotKnock = Boolean(current?.doNotKnock);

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
    const where = [street.trim(), unit.trim()].filter(Boolean).join(', ');
    const item = {
      client_id: crypto.randomUUID(),
      kind: 'visit' as const,
      label: `${where}: ${label}`,
      payload: { street: street.trim(), unit: unit.trim() || null, zip: zip5, outcome, notes: notes.trim() || null, recorded_at: new Date().toISOString() },
      queued_at: new Date().toISOString(),
    };
    setProspectStart(PROSPECT_OUTCOMES.includes(outcome) ? { visitClientId: item.client_id, street: street.trim(), unit: unit.trim(), zip: zip5 } : null);
    // Clear the door-specific fields at once: the associate is already walking to the next one
    setUnitValue('');
    setNotes('');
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
      {current?.unknown && <p className={styles.muted}>Couldn’t check the do-not-knock list (weak signal). Knock only if you’re sure.</p>}
      <label className={styles.field}>
        Notes (optional)
        <textarea
          className={`${styles.input} ${styles.textarea}`}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={500}
          placeholder="For the service only, e.g. gate code needed. Nothing personal or sensitive."
        />
      </label>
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
