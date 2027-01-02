'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { FieldToday, type TodayData } from '@/components/field/FieldToday';
import { RecordVisit } from '@/components/field/RecordVisit';
import { WalkList } from '@/components/field/WalkList';
import { NewProspect, type ProspectStart } from '@/components/field/NewProspect';
import { QueueStatus } from '@/components/field/QueueStatus';
import { FollowUps } from '@/components/field/FollowUps';
import { TeamRank } from '@/components/field/TeamRank';
import { HandOut, type HandOutProspect } from '@/components/field/HandOut';
import { STARTER_BAG_ID } from '@/lib/sales-materials';
import { MyProspects } from '@/components/field/MyProspects';
import { BookWith, OwnQr, type BookTarget } from '@/components/field/BookWith';
import { loadQrLibrary } from '@/components/field/QrCode';
import fieldStyles from '@/components/field/field.module.css';
import { useAuth } from '@/hooks/useAuth';
import { useFieldQueue } from '@/hooks/useFieldQueue';
import { Loader } from '@/components/ui';
import { formatDeliveryDate } from '@/lib/order-progress';
import { texasDate } from '@/lib/texas-time';
import styles from './page.module.css';

interface RepData {
  codes: Array<{ code: string; kind: string; active: boolean }>;
  signups: Array<{ first_name: string; code: string; signed_up_at: string | null; verified: boolean }>;
  weeks: Array<{
    week: string;
    weekEnd: string;
    rows: Array<{ code: string; signups: number; verified: number; startingXi: number[]; chargebacks: number; deduction: number; refunds: number; refundDeduction: number; earned: number; adjustment: number; owedAfter: number; amount: number }>;
    total: number;
  }>;
}

