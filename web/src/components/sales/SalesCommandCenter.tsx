'use client';

import { useState } from 'react';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { useAuth } from '@/hooks/useAuth';
import { AssignmentsPlanner } from './AssignmentsPlanner';
import { AssociatesPanel } from './AssociatesPanel';
import { ConversionsPanel } from './ConversionsPanel';
import { MaterialsPanel } from './MaterialsPanel';
import { NeighbourhoodsPanel } from './NeighbourhoodsPanel';
import { ProspectsPanel } from './ProspectsPanel';
import { FollowUpsPanel } from './FollowUpsPanel';
import { VisitsTodayPanel } from './VisitsTodayPanel';

/**
 * The Sales Command Center (Phase 2, docs/phase-2/screens.md). Built screen by screen: the
 * daily plan, the team's visits, prospects, follow-ups, materials and the neighbourhoods first;
 * the team board follows.
 */
const TABS = [
  { id: 'plan', label: 'Assignments' },
  { id: 'visits', label: 'Visits' },
  { id: 'prospects', label: 'Prospects' },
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
  const [tab, setTab] = useState<Tab>('plan');
  return (
    <main style={{ minHeight: '100vh', background: '#0b1220', padding: '32px 16px' }}>
      <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'grid', gap: '16px' }}>
        <div>
          <h1 style={{ color: '#ffffff', fontSize: '24px', fontWeight: 800, margin: 0 }}>Sales Command Center</h1>
          <p style={{ color: '#94a3b8', fontSize: '13px', margin: '4px 0 0' }}>
            {user?.full_name ? `Welcome, ${user.full_name.split(' ')[0]}.` : 'Welcome.'}
          </p>
        </div>
        <div role="tablist" aria-label="Sales Command Center" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              style={{
                minHeight: '40px',
                padding: '8px 16px',
                borderRadius: '8px',
                border: `1px solid ${tab === t.id ? '#C9A14A' : '#334155'}`,
                background: tab === t.id ? '#C9A14A' : 'transparent',
                color: tab === t.id ? '#0B1F3A' : '#e2e8f0',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === 'plan' && <AssignmentsPlanner />}
        {tab === 'visits' && <VisitsTodayPanel />}
        {tab === 'prospects' && <ProspectsPanel />}
        {tab === 'follow-ups' && <FollowUpsPanel />}
        {tab === 'associates' && <AssociatesPanel />}
        {tab === 'conversions' && <ConversionsPanel />}
        {tab === 'materials' && <MaterialsPanel />}
        {tab === 'areas' && <NeighbourhoodsPanel />}
      </div>
    </main>
  );
}
