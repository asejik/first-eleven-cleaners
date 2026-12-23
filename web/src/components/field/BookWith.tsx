'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { QueueState } from '@/lib/field-queue';
import { formatDeliveryDate } from '@/lib/order-progress';
import { QrCode } from './QrCode';
import styles from './field.module.css';

/** A prospect to book with: by the server's id, or by client_id when it was saved on the phone just now. */
export interface BookTarget {
  id?: string;
  clientId?: string;
  name: string;
}

interface Handoff {
  path: string;
  code: string;
  valid_until: string;
  can_email: boolean;
}

/** An answer that trying again won't change ("Already a First Eleven customer"). */
class Refused extends Error {}

const body = (t: BookTarget) => (t.id ? { prospect_id: t.id } : { client_id: t.clientId });

async function requestHandoff<T>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/field/handoff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data as T;
  if (res.status === 404 || res.status === 409) throw new Refused(data.error || 'There’s no link for them.');
  throw new Error(data.error || 'Could not make the link. Check your signal and try again.');
}

/** The associate's own code (screens.md "My QR"): it needs no signal and fills in nobody's details. */
export function OwnQr({ code }: { code: string | null }) {
  if (!code) return <p className={styles.muted}>No active code is linked to your login. Ask the office to link one.</p>;
  return (
    <div className={styles.qrBox}>
      <QrCode value={`${window.location.origin}/ref?rep=${encodeURIComponent(code)}`} label={`QR code for booking with code ${code}`} />
      <p className={styles.qrCaption}>{code}</p>
      <p className={styles.muted}>They scan it with their phone’s camera and book as a new customer with your code.</p>
    </div>
  );
}

/**
 * "Book with them" (screens.md, AT-7): a QR code the person scans with their own phone. It opens
 * the booking form with their details and the associate's code. With no signal, or no link for
 * them, the associate's own code is shown instead. There's no button to open the form here: the
 * associate is signed in on this phone, so the booking would be the associate's.
 */
export function BookWith({ target, ownCode, state, onBack }: { target: BookTarget; ownCode: string | null; state: QueueState; onBack: () => void }) {
  const waiting = Boolean(target.clientId && state.items.some((i) => i.client_id === target.clientId));
  const refusedSave = target.clientId ? state.failed.find((i) => i.client_id === target.clientId) : undefined;
  const { data, error, isFetching, refetch } = useQuery<Handoff>({
    queryKey: ['field', 'handoff', target.id ?? target.clientId],
    queryFn: () => requestHandoff<Handoff>(body(target)),
    enabled: !waiting && !refusedSave,
    retry: (count, err) => !(err instanceof Refused) && count < 1,
    // Offline, fail at once so the associate's own code is shown
    networkMode: 'always',
    staleTime: 60 * 60 * 1000,
  });
  const [emailed, setEmailed] = useState(false);
  const email = useMutation({ mutationFn: () => requestHandoff({ ...body(target), email: true }), onSuccess: () => setEmailed(true), networkMode: 'always' });

  const problem = waiting
    ? `${target.name} is saved on this phone and will be sent when there’s signal. Until then, they can book with your own code.`
    : refusedSave
      ? refusedSave.reason
      : error && !data
        ? error.message
        : null;

  return (
    <section className={styles.card} aria-labelledby="book-with">
      <button type="button" className={styles.linkButton} onClick={onBack}>
        ‹ Back
      </button>
      <h2 id="book-with">Book with {target.name}</h2>
      {data && !waiting ? (
        <>
          <div className={styles.qrBox}>
            <QrCode value={`${window.location.origin}${data.path}`} label={`QR code for ${target.name} to book`} />
            <p className={styles.muted}>
              Ask them to scan this with their own phone. The booking form opens with their details filled in, and they can change them. It works until {formatDeliveryDate(data.valid_until)}, with your code {data.code}.
            </p>
          </div>
          {data.can_email && (
            <button type="button" className={styles.secondaryButton} disabled={email.isPending || emailed} onClick={() => email.mutate()}>
              {emailed ? 'Link emailed' : email.isPending ? 'Sending…' : 'Email them the link'}
            </button>
          )}
          {email.error && (
            <p className={styles.muted} role="alert">
              {email.error.message}
            </p>
          )}
        </>
      ) : problem ? (
        <>
          <p className={styles.note} role="status">
            {problem}
          </p>
          {error && !(error instanceof Refused) && !waiting && (
            <button type="button" className={styles.secondaryButton} disabled={isFetching} onClick={() => void refetch()}>
              Try again
            </button>
          )}
          <OwnQr code={ownCode} />
        </>
      ) : (
        <p className={styles.muted}>Making their link…</p>
      )}
    </section>
  );
}
