'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Modal } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { interestLabel, stageLabel } from '@/lib/sales-prospects';

/**
 * Two records that may be the same person, side by side (AT-4): the manager keeps one and merges
 * the other into it, or says they're not duplicates. A merge can't be undone, so it asks first.
 */
interface Answer {
  granted: boolean;
  version: string;
  at: string;
}
interface PairRecord {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  street: string | null;
  unit: string | null;
  zip: string | null;
  stage: string;
  interest: string | null;
  owner_name: string;
  rep_code: string | null;
  do_not_contact: boolean;
  created_at: string;
  consent: { phone: Answer | null; email: Answer | null };
  next_follow_up: { due_at: string; channel: string } | null;
  counts: { visits: number; hand_outs: number; follow_ups: number; bookings: number };
}
interface Pair {
  flagged_id: string;
  matches: string[];
  blocked: string | null;
  records: PairRecord[];
}

const when = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' });
const consentText = (c: Answer | null) => (c ? `${c.granted ? 'Yes' : 'No'}, ${when(c.at)}` : 'Not asked');
const address = (r: PairRecord) => [r.street, r.unit, r.zip].filter(Boolean).join(', ');
const MATCH_WORDS: Record<string, string> = { phone: 'the same phone', email: 'the same email', household: 'the same household' };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const ROWS: Array<{ label: string; value: (r: PairRecord) => string }> = [
  { label: 'Phone', value: (r) => r.phone ?? '—' },
  { label: 'Email', value: (r) => r.email ?? '—' },
  { label: 'Address', value: (r) => address(r) || '—' },
  { label: 'Stage', value: (r) => (r.do_not_contact ? 'Do not contact' : stageLabel(r.stage)) },
  { label: 'May call', value: (r) => consentText(r.consent.phone) },
  { label: 'May email', value: (r) => consentText(r.consent.email) },
  { label: 'Interest', value: (r) => interestLabel(r.interest) || '—' },
  { label: 'Associate', value: (r) => [r.owner_name, r.rep_code].filter(Boolean).join(', ') },
  { label: 'History', value: (r) => [plural(r.counts.visits, 'visit'), plural(r.counts.hand_outs, 'hand-out'), plural(r.counts.follow_ups, 'follow-up'), plural(r.counts.bookings, 'booking')].join(', ') },
  { label: 'Added', value: (r) => when(r.created_at) },
];

/** The current consent after the merge: the newest answer given for the kept phone or email. */
function mergedConsent(channel: 'phone' | 'email', keep: PairRecord, remove: PairRecord): Answer | null {
  const answers = [keep.consent[channel], !keep[channel] || keep[channel] === remove[channel] ? remove.consent[channel] : null];
  return answers.filter((a): a is Answer => a !== null).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
}

/** The stage after the merge, by the same order as merge_prospects() in the database. */
function mergedStage(keep: PairRecord, remove: PairRecord): string {
  const either = (s: string) => keep.stage === s || remove.stage === s;
  if (keep.do_not_contact || remove.do_not_contact) return 'do_not_contact';
  if (either('customer')) return 'customer';
  if (either('booked')) return 'booked';
  if (keep.next_follow_up || remove.next_follow_up) return 'follow_up';
  return keep.stage === 'new' && remove.stage === 'contacted' ? 'contacted' : keep.stage;
}

/** What the manager should know before merging, in plain sentences. */
function whatHappens(keep: PairRecord, remove: PairRecord): string[] {
  const stage = mergedStage(keep, remove);
  const planned = [keep, remove].map((r) => r.next_follow_up).filter((f) => f !== null);
  const closes = ['do_not_contact', 'customer', 'booked'].includes(stage);
  const lost = leftOut(keep, remove);
  const out = [
    `${keep.full_name} stays with ${keep.owner_name}. Anything missing is filled in from the other record, and its history moves over.`,
    `The stage will be ${stageLabel(stage)}${closes && planned.length ? ', so the follow-ups still planned are closed' : ''}.`,
  ];
  const consent = (['phone', 'email'] as const).filter((c) => keep[c] ?? remove[c]).map((c) => `${c === 'phone' ? 'call' : 'email'}: ${consentText(mergedConsent(c, keep, remove))}`);
  if (stage !== 'do_not_contact') out.push(`Consent is the newest answer given for the number or email that’s kept (${consent.join('; ')}).`);
  for (const c of ['phone', 'email'] as const) {
    if (!closes && planned.some((f) => f.channel === c) && !mergedConsent(c, keep, remove)?.granted) {
      out.push(`The planned ${c === 'phone' ? 'call' : 'email'} won’t show on the phone: there’s no consent for it on the kept record.`);
    }
  }
  if (lost.length) out.push(`Not carried over: ${lost.join(', ')}.`);
  return out;
}

