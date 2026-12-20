'use client';

import type { FieldQueue, QueueState } from '@/lib/field-queue';
import styles from './field.module.css';

/** "3 waiting to send", and anything the server refused, for the associate to check (weak-signal.md). */
export function QueueStatus({ queue, state }: { queue: FieldQueue | null; state: QueueState }) {
  const waiting = state.items.length;
  const onlyVisits = state.items.every((i) => i.kind === 'visit');
  if (!queue || (waiting === 0 && state.failed.length === 0)) return null;
  return (
    <div className={styles.queue} role="status" aria-live="polite">
      {waiting > 0 && (
        <div className={styles.queueRow}>
          <span>
            {waiting} {onlyVisits ? (waiting === 1 ? 'visit ' : 'visits ') : ''}waiting to send. {waiting === 1 ? 'It’ll' : 'They’ll'} go when the signal is back.
          </span>
          <button type="button" className={styles.linkButton} onClick={() => void queue.flush()}>
            Send now
          </button>
        </div>
      )}
      {state.failed.length > 0 && (
        <div className={styles.failed}>
          <strong>Couldn’t save</strong>
          <ul>
            {state.failed.map((f) => (
              <li key={f.client_id}>
                <span>
                  {f.label}: {f.reason}
                </span>
                <button type="button" className={styles.linkButton} onClick={() => void queue.dismiss(f.client_id)}>
                  OK
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
