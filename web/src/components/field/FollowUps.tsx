'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { FieldQueue, QueueState } from '@/lib/field-queue';
import { FOLLOW_UP_CHANNELS, FOLLOW_UP_MAX_DAYS, FOLLOW_UP_OUTCOMES, RETRY_AFTER_DAYS, type FollowUpOutcome } from '@/lib/sales-prospects';
import { formatDeliveryDate } from '@/lib/order-progress';
import { addDaysToDate, texasDate } from '@/lib/texas-time';
import styles from './field.module.css';

/**
 * Follow-ups (docs/phase-2/screens.md, AT-1, AT-5): due today, then overdue, then the next 14
 * days. Each one has a tap-to-call, email or address, and the outcome. Outcomes go through the
 * weak-signal queue, and one waiting to send is already gone from the list. The list needs
 * signal to load; with none it shows the copy loaded last.
 */
export interface FollowUpRow {
  id: string;
  due_at: string;
  due_date: string;
  channel: string;
  prospect: { id: string; full_name: string; stage: string; interest: string | null; phone: string | null; email: string | null; address: string | null };
}

export const channelLabel = (key: string) => FOLLOW_UP_CHANNELS.find((c) => c.key === key)?.label ?? key;

function Card({ f, today, queue, onOpenProspect }: { f: FollowUpRow; today: string; queue: FieldQueue | null; onOpenProspect: (id: string) => void }) {
  const [retry, setRetry] = useState(false);
  const [nextDate, setNextDate] = useState(addDaysToDate(today, RETRY_AFTER_DAYS));
  const [confirmDnc, setConfirmDnc] = useState(false);
  const [note, setNote] = useState('');

  const send = async (outcome: FollowUpOutcome) => {
    if (!queue) return;
    const label = FOLLOW_UP_OUTCOMES.find((o) => o.key === outcome)?.label ?? outcome;
    await queue.add({
      client_id: crypto.randomUUID(),
      kind: 'follow_up',
      label: `${f.prospect.full_name}: ${label}`,
      payload: {
        follow_up_id: f.id,
        outcome,
        note: note.trim() || null,
        next_date: outcome === 'no_answer' ? nextDate : null,
        recorded_at: new Date().toISOString(),
      },
      queued_at: new Date().toISOString(),
    });
  };

  const when = f.due_date < today ? `Overdue since ${formatDeliveryDate(f.due_date)}` : f.due_date === today ? 'Today' : formatDeliveryDate(f.due_date);
  return (
    <li className={styles.card}>
      <div>
        <button type="button" className={styles.linkButton} onClick={() => onOpenProspect(f.prospect.id)}>
          {f.prospect.full_name}
        </button>
        <p className={styles.muted}>
          {channelLabel(f.channel)} · {when}
        </p>
      </div>
      {f.prospect.phone && (
        <a className={styles.secondaryButton} href={`tel:${f.prospect.phone}`}>
          Call {f.prospect.phone}
        </a>
      )}
      {f.prospect.email && (
        <a className={styles.secondaryButton} href={`mailto:${f.prospect.email}`}>
          Email {f.prospect.email}
        </a>
      )}
      {f.prospect.address && <p className={styles.note}>{f.prospect.address}</p>}
      <label className={styles.field}>
        Note (optional)
        <input className={styles.input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </label>
      {retry ? (
        <div className={styles.field}>
          <label className={styles.field}>
            Try again on
            <input
              className={styles.input}
              type="date"
              value={nextDate}
              min={today}
              max={addDaysToDate(today, FOLLOW_UP_MAX_DAYS)}
              onChange={(e) => setNextDate(e.target.value)}
            />
          </label>
          <div className={styles.outcomes}>
            <button type="button" className={styles.outcome} onClick={() => setRetry(false)}>
              Back
            </button>
            <button type="button" className={styles.outcome} disabled={!nextDate} onClick={() => void send('no_answer')}>
              Save
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.outcomes}>
          {FOLLOW_UP_OUTCOMES.map((o) =>
            o.key === 'do_not_contact' ? (
              <button
                key={o.key}
                type="button"
                className={`${styles.outcome} ${styles.outcomeDanger} ${confirmDnc ? styles.outcomeConfirm : ''}`}
                onClick={() => (confirmDnc ? void send('do_not_contact') : setConfirmDnc(true))}
              >
                {confirmDnc ? 'Tap again: never contact them' : o.label}
              </button>
            ) : (
              <button key={o.key} type="button" className={styles.outcome} onClick={() => (o.key === 'no_answer' ? setRetry(true) : void send(o.key))}>
                {o.label}
              </button>
            )
          )}
        </div>
      )}
    </li>
  );
}

export function FollowUps({ queue, state, onOpenProspect }: { queue: FieldQueue | null; state: QueueState; onOpenProspect: (id: string) => void }) {
  const { data, isLoading, error, dataUpdatedAt } = useQuery<{ today: string; followUps: FollowUpRow[] }>({
    queryKey: ['field', 'follow-ups'],
    queryFn: async () => {
      const res = await fetch('/api/field/follow-ups', { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not load your follow-ups. Check your signal and try again.');
      return res.json();
    },
  });
  // Outcomes still waiting to send: already done as far as the associate is concerned
  const pending = new Set(state.items.filter((i) => i.kind === 'follow_up').map((i) => String(i.payload.follow_up_id)));

  if (isLoading) return <p className={styles.muted}>Loading your follow-ups…</p>;
  if (!data) return <p className={styles.muted} role="alert">{(error as Error)?.message || 'Could not load your follow-ups.'}</p>;
  const today = data.today || texasDate();
  const rows = data.followUps.filter((f) => !pending.has(f.id));
  const groups = [
    { title: 'Due today', list: rows.filter((f) => f.due_date === today) },
    { title: 'Overdue', list: rows.filter((f) => f.due_date < today) },
    { title: 'Coming up', list: rows.filter((f) => f.due_date > today) },
  ];
  return (
    <section className={styles.card} aria-labelledby="follow-ups">
      <h2 id="follow-ups">Follow-ups</h2>
      {error && (
        <p className={styles.muted} role="status">
          No signal: showing the list from {new Date(dataUpdatedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.
        </p>
      )}
      {rows.length === 0 ? (
        <p className={styles.muted}>Nothing to follow up in the next two weeks.</p>
      ) : (
        groups
          .filter((g) => g.list.length > 0)
          .map((g) => (
            <div key={g.title} className={styles.followGroup}>
              <h3 className={styles.groupTitle}>
                {g.title} ({g.list.length})
              </h3>
              <ul className={styles.followList}>
                {g.list.map((f) => (
                  <Card key={f.id} f={f} today={today} queue={queue} onOpenProspect={onOpenProspect} />
                ))}
              </ul>
            </div>
          ))
      )}
    </section>
  );
}
