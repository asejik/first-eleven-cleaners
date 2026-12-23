'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui';
import { stageLabel } from '@/lib/sales-prospects';
import { texasDate } from '@/lib/texas-time';
import { LoadError, TestNote } from './AssociatesPanel';
import { dayLabel, salesCell, salesSmall } from './AssignmentsPlanner';
import { Tile, salesPanel, tileGrid } from './OverviewPanel';

/** Prospects by stage, then where the customers won went next (docs/phase-2/screens.md "Pipeline"). */
interface Data {
  stages: { key: string; label: string; count: number }[];
  testsShown: boolean;
  testLeftOut: number;
  next: { won: number; fromProspect: number; paid: number; second: number; stillOpen: number; routine: number };
}
interface Prospect {
  id: string;
  full_name: string;
  owner_name: string;
  is_test: boolean;
  created_at: string;
  next_follow_up: { due_at: string } | null;
}
const h2 = { color: '#ffffff', fontSize: '18px', margin: '0 0 8px' } as const;

export function PipelinePanel() {
  const [stage, setStage] = useState('new');
  const { data, error, refetch } = useQuery<Data>({
    queryKey: ['sales', 'pipeline'],
    queryFn: async () => {
      const res = await fetch('/api/sales/pipeline');
      if (!res.ok) throw new Error('Could not load the pipeline.');
      return res.json();
    },
    refetchInterval: 120_000,
  });
  if (error && !data) return <LoadError message={(error as Error).message} onRetry={() => void refetch()} />;
  if (!data) return <p style={salesSmall}>Loading the pipeline…</p>;
  const n = data.next;
  return (
    <>
      <Card variant="bordered" padding="lg" style={salesPanel}>
        <h2 style={h2}>Pipeline</h2>
        <p style={{ ...salesSmall, marginBottom: '12px' }}>
          Choose a stage to see who’s in it. A prospect who books stays at Booked; Customer means they were a customer already when they were registered.
        </p>
        <div style={tileGrid}>
          {data.stages.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={stage === s.key}
              onClick={() => setStage(s.key)}
              style={{ textAlign: 'left', cursor: 'pointer', borderRadius: '10px', padding: '12px 16px', background: '#0b1220', border: `1px solid ${stage === s.key ? '#C9A14A' : '#334155'}` }}
            >
              <span style={{ display: 'block', color: '#ffffff', fontSize: '26px', fontWeight: 800 }}>{s.count.toLocaleString('en-US')}</span>
              <span style={{ color: stage === s.key ? '#C9A14A' : '#e2e8f0', fontSize: '13px' }}>{s.label}</span>
            </button>
          ))}
        </div>
        <StageList stage={stage} testsShown={data.testsShown} />
      </Card>

      <Card variant="bordered" padding="lg" style={salesPanel}>
        <h2 style={h2}>Where they went next</h2>
        <p style={{ ...salesSmall, marginBottom: '12px' }}>Everyone won in the field so far, from a prospect’s link or an associate’s code.</p>
        <div style={tileGrid}>
          <Tile label="Booked" value={n.won} note={`${n.fromProspect} from a prospect’s link`} />
          <Tile label="First order paid" value={n.paid} />
          <Tile label="Second order" value={n.second} note={`Within 21 days; ${n.stillOpen} still ha${n.stillOpen === 1 ? 's' : 've'} time`} />
          <Tile label="On Routine" value={n.routine} note="Active or paused" />
        </div>
        <TestNote count={data.testLeftOut} />
      </Card>
    </>
  );
}

function StageList({ stage, testsShown }: { stage: string; testsShown: boolean }) {
  const { data, error, refetch } = useQuery<{ prospects: Prospect[]; limited: boolean }>({
    queryKey: ['sales', 'prospects', '', stage, false],
    queryFn: async () => {
      const res = await fetch(`/api/sales/prospects?stage=${stage}`);
      if (!res.ok) throw new Error('Could not load the prospects.');
      return res.json();
    },
    refetchInterval: 120_000,
  });
  if (error) return <LoadError message={(error as Error).message} onRetry={() => void refetch()} />;
  if (!data) return <p style={{ ...salesSmall, marginTop: '16px' }}>Loading…</p>;
  const rows = data.prospects.filter((p) => testsShown || !p.is_test);
  return (
    <div style={{ marginTop: '16px' }}>
      <h3 style={{ color: '#ffffff', fontSize: '15px', margin: '0 0 4px' }}>{stageLabel(stage)}</h3>
      {rows.length === 0 ? (
        <p style={salesSmall}>Nobody at this stage.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '420px' }}>
            <thead>
              <tr>{['Prospect', 'Associate', 'Next follow-up', 'Added'].map((h) => <th key={h} scope="col" style={{ ...salesCell, borderTop: 'none', color: '#94a3b8', fontWeight: 600 }}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td style={salesCell}>{p.full_name}{p.is_test ? ' (test)' : ''}</td>
                  <td style={salesCell}>{p.owner_name}</td>
                  <td style={salesCell}>{p.next_follow_up ? dayLabel(texasDate(p.next_follow_up.due_at)) : '—'}</td>
                  <td style={salesCell}>{dayLabel(texasDate(p.created_at))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.limited && <p style={{ ...salesSmall, marginTop: '8px' }}>Showing the newest 500.</p>}
    </div>
  );
}
