'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMissionControl, useAdvanceOrderStage, useResolveClaim, usePaymentRecovery, overrideMatchReady } from '@/hooks/useMissionControl';
import { useNotifications } from '@/hooks/useNotifications';
import { Button, Loader } from '@/components/ui';
import { TodayHome } from '@/components/mission-control/TodayHome';
import { IntakeThresholdPanel } from '@/components/mission-control/IntakeThresholdPanel';
import { BookingWindowsPanel } from '@/components/mission-control/BookingWindowsPanel';
import { SalesSwitchPanel } from '@/components/mission-control/SalesSwitchPanel';
import { PlantAddressPanel } from '@/components/mission-control/PlantAddressPanel';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { useUIStore } from '@/stores/ui-store';
import { ORDER_STATUS_MAP, ROUTES, type OrderStatusKey } from '@/lib/constants';
import { requiresCapturedPayment } from '@/lib/order-lifecycle';
import type { Claim } from '@/types';
import {
  OpsHeader,
  KPIStrip,
  KanbanBoard,
  DeliveredArchive,
  ClaimsQueue,
  ClaimResolutionModal,
  NotificationSimulator,
  StaffRoster,
  FinancialsLedger,
  ExpressGovernance,
  ZoneGovernance,
} from '@/components/mission-control';
import { StaffAlertsPanel } from '@/components/mission-control/StaffAlertsPanel';
import styles from './page.module.css';
import { PaymentWatchlists } from '@/components/mission-control/PaymentWatchlists';
import { RoutineMembersPanel } from '@/components/mission-control/RoutineMembersPanel';
import { TerritoriesPanel } from '@/components/mission-control/TerritoriesPanel';
import { RepsPanel } from '@/components/mission-control/RepsPanel';
import { RepPayoutsPanel } from '@/components/mission-control/RepPayoutsPanel';
import { MessageTestsPanel } from '@/components/mission-control/MessageTestsPanel';
import { OrderTwoPanel } from '@/components/mission-control/OrderTwoPanel';
import { SalesLinkCard, SalesTabLink } from '@/components/mission-control/SalesLinkCard';
import { VanReportPanel } from '@/components/mission-control/VanReportPanel';
import { CardReportPanel } from '@/components/mission-control/CardReportPanel';
import { TierDownPanel } from '@/components/mission-control/TierDownPanel';

const STAGES: OrderStatusKey[] = [
  'booked',
  'picked_up',
  'weighed_itemized',
  'in_cleaning',
  'match_ready_check',
  'out_for_delivery',
  'delivered',
];

