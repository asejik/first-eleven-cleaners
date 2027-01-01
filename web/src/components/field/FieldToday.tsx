'use client';

import { formatDeliveryDate } from '@/lib/order-progress';
import { STARTER_BAG_ID, waitingHandOuts } from '@/lib/sales-materials';
import type { QueueItem } from '@/lib/field-queue';
import type { FieldMaterial } from './HandOut';
import { blocksLabel } from '@/lib/week-plan';
import styles from './field.module.css';

/** Today (docs/phase-2/screens.md, AT-1): the day's area, the manager's note, progress against targets. */
export interface TodayData {
  date: string;
  assignment: {
    territory_id: string;
    territory: string | null;
    neighbourhood: string | null;
    blocks?: number[];
    area_notes: string | null;
    rep_code: string | null;
    notes: string | null;
    targets: { doors: number; prospects: number; bookings: number };
  } | null;
  progress: { doors: number; prospects: number; bookings: number };
  /** The associate's own booking code, for My QR */
  my_code: string | null;
  /** Follow-ups due today or overdue */
  followUpsDue?: number;
  /** What the associate can hand out, with their stock (AT-6) */
  materials?: FieldMaterial[];
}

function Progress({ label, done, target }: { label: string; done: number; target: number }) {
  const pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 0;
  return (
    <div className={styles.progressRow}>
      <span>{label}</span>
      <div className={styles.bar} role="progressbar" aria-label={label} aria-valuenow={done} aria-valuemin={0} aria-valuemax={target || undefined}>
        <div className={styles.barFill} style={{ width: `${pct}%` }} />
      </div>
      <span>{target > 0 ? `${done} / ${target}` : done}</span>
    </div>
  );
}

export function FieldToday({
  data,
  waitingItems,
  onRecord,
  onWalk,
  onProspect,
  onFollowUps,
  onHandOut,
}: {
  data: TodayData;
  waitingItems: QueueItem[];
  onRecord: () => void;
  onWalk: () => void;
  onProspect: () => void;
  onFollowUps: () => void;
  onHandOut: () => void;
}) {
  const waiting = waitingItems.length;
  const due = data.followUpsDue ?? 0;
  const bag = data.materials?.find((m) => m.id === STARTER_BAG_ID);
  const a = data.assignment;
  const t = a?.targets ?? { doors: 0, prospects: 0, bookings: 0 };
  return (
    <section className={styles.card} aria-labelledby="field-today">
      <h2 id="field-today">Today, {formatDeliveryDate(data.date)}</h2>
      {a ? (
        <>
          <p className={styles.muted}>
            {a.neighbourhood ? `${a.neighbourhood}${a.blocks?.length ? ` ${blocksLabel(a.blocks)}` : ''}, ` : 'Whole territory: '}
            {a.territory}
            {a.rep_code ? ` · Your code ${a.rep_code}` : ''}
          </p>
          {a.area_notes && <p className={styles.muted}>{a.area_notes}</p>}
          {a.notes && <p className={styles.note}>{a.notes}</p>}
        </>
      ) : (
        <p className={styles.muted}>No area planned for you today. You can still record visits.</p>
      )}
      <div className={styles.progress}>
        <Progress label="Doors" done={data.progress.doors} target={t.doors} />
        <Progress label="Prospects" done={data.progress.prospects} target={t.prospects} />
        <Progress label="Bookings" done={data.progress.bookings} target={t.bookings} />
      </div>
      {waiting > 0 && <p className={styles.muted}>Plus {waiting} waiting to send.</p>}
      {a?.neighbourhood ? (
        <>
          <button type="button" className={styles.bigButton} onClick={onWalk}>
            Open today’s walk list
          </button>
          <button type="button" className={styles.secondaryButton} onClick={onRecord}>
            Record a visit by typing
          </button>
        </>
      ) : (
        <button type="button" className={styles.bigButton} onClick={onRecord}>
          Record a visit
        </button>
      )}
      <button type="button" className={styles.secondaryButton} onClick={onProspect}>
        New prospect
      </button>
      <button type="button" className={styles.secondaryButton} onClick={onFollowUps}>
        {due > 0 ? `Follow-ups due today: ${due}` : 'Follow-ups: none due today'}
      </button>
      {Boolean(data.materials?.length) && (
        <button type="button" className={styles.secondaryButton} onClick={onHandOut}>
          {bag ? `Starter bags on hand: ${bag.on_hand - waitingHandOuts(waitingItems, bag.id)}` : 'Hand out materials'}
        </button>
      )}
    </section>
  );
}
