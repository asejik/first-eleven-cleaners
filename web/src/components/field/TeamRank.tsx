'use client';

import { useQuery } from '@tanstack/react-query';
import styles from './field.module.css';

/** The associate's own place in the team this week. Nobody else's name, counts or pay is shown. */
interface Standing {
  rank: number | null;
  of: number;
  doors: number;
  prospects: number;
  bookings: number;
  paid: number;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function TeamRank() {
  const { data, error } = useQuery<{ standing: Standing | null }>({
    queryKey: ['field', 'rank'],
    queryFn: async () => {
      const res = await fetch('/api/field/rank', { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not load your rank. Check your signal and try again.');
      return res.json();
    },
    retry: 1,
  });
  if (error) return <p className={styles.muted} role="alert">{(error as Error).message}</p>;
  const s = data?.standing;
  if (!s) return null;
  return (
    <section className={styles.card} aria-labelledby="team-rank">
      <h2 id="team-rank">{s.rank ? `Your rank this week: ${s.rank} of ${s.of}` : 'Your rank this week: nothing recorded yet'}</h2>
      <p className={styles.muted}>
        {[count(s.paid, 'paid first order', 'paid first orders'), count(s.bookings, 'booking', 'bookings'), count(s.prospects, 'prospect', 'prospects'), count(s.doors, 'door', 'doors')].join(', ')}
      </p>
      <p className={styles.muted}>Ranked by paid first orders, then bookings, prospects and doors.</p>
    </section>
  );
}
