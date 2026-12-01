'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '@/components/ui';
import { SUPPORT_PHONE } from '@/lib/constants';

/**
 * A final total above the card hold, waiting for the customer (client 2026-12-01). Shown on
 * the tracking page (reached from the message) and the dashboard order page.
 */
export function TotalApprovalCard({ orderId, total, status }: { orderId: string; total: number; status?: string | null }) {
  const queryClient = useQueryClient();
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (status !== 'awaiting' && status !== 'declined') return null;

  const decide = async (decision: 'approve' | 'decline') => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/orders/${orderId}/total`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, total }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `That didn't go through. Please call us at ${SUPPORT_PHONE}.`);
      setAnswer(data.message);
      queryClient.invalidateQueries({ queryKey: ['order', orderId] });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card variant="bordered" padding="lg" style={{ marginBottom: 'var(--space-6)', borderColor: 'var(--color-gold)' }}>
      <h2 style={{ fontSize: 'var(--text-lg)', margin: 0 }}>Your OK is needed: ${total.toFixed(2)}</h2>
      <p style={{ margin: 'var(--space-2) 0 var(--space-4)' }}>
        After counting your order, the total is higher than the amount held on your card. We haven&apos;t charged you. Your order can be
        delivered once you approve.
        {status === 'declined' && ` You declined it; we'll call you, or you can still approve it here.`}
      </p>
      {answer ? (
        <p role="status" style={{ margin: 0 }}>{answer}</p>
      ) : (
        <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
          <Button variant="primary" onClick={() => decide('approve')} disabled={busy}>
            Approve ${total.toFixed(2)}
          </Button>
          {status === 'awaiting' && (
            <Button variant="outline" onClick={() => decide('decline')} disabled={busy}>
              Decline
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" style={{ color: 'var(--color-error)', margin: 'var(--space-2) 0 0' }}>
          {error}
        </p>
      )}
    </Card>
  );
}
