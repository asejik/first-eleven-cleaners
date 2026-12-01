'use client';

import { Suspense, useState, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { useIntakeQueue } from '@/hooks/useIntake';
import { Button, Badge, Loader, Modal, RefreshButton, ButtonLink } from '@/components/ui';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { useAuth } from '@/hooks/useAuth';
import { ROUTES } from '@/lib/constants';
import { IntakeTicketWorkspace, MatchReadyChecklist } from '@/components/mission-control';
import { PlantHandover } from '@/components/mission-control/PlantHandover';
import styles from './page.module.css';
import { orderTypeLabel } from '@/lib/order-labels';

export default function CentralIntakePage() {
  return (
    <Suspense fallback={<Loader fullScreen text="Loading plant intake queue..." />}>
      <IntakeStation />
    </Suspense>
  );
}

function IntakeStation() {
  // From the driver screen (client 2026-12-01): ?van=1 is "Arrived at plant" (one bag at a
  // time), ?collect=<order> is "Collect from plant" (that order's Match-Ready Check)
  const params = useSearchParams();
  const vanMode = params.get('van') === '1';
  const collectId = params.get('collect');
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { data, isLoading, error, refetch } = useIntakeQueue();
  const queue = useMemo(() => data?.queue || [], [data?.queue]);
  const intakeHistory = useMemo(() => data?.intakeHistory || [], [data?.intakeHistory]);
  const todayIntakeCount = data?.todayIntakeCount || 0;
  // At the plant or back for the Match-Ready Check (client 2026-10-14)
  const matchReadyList = useMemo(() => data?.matchReady || [], [data?.matchReady]);
  const handoverList = useMemo(() => data?.handover || [], [data?.handover]);
  const [activeQueueTab, setActiveQueueTab] = useState<'queue' | 'handover' | 'history' | 'match_ready'>(collectId ? 'match_ready' : 'queue');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(collectId);

  // Expanded Zoom Photo Modal
  const [zoomPhotoUrl, setZoomPhotoUrl] = useState<string | null>(null);

  const displayList =
    activeQueueTab === 'queue' ? queue : activeQueueTab === 'handover' ? handoverList : activeQueueTab === 'match_ready' ? matchReadyList : intakeHistory;
  // A chosen order is never swapped for another while its list reloads: forms save to what's shown
  const selectedOrder = selectedOrderId ? displayList.find((o) => o.id === selectedOrderId) || null : displayList[0] || null;
  const vanBags = queue.length + handoverList.length;

  return (
    <AuthGuard allowedRoles={['admin', 'intake_staff', 'driver']}>
      <div className={styles.page}>
        <div className={styles.container}>
          {/* Header */}
          <div className={styles.headerRow}>
            <div className={styles.brandArea}>
              <Image
                src="/icon.webp"
                alt="First Eleven"
                width={42}
                height={42}
                style={{ borderRadius: '8px', objectFit: 'cover' }}
              />
              <div>
                <h1 className={styles.title}>Central Intake Station</h1>
                <p className={styles.subtitle}>Digital Weighing, Garment Passport Itemization &amp; Photo Verification</p>
              </div>
            </div>
            <div className={styles.navLinks}>
              <RefreshButton
                onRefresh={refetch}
                size="sm"
                variant="glass"
              />
              {isAdmin ? (
                <>
                  <ButtonLink href={ROUTES.missionControl} variant="outlineLight" size="sm">
                    ← Mission Control Ops
                  </ButtonLink>
                  <ButtonLink href={`${ROUTES.dashboard}?view=customer`} variant="ghostLight" size="sm">
                    Customer View
                  </ButtonLink>
                </>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Badge variant="delivered" size="md">
                    ⚖️ Today&apos;s Inspected: {todayIntakeCount} Bags
                  </Badge>
                </div>
              )}
            </div>
          </div>

          {isLoading ? (
            <Loader text="Loading plant intake queue..." />
          ) : (
            <div className={styles.workspaceGrid}>
              {/* Left Queue Column */}
              <div className={styles.queueCol} style={vanMode ? { display: 'none' } : undefined}>
                <div style={{ display: 'flex', gap: '8px', marginBottom: 'var(--space-3)' }}>
                  <button
                    type="button"
                    onClick={() => { setActiveQueueTab('queue'); setSelectedOrderId(null); }}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-md)',
                      fontSize: 'var(--text-xs)',
                      fontWeight: 'bold',
                      border: 'none',
                      cursor: 'pointer',
                      background: activeQueueTab === 'queue' ? 'var(--color-gold)' : 'rgba(255,255,255,0.06)',
                      color: activeQueueTab === 'queue' ? '#0f172a' : '#94a3b8',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    Queue ({queue.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => { setActiveQueueTab('handover'); setSelectedOrderId(null); }}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-md)',
                      fontSize: 'var(--text-xs)',
                      fontWeight: 'bold',
                      border: 'none',
                      cursor: 'pointer',
                      background: activeQueueTab === 'handover' ? 'var(--color-gold)' : 'rgba(255,255,255,0.06)',
                      color: activeQueueTab === 'handover' ? '#0f172a' : '#94a3b8',
                    }}
                  >
                    To Plant ({handoverList.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => { setActiveQueueTab('history'); setSelectedOrderId(null); }}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-md)',
                      fontSize: 'var(--text-xs)',
                      fontWeight: 'bold',
                      border: 'none',
                      cursor: 'pointer',
                      background: activeQueueTab === 'history' ? 'var(--color-gold)' : 'rgba(255,255,255,0.06)',
                      color: activeQueueTab === 'history' ? '#0f172a' : '#94a3b8',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    History ({intakeHistory.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => { setActiveQueueTab('match_ready'); setSelectedOrderId(null); }}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-md)',
                      fontSize: 'var(--text-xs)',
                      fontWeight: 'bold',
                      border: 'none',
                      cursor: 'pointer',
                      background: activeQueueTab === 'match_ready' ? 'var(--color-gold)' : 'rgba(255,255,255,0.06)',
                      color: activeQueueTab === 'match_ready' ? '#0f172a' : '#94a3b8',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    Match-Ready ({matchReadyList.filter((o) => o.status === 'match_ready_check').length})
                  </button>
                </div>

                <div className={styles.queueHeader}>
                  <span>{activeQueueTab === 'queue' ? 'Awaiting Intake' : activeQueueTab === 'handover' ? 'Hand to Plant' : activeQueueTab === 'match_ready' ? 'At the Plant / In the Check' : 'Processed Intake'}</span>
                  <Badge variant={activeQueueTab === 'history' ? 'delivered' : 'warning'}>
                    {activeQueueTab === 'queue'
                      ? `${queue.length} Ready`
                      : activeQueueTab === 'handover'
                        ? `${handoverList.length} Waiting`
                      : activeQueueTab === 'match_ready'
                        ? `${matchReadyList.filter((o) => o.status === 'match_ready_check').length} In Check`
                        : `${todayIntakeCount} Today`}
                  </Badge>
                </div>

                <div className={styles.queueList}>
                  {error ? (
                    <div
                      style={{
                        backgroundColor: 'rgba(239, 68, 68, 0.15)',
                        border: '1px solid #EF4444',
                        borderRadius: 'var(--radius-md)',
                        padding: '12px',
                        color: '#FCA5A5',
                        fontSize: 'var(--text-xs)',
                      }}
                    >
                      <strong style={{ display: 'block', color: '#F87171', marginBottom: '4px' }}>
                        ⚠️ Queue Authorization Issue
                      </strong>
                      {(error as Error).message}
                    </div>
                  ) : displayList.length === 0 ? (
                    <p style={{ fontSize: 'var(--text-xs)', color: '#cbd5e1', lineHeight: '1.5' }}>
                      {activeQueueTab === 'queue'
                        ? 'No incoming bags awaiting intake. Bags will appear here as soon as drivers confirm pickup.'
                        : activeQueueTab === 'handover'
                          ? 'Nothing waiting to be handed to the plant.'
                        : activeQueueTab === 'match_ready'
                          ? 'No orders at the plant or waiting for their Match-Ready Check.'
                          : 'No orders processed through intake yet today.'}
                    </p>
                  ) : (
                    displayList.map((order) => {
                      const isSelected = selectedOrder?.id === order.id;
                      const orderNum = order.order_number || order.id.slice(0, 8);
                      return (
                        <button
                          key={order.id}
                          type="button"
                          className={`${styles.queueCard} ${isSelected ? styles.queueCardActive : ''}`}
                          onClick={() => setSelectedOrderId(order.id)}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2px' }}>
                            <span className={styles.queueCardNum}>#{orderNum}</span>
                            {activeQueueTab === 'history' && order.updated_at && (
                              <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                                {new Date(order.updated_at).toLocaleDateString([], { month: 'short', day: 'numeric' })} • {new Date(order.updated_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })}
                              </span>
                            )}
                          </div>
                          <span className={styles.queueCustomer}>{order.customer?.full_name || 'Customer'}</span>
                          <span className={styles.queueMeta}>
                            {orderTypeLabel(order.order_type)} • {order.weight_lbs ? `${order.weight_lbs} lbs` : '—'} • {order.status.replace('_', ' ')}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Active Workspace Column */}
              <div style={{ flex: 1, ...(vanMode ? { gridColumn: '1 / -1' } : {}) }}>
                {vanMode && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px', color: '#ffffff' }}>
                    <strong>{vanBags === 0 ? 'All bags are with the plant.' : `At the plant: ${vanBags} bag${vanBags === 1 ? '' : 's'} left`}</strong>
                    <span style={{ display: 'flex', gap: '8px' }}>
                      {handoverList.length > 0 && activeQueueTab === 'queue' && (
                        <Button variant="outlineGold" size="sm" onClick={() => { setActiveQueueTab('handover'); setSelectedOrderId(null); }}>
                          Hand to plant ({handoverList.length})
                        </Button>
                      )}
                      <ButtonLink href={ROUTES.staffDriver} variant="outlineLight" size="sm">Back to my route</ButtonLink>
                    </span>
                  </div>
                )}
                {error ? (
                  <div style={{ padding: '60px', textAlign: 'center', background: '#1e293b', borderRadius: 'var(--radius-2xl)', color: '#F87171' }}>
                    <strong style={{ display: 'block', fontSize: 'var(--text-base)', marginBottom: '8px' }}>Queue Authorization Blocked</strong>
                    {(error as Error).message}
                  </div>
                ) : selectedOrder && activeQueueTab === 'handover' ? (
                  <PlantHandover key={selectedOrder.id} order={selectedOrder} onDone={() => { setActiveQueueTab('queue'); setSelectedOrderId(null); }} />
                ) : selectedOrder && activeQueueTab === 'match_ready' ? (
                  <div style={{ display: 'grid', gap: '12px' }}>
                    <div style={{ color: '#ffffff' }}>
                      <strong style={{ fontSize: '18px' }}>#{selectedOrder.order_number || selectedOrder.id.slice(0, 8)}</strong>{' '}
                      <span style={{ color: '#cbd5e1' }}>
                        {selectedOrder.customer?.full_name || 'Customer'} • {selectedOrder.status === 'match_ready_check' ? 'In the Match-Ready Check' : 'At the plant'}
                      </span>
                    </div>
                    <MatchReadyChecklist key={selectedOrder.id} orderId={selectedOrder.id} phase="return" />
                  </div>
                ) : selectedOrder ? (
                  <IntakeTicketWorkspace
                    key={selectedOrder.id}
                    order={selectedOrder}
                    onIntakeCompleted={() => {
                      // Next step for the same bag: hand it to the plant
                      setActiveQueueTab('handover');
                      setSelectedOrderId(selectedOrder.id);
                    }}
                    onZoomPhoto={(url) => setZoomPhotoUrl(url)}
                  />
                ) : (
                  <div style={{ padding: '60px', textAlign: 'center', background: '#1e293b', borderRadius: 'var(--radius-2xl)', color: '#cbd5e1' }}>
                    Select an order from the queue on the left to begin intake check.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Lightbox Zoom Modal */}
          <Modal
            isOpen={Boolean(zoomPhotoUrl)}
            onClose={() => setZoomPhotoUrl(null)}
            title="📸 High-Resolution Intake Photo"
            size="lg"
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
              {zoomPhotoUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={zoomPhotoUrl}
                  alt="Full intake preview"
                  style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: 'var(--radius-lg)' }}
                />
              )}
              <Button variant="primary" size="sm" onClick={() => setZoomPhotoUrl(null)}>
                Close Photo
              </Button>
            </div>
          </Modal>
        </div>
      </div>
    </AuthGuard>
  );
}
