'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { FieldQueue, QueueState } from '@/lib/field-queue';
import { useDebounced } from '@/hooks/useCoverage';
import { FOLLOW_UP_MAX_DAYS, interestLabel, outcomeLabel, stageLabel, type FollowUpChannel } from '@/lib/sales-prospects';
import { formatDeliveryDate } from '@/lib/order-progress';
import { addDaysToDate, texasDate } from '@/lib/texas-time';
import { channelLabel } from './FollowUps';
import type { HandOutProspect } from './HandOut';
import type { BookTarget } from './BookWith';
import styles from './field.module.css';

/**
 * Prospects (docs/phase-2/screens.md, AT-5, AT-12): the associate's own prospects only,
 * searchable, with the stage and the next step. One opens with its consent per channel, its
 * follow-ups, "Add a follow-up" (only by a channel they agreed to) and "Do not contact".
 */
interface ListRow {
  id: string;
  full_name: string;
  stage: string;
  street: string | null;
  unit: string | null;
  zip: string | null;
  next_follow_up: { due_at: string; channel: string } | null;
}
interface Detail {
  today: string;
  prospect: {
    id: string;
    full_name: string;
    phone: string | null;
    email: string | null;
    street: string | null;
    unit: string | null;
    zip: string | null;
    stage: string;
    interest: string | null;
    consent: { phone: boolean; email: boolean };
    do_not_contact: boolean;
  };
  followUps: Array<{ id: string; due_at: string; channel: string; status: string; outcome: string | null }>;
}

const day = (iso: string) => formatDeliveryDate(texasDate(iso));
const outcomeText = (o: string | null) => {
  if (!o) return '';
  const i = o.indexOf(': ');
  return i < 0 ? outcomeLabel(o) : `${outcomeLabel(o.slice(0, i))}: ${o.slice(i + 2)}`;
};