/** What the merge leaves behind: details of the other record that differ from the kept one's. */
function leftOut(keep: PairRecord, remove: PairRecord): string[] {
  const out: string[] = [];
  if (keep.phone && remove.phone && keep.phone !== remove.phone) out.push(`the phone ${remove.phone}`);
  if (keep.email && remove.email && keep.email !== remove.email) out.push(`the email ${remove.email}`);
  if (address(keep) && address(remove) && address(keep) !== address(remove)) out.push(`the address ${address(remove)}`);
  return out;
}

const cell = { padding: '8px 4px', borderTop: '1px solid #e2e8f0', textAlign: 'left', verticalAlign: 'top', fontSize: '14px', overflowWrap: 'anywhere' } as const;

export function DuplicateReview({ prospectId, onClose }: { prospectId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const addToast = useUIStore((st) => st.addToast);
  const [chosen, setChosen] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data, error } = useQuery<Pair>({
    queryKey: ['sales', 'duplicates', prospectId],
    queryFn: async () => {
      const res = await fetch(`/api/sales/duplicates?id=${prospectId}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not load the two records.');
      return body;
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  const keep = data?.records.find((r) => r.id === chosen) ?? data?.records[0];
  const remove = data?.records.find((r) => r.id !== keep?.id);

  const send = async (body: Record<string, string>, done: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/sales/duplicates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(answer.error || 'Could not save that.');
      addToast({ type: 'success', title: done });
      onClose();
      // The pair itself is settled: only the lists are read again
      await queryClient.invalidateQueries({ queryKey: ['sales'], predicate: (q) => q.queryKey[1] !== 'duplicates' });
    } catch (e) {
      addToast({ type: 'error', title: 'Nothing was changed', message: (e as Error).message });
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Possible duplicate" size="lg">
      {error ? (
        <p role="alert">{(error as Error).message}</p>
      ) : !data || !keep || !remove ? (
        <p>Loading the two records…</p>
      ) : (
        <div style={{ display: 'grid', gap: '12px' }}>
          <p style={{ margin: 0 }}>
            {data.matches.length ? `These two share ${data.matches.map((m) => MATCH_WORDS[m] ?? m).join(' and ')}.` : 'These two were flagged when the second was registered.'}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
              <thead>
                <tr>
                  <th style={{ ...cell, borderTop: 'none', width: '82px' }}>
                    Detail
                  </th>
                  {data.records.map((r) => (
                    <th key={r.id} style={{ ...cell, borderTop: 'none' }}>
                      <label style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', cursor: 'pointer', minHeight: '32px' }}>
                        <input type="radio" name="keep" checked={keep.id === r.id} disabled={busy || confirming} onChange={() => setChosen(r.id)} style={{ marginTop: '4px' }} />
                        <span>
                          {r.full_name}
                          <span style={{ display: 'block', fontWeight: 400, fontSize: '13px' }}>{keep.id === r.id ? 'Keep this one' : 'Merge into the other'}</span>
                        </span>
                      </label>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row.label}>
                    <th scope="row" style={{ ...cell, fontWeight: 600 }}>
                      {row.label}
                    </th>
                    {data.records.map((r) => (
                      <td key={r.id} style={cell}>
                        {row.value(r)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.blocked ? (
            <p role="alert" style={{ margin: 0 }}>
              {data.blocked}
            </p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: '20px', fontSize: '14px', display: 'grid', gap: '4px' }}>
              {whatHappens(keep, remove).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {confirming ? (
            <div role="group" aria-label="Confirm the merge" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
              <strong style={{ flex: '1 1 200px' }}>Merge them? This can’t be undone.</strong>
              <Button variant="primary" disabled={busy} onClick={() => void send({ action: 'merge', keep_id: keep.id, remove_id: remove.id }, `Merged into ${keep.full_name}`)}>
                {busy ? 'Merging…' : 'Yes, merge'}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                Go back
              </Button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {!data.blocked && (
                <Button variant="primary" disabled={busy} onClick={() => setConfirming(true)}>
                  Merge
                </Button>
              )}
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  const other = data.records.find((r) => r.id !== data.flagged_id);
                  if (other) void send({ action: 'not_duplicate', prospect_id: data.flagged_id, other_id: other.id }, 'Both kept: no longer flagged');
                }}
              >
                Not a duplicate
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
