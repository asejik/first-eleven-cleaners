'use client';

import { AuthGuard } from '@/components/auth/AuthGuard';
import { Card } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';

/**
 * The Sales Command Center (Phase 2, docs/phase-2/screens.md). This first version is the
 * shell; assignments, prospects, the team board and the leaderboard are added to it in turn.
 */
export function SalesCommandCenter() {
  return (
    <AuthGuard allowedRoles={['admin', 'sales_manager']}>
      <CommandCenter />
    </AuthGuard>
  );
}

function CommandCenter() {
  const { user } = useAuth();
  return (
    <main style={{ minHeight: '100vh', background: '#0b1220', padding: '32px 16px' }}>
      <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'grid', gap: '16px' }}>
        <h1 style={{ color: '#ffffff', fontSize: '24px', fontWeight: 800, margin: 0 }}>Sales Command Center</h1>
        <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
          <p style={{ color: '#e2e8f0', margin: '0 0 8px' }}>
            {user?.full_name ? `Welcome, ${user.full_name.split(' ')[0]}.` : 'Welcome.'} Sales tools are switched on for you.
          </p>
          <p style={{ color: '#94a3b8', fontSize: '13px', margin: 0 }}>
            Daily assignments, prospects, follow-ups, the team board and the leaderboard will appear here as each one is finished.
          </p>
        </Card>
      </div>
    </main>
  );
}