export default function MissionControlPage() {
  // Today is the owner's home; rules and message tests sit under Settings (client 2026-12-01)
  const [activeTab, setActiveTab] = useState<'today' | 'pipeline' | 'financials' | 'roster' | 'claims' | 'dispatch' | 'routine' | 'order_two' | 'settings'>('today');
  const [settingsView, setSettingsView] = useState<'express' | 'zones' | 'messages' | 'intake' | 'route' | 'windows' | 'sales'>('express');
  const [pipelineSubView, setPipelineSubView] = useState<'board' | 'archive'>('board');
  const { data, isLoading, refetch } = useMissionControl();
  const advanceStage = useAdvanceOrderStage();
  const paymentRecovery = usePaymentRecovery();
  const router = useRouter();
  const resolveClaim = useResolveClaim();
  const { data: notifsData } = useNotifications();
  const addToast = useUIStore((s) => s.addToast);

  // Claim resolution modal state
  const [selectedClaim, setSelectedClaim] = useState<Claim | null>(null);
  const [resolutionText, setResolutionText] = useState('');
  const [refundAmount, setRefundAmount] = useState<string>('');
  const [creditAmount, setCreditAmount] = useState<string>('');

  // Simulator test message state
  const [testEmailRecipient, setTestEmailRecipient] = useState('');
  const [isSendingTestEmail, setIsSendingTestEmail] = useState(false);

  const orders = data?.orders || [];
  const stats = data?.stats;
  const claims = data?.claims || [];
  const notifications = notifsData?.notifications || [];

  // Payment Hold recovery (PR-04)
  const handleRetryCharge = async (orderId: string) => {
    const target = orders.find((o) => o.id === orderId);
    const orderNum = target?.order_number || orderId.slice(0, 8);
    if (!window.confirm(`Charge the card on file again for Order #${orderNum} ($${Number(target?.total || 0).toFixed(2)})?`)) return;
    try {
      const res = await paymentRecovery.mutateAsync({ action: 'retry_charge', order_id: orderId });
      addToast({ type: 'success', title: 'Payment Captured', message: `Order #${orderNum}: $${Number(res.amount).toFixed(2)} charged. Hold cleared.` });
    } catch (err: unknown) {
      addToast({ type: 'error', title: 'Charge Declined', message: (err as Error).message });
    }
  };

  const handleMarkPaid = async (orderId: string) => {
    const target = orders.find((o) => o.id === orderId);
    const orderNum = target?.order_number || orderId.slice(0, 8);
    const squarePaymentId = window.prompt(
      `Order #${orderNum} ($${Number(target?.total || 0).toFixed(2)}): paste the Square payment ID of the payment you took in the Square Dashboard.`
    );
    if (!squarePaymentId) return;
    try {
      await paymentRecovery.mutateAsync({ action: 'mark_paid_external', order_id: orderId, square_payment_id: squarePaymentId });
      addToast({ type: 'success', title: 'Marked Paid', message: `Order #${orderNum} recorded as paid. Hold cleared.` });
    } catch (err: unknown) {
      addToast({ type: 'error', title: 'Could Not Mark Paid', message: (err as Error).message });
    }
  };

  // A move out of the Match-Ready Check that isn't finished: offer the owner's override (a
  // reason, logged), then try again (client 2026-10-14). Returns false when not overridden.
  const advanceWithCheck = async (payload: Parameters<typeof advanceStage.mutateAsync>[0]): Promise<boolean> => {
    try {
      await advanceStage.mutateAsync(payload);
      return true;
    } catch (err: unknown) {
      if (!(err as { requiresMatchReadyOverride?: boolean }).requiresMatchReadyOverride) throw err;
      const reason = window.prompt(`${(err as Error).message}

To send it out anyway, type the reason for the override (it is logged):`);
      if (!reason || !reason.trim()) return false;
      await overrideMatchReady(payload.order_id, reason.trim());
      await advanceStage.mutateAsync(payload);
      return true;
    }
  };

  const handleAdvance = async (orderId: string, currentStage: OrderStatusKey) => {
    const currentIndex = STAGES.indexOf(currentStage);
    if (currentIndex < STAGES.length - 1) {
      const nextStage = STAGES[currentIndex + 1];
      const targetOrder = orders.find((o) => o.id === orderId);

      // Weighing and itemizing happens at the Intake Station, which also charges the card
      if (nextStage === 'weighed_itemized') {
        addToast({
          type: 'info',
          title: 'Use the Intake Station',
          message: 'Weigh and itemize this bag at Intake; that step charges the card on file.',
        });
        router.push(ROUTES.intake);
        return;
      }

      // Payment Guard: an uncharged order needs a Manager Override to enter cleaning/delivery
      if (
        targetOrder &&
        targetOrder.payment_status !== 'charged' &&
        requiresCapturedPayment(nextStage)
      ) {
        const orderNum = targetOrder.order_number || targetOrder.id.slice(0, 8);
        const confirmOverride = window.confirm(
          `⚠️ PAYMENT ALERT: Order #${orderNum} is not paid (payment status: ${String(targetOrder.payment_status || 'unknown').toUpperCase()}, $${Number(targetOrder.total || 0).toFixed(2)}).\n\nAdvancing to ${ORDER_STATUS_MAP[nextStage]?.label || nextStage} without customer payment requires Manager Override.\n\nDo you want to authorize Manager Override to advance this order anyway?`
        );

        if (!confirmOverride) {
          addToast({
            type: 'info',
            title: 'Advancement Cancelled',
            message: `Order #${orderNum} held in ${ORDER_STATUS_MAP[currentStage]?.label || currentStage} pending customer payment.`,
          });
          return;
        }

        try {
          const moved = await advanceWithCheck({
            order_id: orderId,
            new_stage: nextStage,
            manager_override: true,
            override_reason: 'Manager override authorized on Ops Board',
          });
          if (!moved) return;
          addToast({
            type: 'warning',
            title: 'Manager Override Authorized',
            message: `Order #${orderNum} advanced to ${ORDER_STATUS_MAP[nextStage]?.label || nextStage} with unpaid status override.`,
          });
        } catch (err: unknown) {
          addToast({
            type: 'error',
            title: 'Advance Blocked',
            message: (err as Error).message,
          });
        }
        return;
      }

      try {
        const moved = await advanceWithCheck({ order_id: orderId, new_stage: nextStage });
        if (!moved) return;
        addToast({
          type: 'success',
          title: 'Stage Advanced',
          message: `Order advanced to ${ORDER_STATUS_MAP[nextStage]?.label || nextStage} & customer notified.`,
        });
      } catch (err: unknown) {
        addToast({
          type: 'error',
          title: 'Advance Failed',
          message: (err as Error).message,
        });
      }
    }
  };

  const handleResolveClaimSubmit = async () => {
    if (!selectedClaim) return;
    try {
      await resolveClaim.mutateAsync({
        claim_id: selectedClaim.id,
        resolution_notes: resolutionText || 'Resolved under 100% Make It Right guarantee.',
        refund_amount: refundAmount ? parseFloat(refundAmount) : null,
        credit_amount: creditAmount ? parseFloat(creditAmount) : null,
        claim_status: refundAmount ? 'refunded' : 'resolved',
      });

      addToast({
        type: 'success',
        title: 'Claim Resolved',
        message: refundAmount
          ? `Claim #${selectedClaim.id.slice(0, 8)} resolved; $${parseFloat(refundAmount).toFixed(2)} refunded to the customer's card via Square.`
          : creditAmount
            ? `Claim #${selectedClaim.id.slice(0, 8)} resolved; $${parseFloat(creditAmount).toFixed(2)} of account credit added.`
            : `Claim #${selectedClaim.id.slice(0, 8)} updated with Executive Resolution.`,
      });

      setSelectedClaim(null);
      setResolutionText('');
      setRefundAmount('');
      setCreditAmount('');
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: 'Resolution Failed',
        message: (err as Error).message,
      });
    }
  };

  const handleSendTestEmail = async () => {
    if (!testEmailRecipient.trim()) {
      addToast({
        type: 'error',
        title: 'Email Required',
        message: 'Please enter your email address to test Resend.',
      });
      return;
    }

    setIsSendingTestEmail(true);
    try {
      const res = await fetch('/api/notifications/test-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient_email: testEmailRecipient.trim(),
          customer_name: 'DFW Customer',
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to dispatch test email.');
      }

      addToast({
        type: 'success',
        title: 'Email Dispatched via Resend!',
        message: `Test email successfully sent to ${testEmailRecipient.trim()}. Check your inbox!`,
      });
      setTestEmailRecipient('');
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: 'Resend Test Failed',
        message: (err as Error).message,
      });
    } finally {
      setIsSendingTestEmail(false);
    }
  };

  return (
    <AuthGuard allowedRoles={['admin']}>
      <div className={styles.page}>
        <div className={styles.container}>
          <OpsHeader onRefresh={refetch} />

          {isLoading ? (
            <Loader text="Loading live operations data..." />
          ) : (
            <>
              <KPIStrip stats={stats} />

              {/* Mission Control Operational Navigation Bar */}
              <div
                style={{
                  display: 'flex',
                  gap: '8px',
                  borderBottom: '1px solid rgba(255, 255, 255, 0.12)',
                  paddingBottom: '12px',
                  marginBottom: 'var(--space-2)',
                  flexWrap: 'wrap',
                }}
              >
                {[
                  { id: 'today', label: '🏠 Today' },
                  { id: 'pipeline', label: '📋 Order Pipeline', count: orders.length },
                  { id: 'financials', label: '💳 Financials & Transactions' },
                  { id: 'routine', label: '🔄 Routine Members' },
                  { id: 'roster', label: '🚐 Fleet & Staff Roster' },
                  { id: 'claims', label: '🛡️ Claims Queue', count: claims.length },
                  { id: 'dispatch', label: '📡 Messaging Dispatch' },
                  { id: 'order_two', label: '📈 Growth' },
                  { id: 'settings', label: '⚙️ Settings' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id as typeof activeTab)}
                    style={{
                      border: '1px solid',
                      borderColor: activeTab === tab.id ? 'var(--color-gold)' : 'rgba(255, 255, 255, 0.15)',
                      backgroundColor: activeTab === tab.id ? 'var(--color-gold)' : 'rgba(255, 255, 255, 0.05)',
                      color: activeTab === tab.id ? 'var(--color-navy)' : 'var(--color-white)',
                      padding: '8px 16px',
                      borderRadius: 'var(--radius-full)',
                      fontSize: 'var(--text-xs)',
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined && (
                      <span
                        style={{
                          backgroundColor: activeTab === tab.id ? 'rgba(0, 0, 0, 0.2)' : 'rgba(255, 255, 255, 0.15)',
                          padding: '1px 6px',
                          borderRadius: 'var(--radius-full)',
                          fontSize: '10px',
                        }}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                ))}
                <SalesTabLink />
              </div>

              {activeTab === 'today' && (
                <TodayHome
                  orders={orders}
                  claims={claims}
                  onOpenBoard={() => { setPipelineSubView('board'); setActiveTab('pipeline'); }}
                  onOpenClaims={() => setActiveTab('claims')}
                />
              )}

              {activeTab === 'settings' && (
                <div style={{ display: 'grid', gap: '20px' }}>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {([
                      ['express', '⚡ 24-Hr Express Governance'],
                      ['zones', '🗺️ Zone Minimums'],
                      ['messages', '🧪 Message Tests'],
                      ['intake', '⚖️ Intake Limit'],
                      ['route', '🏭 Driver Route'],
                      ['windows', '🕒 Booking Windows'],
                      ['sales', '🎯 Sales Tools'],
                    ] as const).map(([id, label]) => (
                      <Button key={id} variant={settingsView === id ? 'primary' : 'outlineLight'} size="sm" aria-pressed={settingsView === id} onClick={() => setSettingsView(id)}>
                        {label}
                      </Button>
                    ))}
                  </div>
                  {settingsView === 'express' && <ExpressGovernance orders={orders} onRefresh={refetch} />}
                  {settingsView === 'zones' && (
                    <>
                      <ZoneGovernance />
                      <TierDownPanel />
                    </>
                  )}
                  {/* A/B message tests (client 2026-10-14) */}
                  {settingsView === 'messages' && <MessageTestsPanel />}
                  {settingsView === 'intake' && <IntakeThresholdPanel />}
                  {settingsView === 'route' && <PlantAddressPanel />}
                  {settingsView === 'windows' && <BookingWindowsPanel />}
                  {settingsView === 'sales' && <SalesSwitchPanel />}
                </div>
              )}

              {activeTab === 'pipeline' && (
                <div>
                  <PaymentWatchlists orders={orders} />
                  {/* Pipeline View Mode Selector */}
                  <div
                    style={{
                      display: 'flex',
                      gap: '8px',
                      marginBottom: '16px',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setPipelineSubView('board')}
                      style={{
                        background: pipelineSubView === 'board' ? '#131d35' : 'transparent',
                        border: '1px solid',
                        borderColor: pipelineSubView === 'board' ? 'var(--color-gold)' : '#334155',
                        color: pipelineSubView === 'board' ? '#ffffff' : '#94a3b8',
                        padding: '6px 14px',
                        borderRadius: 'var(--radius-full)',
                        fontSize: 'var(--text-xs)',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <span>⚡ Live Active Board</span>
                      <span
                        style={{
                          background: pipelineSubView === 'board' ? 'rgba(201, 161, 74, 0.2)' : '#1e293b',
                          color: pipelineSubView === 'board' ? 'var(--color-gold)' : '#94a3b8',
                          padding: '1px 7px',
                          borderRadius: 'var(--radius-full)',
                          fontSize: '10px',
                          fontWeight: 800,
                        }}
                      >
                        {orders.filter((o) => o.status !== 'delivered').length} active
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPipelineSubView('archive')}
                      style={{
                        background: pipelineSubView === 'archive' ? 'rgba(16, 185, 129, 0.15)' : 'transparent',
                        border: '1px solid',
                        borderColor: pipelineSubView === 'archive' ? '#10b981' : '#334155',
                        color: pipelineSubView === 'archive' ? '#34d399' : '#94a3b8',
                        padding: '6px 14px',
                        borderRadius: 'var(--radius-full)',
                        fontSize: 'var(--text-xs)',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <span>📦 Delivered & Completed Archive</span>
                      <span
                        style={{
                          background: pipelineSubView === 'archive' ? 'rgba(16, 185, 129, 0.3)' : '#1e293b',
                          color: pipelineSubView === 'archive' ? '#34d399' : '#94a3b8',
                          padding: '1px 7px',
                          borderRadius: 'var(--radius-full)',
                          fontSize: '10px',
                          fontWeight: 800,
                        }}
                      >
                        {orders.filter((o) => o.status === 'delivered').length} completed
                      </span>
                    </button>
                  </div>

                  {data?.active_truncated && (
                    <p role="status" style={{ color: '#fbbf24', fontSize: 'var(--text-xs)', fontWeight: 700, margin: '0 0 var(--space-3)' }}>
                      Showing the first 500 of {data.active_total} active orders, earliest pickup first.
                    </p>
                  )}

                  {pipelineSubView === 'board' ? (
                    <KanbanBoard
                      stages={STAGES}
                      orders={orders}
                      onAdvance={handleAdvance}
                      isAdvancing={advanceStage.isPending}
                      onRetryCharge={handleRetryCharge}
                      onMarkPaid={handleMarkPaid}
                      isRecoveringPayment={paymentRecovery.isPending}
                      onViewArchive={() => setPipelineSubView('archive')}
                    />
                  ) : (
                    <DeliveredArchive
                      orders={orders}
                      onBackToPipeline={() => setPipelineSubView('board')}
                    />
                  )}
                </div>
              )}

              {activeTab === 'financials' && (
                <FinancialsLedger />
              )}

              {activeTab === 'roster' && (
                <StaffRoster />
              )}

              {activeTab === 'claims' && (
                <ClaimsQueue
                  claims={claims}
                  onSelectClaim={(claim) => {
                    setSelectedClaim(claim);
                    setResolutionText(claim.resolution_notes || '');
                    setRefundAmount(claim.refund_amount ? String(claim.refund_amount) : '');
                  }}
                />
              )}

              {activeTab === 'dispatch' && (
                <div style={{ display: 'grid', gap: '20px' }}>
                  <StaffAlertsPanel />
                  <NotificationSimulator
                    notifications={notifications}
                    testEmailRecipient={testEmailRecipient}
                    setTestEmailRecipient={setTestEmailRecipient}
                    isSendingTestEmail={isSendingTestEmail}
                    onSendTestEmail={handleSendTestEmail}
                  />
                </div>
              )}

              {activeTab === 'routine' && (
                <div style={{ display: 'grid', gap: '20px' }}>
                  <RoutineMembersPanel />
                  <TerritoriesPanel />
                  <RepsPanel />
                </div>
              )}

              {/* The van wrap, VAN-01 (client 2026-10-23), the $15 card per rep (2026-12-18), the reps' weekly payouts, then the order-two rate (client 2026-10-14) */}
              {activeTab === 'order_two' && (
                <div style={{ display: 'grid', gap: '16px' }}>
                  <SalesLinkCard />
                  <VanReportPanel />
                  <CardReportPanel />
                  <RepPayoutsPanel />
                  <OrderTwoPanel />
                </div>
              )}
            </>
          )}

          <ClaimResolutionModal
            selectedClaim={selectedClaim}
            onClose={() => setSelectedClaim(null)}
            resolutionText={resolutionText}
            setResolutionText={setResolutionText}
            refundAmount={refundAmount}
            creditAmount={creditAmount}
            setCreditAmount={setCreditAmount}
            setRefundAmount={setRefundAmount}
            onSubmit={handleResolveClaimSubmit}
            isLoading={resolveClaim.isPending}
          />
        </div>
      </div>
    </AuthGuard>
  );
}
