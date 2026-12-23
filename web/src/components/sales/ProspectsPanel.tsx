'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui';
import { useDebounced } from '@/hooks/useCoverage';
import { useUIStore } from '@/stores/ui-store';
import { FOLLOW_UP_CHANNELS, PROSPECT_STAGES, interestLabel, stageLabel } from '@/lib/sales-prospects';
import { salesCell, salesInput, salesSmall } from './AssignmentsPlanner';
import { DuplicateReview } from './DuplicateReview';

/**
 * The team's prospects (docs/phase-2/screens.md "Prospects", AT-3, AT-4): search, a stage filter,
 * consent per channel with its wording version, the owning associate, the next follow-up, and
 * possible duplicates flagged, with Review (merge, or not a duplicate). Export CSV downloads
 * every match for the search and filters, not only the ones on screen.
 */
interface Consent {
  granted: boolean;
  version: string;
  at: string;
}
interface Prospect {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  street: string | null;
  unit: string | null;
  zip: string | null;
  territory_id: string | null;
  stage: string;
  interest: string | null;
  owner_name: string;
  rep_code: string | null;
  duplicate: boolean;
  is_test: boolean;
  created_at: string;
  consent: { phone: Consent | null; email: Consent | null };
  next_follow_up: { due_at: string; channel: string } | null;
}

const when = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' });
const consentText = (label: string, c: Consent | null) => (c ? `${label}: ${c.granted ? 'yes' : 'no'} (${c.version}, ${when(c.at)})` : `${label}: not asked`);

export function ProspectsPanel({ duplicatesFirst = false }: { duplicatesFirst?: boolean }) {
  const [search, setSearch] = useState('');
  const [stage, setStage] = useState('');
  const [onlyDuplicates, setOnlyDuplicates] = useState(duplicatesFirst);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const addToast = useUIStore((st) => st.addToast);
  const q = useDebounced(search.trim(), 400);
  const query = (extra: Record<string, string> = {}, text = q) => {
    const params = new URLSearchParams(extra);
    if (text) params.set('q', text);
    if (stage) params.set('stage', stage);
    if (onlyDuplicates) params.set('duplicates', '1');
    return `/api/sales/prospects?${params}`;
  };
  const { data, isLoading, error } = useQuery<{ prospects: Prospect[]; limited: boolean }>({
    queryKey: ['sales', 'prospects', q, stage, onlyDuplicates],
    queryFn: async () => {
      const res = await fetch(query());
      if (!res.ok) throw new Error('Could not load the prospects.');
      return res.json();
    },
    refetchInterval: 60_000,
  });
  const exportCsv = async () => {
    setExporting(true);
    try {
      // What's in the search box now, even if the list hasn't caught up yet
      const res = await fetch(query({ format: 'csv' }, search.trim()));
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not export the prospects.');
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] ?? 'prospects.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      addToast({ type: 'error', title: 'Not exported', message: (e as Error).message });
    } finally {
      setExporting(false);
    }
  };
  const duplicates = data?.prospects.filter((p) => p.duplicate).length ?? 0;

  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <h2 style={{ color: '#ffffff', fontSize: '18px', margin: 0, flex: '1 1 auto' }}>Prospects</h2>
        <input aria-label="Search prospects" placeholder="Name, phone, email or street" value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...salesInput, minWidth: '240px' }} />
        <select aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value)} style={salesInput}>
          <option value="">Every stage</option>
          {PROSPECT_STAGES.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#e2e8f0', fontSize: '13px', minHeight: '32px' }}>
          <input type="checkbox" checked={onlyDuplicates} onChange={(e) => setOnlyDuplicates(e.target.checked)} />
          Possible duplicates
        </label>
        <button type="button" onClick={() => void exportCsv()} disabled={exporting} style={{ ...salesInput, minHeight: '32px', cursor: 'pointer' }}>
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>
      {duplicates > 0 && (
        <p style={{ ...salesSmall, color: '#fde68a', marginBottom: '8px' }}>
          {duplicates} possible duplicate{duplicates === 1 ? '' : 's'}: the same phone, email or household as another prospect. Choose Review to merge them or keep both.
        </p>
      )}
      {isLoading ? (
        <p style={salesSmall}>Loading the prospects…</p>
      ) : error || !data ? (
        <p style={salesSmall} role="alert">
          {(error as Error)?.message || 'Could not load the prospects.'}
        </p>
      ) : data.prospects.length === 0 ? (
        <p style={salesSmall}>No prospects{q || stage || onlyDuplicates ? ' match' : ' yet'}.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '960px' }}>
            <thead>
              <tr>
                {['Prospect', 'Contact', 'Stage', 'Consent', 'Associate', 'Next follow-up', 'Added'].map((h) => (
                  <th key={h} style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.prospects.map((p) => (
                <tr key={p.id}>
                  <td style={salesCell}>
                    <strong>{p.full_name}</strong>
                    {p.duplicate && (
                      <div style={{ ...salesSmall, color: '#fde68a' }}>
                        Possible duplicate{' '}
                        <button type="button" aria-label={`Review the possible duplicate of ${p.full_name}`} onClick={() => setReviewing(p.id)} style={{ ...salesInput, marginLeft: '4px', cursor: 'pointer' }}>
                          Review
                        </button>
                      </div>
                    )}
                    {p.is_test && <div style={salesSmall}>Field test</div>}
                    <div style={salesSmall}>{[p.street, p.unit, p.zip].filter(Boolean).join(', ')}</div>
                    {p.interest && <div style={salesSmall}>{interestLabel(p.interest)}</div>}
                  </td>
                  <td style={salesCell}>
                    {p.phone && <div>{p.phone}</div>}
                    {p.email && <div style={{ wordBreak: 'break-all' }}>{p.email}</div>}
                  </td>
                  <td style={salesCell}>{stageLabel(p.stage)}</td>
                  <td style={salesCell}>
                    <div style={salesSmall}>{consentText('Call', p.consent.phone)}</div>
                    <div style={salesSmall}>{consentText('Email', p.consent.email)}</div>
                  </td>
                  <td style={salesCell}>
                    {p.owner_name}
                    {p.rep_code && <div style={salesSmall}>{p.rep_code}</div>}
                  </td>
                  <td style={salesCell}>
                    {p.next_follow_up
                      ? `${when(p.next_follow_up.due_at)}, ${FOLLOW_UP_CHANNELS.find((c) => c.key === p.next_follow_up!.channel)?.label ?? p.next_follow_up.channel}`
                      : '—'}
                  </td>
                  <td style={salesCell}>{when(p.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.limited && <p style={{ ...salesSmall, marginTop: '8px' }}>Showing the newest 500. Search to find older ones.</p>}
        </div>
      )}
      {reviewing && <DuplicateReview key={reviewing} prospectId={reviewing} onClose={() => setReviewing(null)} />}
    </Card>
  );
}
