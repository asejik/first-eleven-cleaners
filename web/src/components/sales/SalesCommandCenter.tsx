'use client';

import { useState } from 'react';
import { Target } from 'lucide-react';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { useAuth } from '@/hooks/useAuth';
import { AssignmentsPlanner } from './AssignmentsPlanner';
import { AssociatesPanel } from './AssociatesPanel';
import { ConversionsPanel } from './ConversionsPanel';
import { CoveragePanel } from './CoveragePanel';
import { MaterialsPanel } from './MaterialsPanel';
import { NeighbourhoodsPanel } from './NeighbourhoodsPanel';
import { ProspectsPanel } from './ProspectsPanel';
import { OverviewPanel, type OverviewTarget } from './OverviewPanel';
import { PipelinePanel } from './PipelinePanel';
import { FollowUpsPanel } from './FollowUpsPanel';
import { VisitsTodayPanel } from './VisitsTodayPanel';

/**
 * The Sales Command Center (Phase 2, docs/phase-2/screens.md): the Overview first, then the
 * daily plan, the team's visits, door coverage, prospects and pipeline, follow-ups, the reports and the stock.
 */
const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'plan', label: 'Assignments' },
  { id: 'visits', label: 'Visits' },
  { id: 'coverage', label: 'Coverage' },
  { id: 'prospects', label: 'Prospects' },
  { id: 'pipeline', label: 'Pipeline' },
  { id: 'follow-ups', label: 'Follow-ups' },
  { id: 'associates', label: 'Associates' },
  { id: 'conversions', label: 'Conversions' },
  { id: 'materials', label: 'Materials' },
  { id: 'areas', label: 'Neighbourhoods' },
] as const;
type Tab = (typeof TABS)[number]['id'];

export function SalesCommandCenter() {
  return (
    <AuthGuard allowedRoles={['admin', 'sales_manager']}>
      <CommandCenter />
    </AuthGuard>
  );
}

function CommandCenter() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('overview');
  const [duplicatesFirst, setDuplicatesFirst] = useState(false);
  /** A button on the Overview: opens the tab it names, and moves the keyboard there with it. */
  const openFromOverview = (target: OverviewTarget) => {
    const next: Tab = target === 'duplicates' ? 'prospects' : target;
    setDuplicatesFirst(target === 'duplicates');
    setTab(next);
    document.getElementById(`sales-tab-${next}`)?.focus();
  };
  return (
    <main style={{ minHeight: '100vh', background: '#0b1220', padding: '32px 16px' }}>
      {/* minmax(0, …): a wide table scrolls inside its card instead of widening the page on a phone */}
      <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
          <div>
            <p style={{ color: '#C9A14A', fontSize: '11px', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', margin: 0 }}>First Eleven Cleaners</p>
            <h1 style={{ color: '#C9A14A', fontSize: '24px', fontWeight: 800, margin: '2px 0 0' }}>Sales Command Center</h1>
            <p style={{ color: '#cbd5e1', fontSize: '13px', margin: '4px 0 0' }}>Mission 1,000 · Customer Acquisition &amp; Territory Growth</p>
            <p style={{ color: '#94a3b8', fontSize: '13px', margin: '4px 0 0' }}>
              {user?.full_name ? `Welcome, ${user.full_name.split(' ')[0]}.` : 'Welcome.'}
            </p>
          </div>
          <Target aria-hidden="true" size={28} color="#C9A14A" style={{ flex: '0 0 auto', marginTop: '4px' }} />
        </div>
        <div role="tablist" aria-label="Sales Command Center" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {TABS.map((t) => (
            <button
              key={t.id}
              id={`sales-tab-${t.id}`}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => {
                setDuplicatesFirst(false);
                setTab(t.id);
              }}
              style={{
                minHeight: '40px',
                padding: '8px 16px',
                borderRadius: '999px',
                fontSize: '13px',
                border: `1px solid ${tab === t.id ? '#C9A14A' : '#24304a'}`,
                background: tab === t.id ? '#C9A14A' : '#131c2e',
                color: tab === t.id ? '#0B1F3A' : '#e2e8f0',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === 'overview' && <OverviewPanel onOpen={openFromOverview} />}
        {tab === 'pipeline' && <PipelinePanel />}
        {tab === 'plan' && <AssignmentsPlanner />}
        {tab === 'visits' && <VisitsTodayPanel />}
        {tab === 'coverage' && <CoveragePanel />}
        {tab === 'prospects' && <ProspectsPanel duplicatesFirst={duplicatesFirst} />}
        {tab === 'follow-ups' && <FollowUpsPanel />}
        {tab === 'associates' && <AssociatesPanel />}
        {tab === 'conversions' && <ConversionsPanel />}
        {tab === 'materials' && <MaterialsPanel />}
        {tab === 'areas' && <NeighbourhoodsPanel />}
      </div>
    </main>
  );
}