/** `thisWeekOnly`: under My QR, this week's figures alone (the same ones as My earnings). */
function RepDashboard({ thisWeekOnly = false }: { thisWeekOnly?: boolean }) {
  const { data, isLoading, error } = useQuery<RepData>({
    queryKey: ['rep_page'],
    queryFn: async () => {
      const res = await fetch('/api/rep');
      if (!res.ok) throw new Error('Could not load your page. Please try again.');
      return res.json();
    },
  });

  if (isLoading) return <Loader text="Loading your sign-ups..." />;
  if (error || !data) return <p className={styles.muted} role="alert">{(error as Error)?.message}</p>;
  if (data.codes.length === 0) {
    return <p className={styles.muted}>No rep code is linked to your login yet. Ask the office to link it.</p>;
  }

  return (
    <>
      <p className={styles.muted}>
        Your code{data.codes.length > 1 ? 's' : ''}: {data.codes.map((c) => `${c.code}${c.active ? '' : ' (switched off)'}`).join(', ')}
      </p>
      {(thisWeekOnly ? data.weeks.slice(0, 1) : data.weeks).map((w, i) => (
        <section key={w.week} className={styles.card}>
          <h2>
            {i === 0 ? 'This week so far' : 'Last week'}: ${w.total.toFixed(2)}
          </h2>
          <p className={styles.muted}>
            {formatDeliveryDate(w.week)} to {formatDeliveryDate(w.weekEnd)}
          </p>
          {w.rows.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Sign-ups</th>
                  <th>Verified first orders</th>
                  <th>Payout</th>
                </tr>
              </thead>
              <tbody>
                {w.rows.map((r) => (
                  <tr key={r.code}>
                    <td>{r.code}</td>
                    <td>{r.signups}</td>
                    <td>
                      {r.verified}
                      {r.startingXi.length > 0 && ` (Starting XI #${r.startingXi.join(', #')})`}
                    </td>
                    <td>
                      ${r.amount.toFixed(2)}
                      {r.chargebacks > 0 && r.deduction > 0 && (
                        <span className={styles.muted}>
                          <br />
                          {r.chargebacks} chargeback{r.chargebacks > 1 ? 's' : ''} lost this week (${r.deduction.toFixed(2)} of commission)
                        </span>
                      )}
                      {r.refunds > 0 && (
                        <span className={styles.muted}>
                          <br />
                          {r.refunds} first order{r.refunds > 1 ? 's' : ''} refunded in full this week (${r.refundDeduction.toFixed(2)} of commission taken back)
                        </span>
                      )}
                      {r.adjustment > 0 && (
                        <span className={styles.muted}>
                          <br />
                          Earned ${r.earned.toFixed(2)}, refund and chargeback adjustment −${r.adjustment.toFixed(2)}
                        </span>
                      )}
                      {r.owedAfter > 0 && (
                        <span className={styles.muted}>
                          <br />
                          Still to recover from your next commissions: ${r.owedAfter.toFixed(2)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
      {!thisWeekOnly && <section className={styles.card}>
        <h2>Sign-ups ({data.signups.length})</h2>
        {data.signups.length === 0 ? (
          <p className={styles.muted}>No sign-ups on your code yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>First name</th>
                <th>Code</th>
                <th>Signed up</th>
                <th>First order</th>
              </tr>
            </thead>
            <tbody>
              {data.signups.map((s, i) => (
                <tr key={i}>
                  <td>{s.first_name}</td>
                  <td>{s.code}</td>
                  <td>{s.signed_up_at ? formatDeliveryDate(texasDate(s.signed_up_at)) : ''}</td>
                  <td>{s.verified ? 'Verified' : 'Not yet'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>}
    </>
  );
}

/**
 * The field app (Phase 2, docs/phase-2/screens.md): Today, Walk list, Record a visit, New prospect, Follow-ups, Prospects, Starter bag and My QR, plus the earnings
 * page that was here before. The field tabs show only when the sales switch is open to this
 * associate (/api/field/today answers); a driver with a card code, or anyone while the switch
 * is closed, sees the earnings page alone, as before.
 */
const TABS = [
  { id: 'today', label: 'Today' },
  { id: 'walk', label: 'Walk list' },
  { id: 'visit', label: 'Record a visit' },
  { id: 'prospect', label: 'New prospect' },
  { id: 'follow-ups', label: 'Follow-ups' },
  { id: 'prospects', label: 'Prospects' },
  { id: 'hand-out', label: 'Starter bag' },
  { id: 'my-qr', label: 'My QR' },
  { id: 'earnings', label: 'My earnings' },
] as const;
type Tab = (typeof TABS)[number]['id'];

function FieldApp() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('today');
  const [start, setStart] = useState<ProspectStart & { n: number }>({ visitClientId: null, street: '', unit: '', zip: '', n: 0 });
  const [notices, setNotices] = useState<Array<{ id: string; text: string }>>([]);
  const [openProspectId, setOpenProspectId] = useState<string | null>(null);
  const [handOutFor, setHandOutFor] = useState<HandOutProspect | null>(null);
  const [booking, setBooking] = useState<{ target: BookTarget } | null>(null);
  const openHandOut = (prospect: HandOutProspect | null) => {
    setHandOutFor(prospect);
    setTab('hand-out');
  };
  const showProspect = (id: string | null) => {
    setOpenProspectId(id);
    setTab('prospects');
  };
  const openProspect = (from: ProspectStart | null) => {
    setStart((s) => ({ ...(from ?? { visitClientId: null, street: '', unit: '', zip: '' }), n: s.n + 1 }));
    setTab('prospect');
  };
  const today = useQuery<TodayData | null>({
    queryKey: ['field', 'today'],
    queryFn: async () => {
      const res = await fetch('/api/field/today', { cache: 'no-store' });
      // Not a field associate, or the switch is closed to them: the earnings page alone
      if (res.status === 403 || res.status === 404) return null;
      if (!res.ok) throw new Error('Could not load your day. Check your signal and try again.');
      return res.json();
    },
    retry: 1,
  });
  const fieldOn = Boolean(today.data);
  const { queue, state } = useFieldQueue(fieldOn ? user?.id : null);
  // Fetched while there's signal, so My QR still works without it
  useEffect(() => {
    if (fieldOn) void loadQrLibrary().catch(() => undefined);
  }, [fieldOn]);
  const waiting = state.items.length;
  const materials = today.data?.materials ?? [];

  // What the server said about a prospect ("Already a First Eleven customer.", for one), whenever it arrives
  useEffect(() => {
    if (!queue) return;
    return queue.onSaved((item, notice) => {
      // Follow-ups and prospects catch up with what was just saved
      if (item.kind !== 'visit') void queryClient.invalidateQueries({ queryKey: ['field'] });
      if (item.kind === 'visit' || !notice) return;
      setNotices((list) => [...list.slice(-4), { id: item.client_id, text: `${item.label.split(':')[0]}: ${notice}` }]);
    });
  }, [queue, queryClient]);

  // When something finishes sending, the day's progress catches up
  useEffect(() => {
    if (fieldOn) void queryClient.invalidateQueries({ queryKey: ['field', 'today'] });
  }, [waiting, fieldOn, queryClient]);

  if (today.isLoading) return <Loader text="Loading your day..." />;
  if (!fieldOn) {
    if (today.error) return <p className={styles.muted} role="alert">{(today.error as Error).message}</p>;
    return <RepDashboard />;
  }
  return (
    <>
      <div className={fieldStyles.tabs} role="tablist" aria-label="Field app">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`${fieldStyles.tab} ${tab === t.id ? fieldStyles.tabActive : ''}`}
            onClick={() => {
              setBooking(null);
              return t.id === 'prospect' ? openProspect(null) : t.id === 'prospects' ? showProspect(null) : t.id === 'hand-out' ? openHandOut(null) : setTab(t.id);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <QueueStatus queue={queue} state={state} />
      {notices.map((n) => (
        <div key={n.id} className={fieldStyles.notice} role="status">
          <span>{n.text}</span>
          <button type="button" className={fieldStyles.linkButton} onClick={() => setNotices((list) => list.filter((x) => x.id !== n.id))}>
            OK
          </button>
        </div>
      ))}
      {booking && <BookWith key={booking.target.id ?? booking.target.clientId} target={booking.target} ownCode={today.data?.my_code ?? null} state={state} onBack={() => setBooking(null)} />}
      {!booking && tab === 'today' && today.data && (
        <FieldToday data={today.data} waitingItems={state.items} onRecord={() => setTab('visit')} onWalk={() => setTab('walk')} onProspect={() => openProspect(null)} onFollowUps={() => setTab('follow-ups')} onHandOut={() => openHandOut(null)} />
      )}
      {!booking && tab === 'walk' && user?.id && (
        <WalkList queue={queue} state={state} userId={user.id} hasStarterBag={materials.some((m) => m.id === STARTER_BAG_ID)} onProspect={openProspect} onTyped={() => setTab('visit')} />
      )}
      {!booking && tab === 'visit' && <RecordVisit queue={queue} hasStarterBag={materials.some((m) => m.id === STARTER_BAG_ID)} onProspect={openProspect} />}
      {!booking && tab === 'prospect' && <NewProspect key={start.n} queue={queue} start={start} onDone={() => setTab('visit')} onBook={(p) => setBooking({ target: p })} />}
      {!booking && tab === 'follow-ups' && <FollowUps queue={queue} state={state} onOpenProspect={(id) => showProspect(id)} />}
      {!booking && tab === 'prospects' && <MyProspects queue={queue} state={state} openId={openProspectId} onOpen={setOpenProspectId} onHandOut={materials.length ? openHandOut : undefined} onBook={(p) => setBooking({ target: p })} />}
      {!booking && tab === 'hand-out' && <HandOut key={handOutFor?.id ?? ''} queue={queue} state={state} materials={materials} prospect={handOutFor} />}
      {!booking && tab === 'my-qr' && (
        <>
          <section className={fieldStyles.card} aria-labelledby="my-qr">
            <h2 id="my-qr">My QR</h2>
            <OwnQr code={today.data?.my_code ?? null} />
          </section>
          <RepDashboard thisWeekOnly />
        </>
      )}
      {!booking && tab === 'earnings' && (
        <>
          <TeamRank />
          <RepDashboard />
        </>
      )}
    </>
  );
}

export default function RepPage() {
  return (
    <AuthGuard allowedRoles={['admin', 'rep', 'driver']}>
      <div className={styles.page}>
        <div className={styles.container}>
          <h1 className={styles.title}>My Rep Page</h1>
          <FieldApp />
        </div>
      </div>
    </AuthGuard>
  );
}