function ProspectDetail({ id, queue, state, onBack, onHandOut, onBook }: { id: string; queue: FieldQueue | null; state: QueueState; onBack: () => void; onHandOut?: (prospect: HandOutProspect) => void; onBook: (prospect: BookTarget) => void }) {
  const [date, setDate] = useState('');
  const [channel, setChannel] = useState<FollowUpChannel | ''>('');
  const [confirmDnc, setConfirmDnc] = useState(false);
  const { data, isLoading, error } = useQuery<Detail>({
    queryKey: ['field', 'prospect', id],
    queryFn: async () => {
      const res = await fetch(`/api/field/prospects?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
      if (res.status === 404) throw new Error('This prospect isn’t in your list any more.');
      if (!res.ok) throw new Error('Could not load this prospect. Check your signal and try again.');
      return res.json();
    },
  });
  const pending = state.items.filter((i) => i.kind === 'prospect_action' && i.payload.prospect_id === id);
  const dncPending = pending.some((i) => i.payload.action === 'do_not_contact');

  const queueAction = async (payload: Record<string, unknown>, label: string) => {
    if (!queue || !data) return;
    await queue.add({
      client_id: crypto.randomUUID(),
      kind: 'prospect_action',
      label: `${data.prospect.full_name}: ${label}`,
      payload: { ...payload, prospect_id: id, recorded_at: new Date().toISOString() },
      queued_at: new Date().toISOString(),
    });
  };

  if (isLoading) return <p className={styles.muted}>Loading…</p>;
  if (!data) {
    return (
      <section className={styles.card}>
        <p className={styles.muted} role="alert">
          {(error as Error)?.message}
        </p>
        <button type="button" className={styles.secondaryButton} onClick={onBack}>
          Back to my prospects
        </button>
      </section>
    );
  }
  const p = data.prospect;
  const today = data.today;
  const stopped = p.do_not_contact || dncPending || p.stage === 'customer';
  const channels: FollowUpChannel[] = [
    ...(p.consent.phone && p.phone ? (['phone'] as const) : []),
    ...(p.consent.email && p.email ? (['email'] as const) : []),
    ...(p.street ? (['visit'] as const) : []),
  ];
  const address = [p.street, p.unit, p.zip].filter(Boolean).join(', ');

  return (
    <section className={styles.card} aria-labelledby="prospect-detail">
      <button type="button" className={styles.linkButton} onClick={onBack}>
        ‹ My prospects
      </button>
      <h2 id="prospect-detail">{p.full_name}</h2>
      <p className={styles.muted}>
        {stageLabel(dncPending ? 'do_not_contact' : p.stage)}
        {p.interest ? ` · ${interestLabel(p.interest)}` : ''}
      </p>
      {p.do_not_contact && <p className={styles.stop}>Do not contact: don’t call, email or knock.</p>}
      <dl className={styles.facts}>
        {p.phone && (
          <>
            <dt>Mobile</dt>
            <dd>
              {p.phone} · {p.consent.phone ? 'agreed to calls' : 'no consent to call'}
            </dd>
          </>
        )}
        {p.email && (
          <>
            <dt>Email</dt>
            <dd>
              {p.email} · {p.consent.email ? 'agreed to emails' : 'no consent to email'}
            </dd>
          </>
        )}
        {address && (
          <>
            <dt>Address</dt>
            <dd>{address}</dd>
          </>
        )}
      </dl>

      <h3 className={styles.groupTitle}>Follow-ups</h3>
      {data.followUps.length === 0 ? (
        <p className={styles.muted}>None yet.</p>
      ) : (
        <ul className={styles.plainList}>
          {data.followUps.map((f) => (
            <li key={f.id}>
              {day(f.due_at)}, {channelLabel(f.channel)}: {f.status === 'open' ? 'open' : outcomeText(f.outcome) || f.status}
            </li>
          ))}
        </ul>
      )}
      {pending
        .filter((i) => i.payload.action === 'add_follow_up')
        .map((i) => (
          <p key={i.client_id} className={styles.muted}>
            {formatDeliveryDate(String(i.payload.date))}, {channelLabel(String(i.payload.channel))}: waiting to send
          </p>
        ))}

      {!stopped && (
        <button type="button" className={styles.bigButton} onClick={() => onBook({ id: p.id, name: p.full_name })}>
          Book with them
        </button>
      )}
      {onHandOut && !p.do_not_contact && !dncPending && (
        <button type="button" className={styles.secondaryButton} onClick={() => onHandOut(p)}>
          Hand out a starter bag
        </button>
      )}

      {!stopped && (
        <>
          <h3 className={styles.groupTitle}>Add a follow-up</h3>
          {channels.length === 0 ? (
            <p className={styles.muted}>They haven’t agreed to a call or an email, and there’s no address for a visit.</p>
          ) : (
            <div className={styles.twoFields}>
              <label className={styles.field}>
                Day
                <input className={styles.input} type="date" value={date} min={today} max={addDaysToDate(today, FOLLOW_UP_MAX_DAYS)} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label className={styles.field}>
                How
                <select className={styles.input} value={channel} onChange={(e) => setChannel(e.target.value as FollowUpChannel)}>
                  <option value="">Choose</option>
                  {channels.map((c) => (
                    <option key={c} value={c}>
                      {channelLabel(c)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {channels.length > 0 && (
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={!date || !channel}
              onClick={() => {
                void queueAction({ action: 'add_follow_up', date, channel }, `follow-up ${formatDeliveryDate(date)}`);
                setDate('');
                setChannel('');
              }}
            >
              Add follow-up
            </button>
          )}
          <button
            type="button"
            className={`${styles.outcome} ${styles.outcomeDanger} ${confirmDnc ? styles.outcomeConfirm : ''}`}
            onClick={() => (confirmDnc ? void queueAction({ action: 'do_not_contact' }, 'Do not contact') : setConfirmDnc(true))}
          >
            {confirmDnc ? 'Tap again: never contact them' : 'Do not contact'}
          </button>
        </>
      )}
    </section>
  );
}

export function MyProspects({ queue, state, openId, onOpen, onHandOut, onBook }: { queue: FieldQueue | null; state: QueueState; openId: string | null; onOpen: (id: string | null) => void; onHandOut?: (prospect: HandOutProspect) => void; onBook: (prospect: BookTarget) => void }) {
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 400);
  const { data, isLoading, error } = useQuery<{ prospects: ListRow[]; limited: boolean }>({
    queryKey: ['field', 'prospects', q],
    queryFn: async () => {
      const res = await fetch(`/api/field/prospects${q ? `?q=${encodeURIComponent(q)}` : ''}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not load your prospects. Check your signal and try again.');
      return res.json();
    },
    enabled: !openId,
  });
  if (openId) return <ProspectDetail key={openId} id={openId} queue={queue} state={state} onBack={() => onOpen(null)} onHandOut={onHandOut} onBook={onBook} />;

  return (
    <section className={styles.card} aria-labelledby="my-prospects">
      <h2 id="my-prospects">My prospects</h2>
      <label className={styles.field}>
        Search
        <input className={styles.input} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, phone, email or street" />
      </label>
      {isLoading ? (
        <p className={styles.muted}>Loading…</p>
      ) : !data ? (
        <p className={styles.muted} role="alert">
          {(error as Error)?.message}
        </p>
      ) : data.prospects.length === 0 ? (
        <p className={styles.muted}>{q ? 'No prospects match.' : 'No prospects yet.'}</p>
      ) : (
        <ul className={styles.plainList}>
          {data.prospects.map((p) => (
            <li key={p.id}>
              <button type="button" className={styles.rowButton} onClick={() => onOpen(p.id)}>
                <strong>{p.full_name}</strong>
                <span className={styles.muted}>
                  {stageLabel(p.stage)}
                  {p.next_follow_up ? ` · Next: ${channelLabel(p.next_follow_up.channel)} ${day(p.next_follow_up.due_at)}` : ''}
                </span>
                {(p.street || p.zip) && <span className={styles.muted}>{[p.street, p.unit, p.zip].filter(Boolean).join(', ')}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {data?.limited && <p className={styles.muted}>Showing your newest 200. Search to find older ones.</p>}
    </section>
  );
}
