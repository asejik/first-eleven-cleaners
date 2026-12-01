'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { ENV_FEE_LABEL, SALES_TAX_LABEL } from '@/lib/published-prices';
import Link from 'next/link';
import { useOrderDetail, useCancelOrder, isNotFoundError } from '@/hooks/useOrders';
import { useOrderClaims } from '@/hooks/useClaims';
import { useUIStore } from '@/stores/ui-store';
import { Ban, CircleCheck, ClipboardList, Lightbulb, MessageSquare, Receipt, ShieldCheck, Timer, TriangleAlert } from 'lucide-react';
import { Button, Card, Badge, Loader, Modal, ButtonLink, Icon } from '@/components/ui';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { GarmentPassportTimeline } from '@/components/orders/GarmentPassportTimeline';
import { calculateOrderFinancials, ORDER_STATUSES, ROUTES, SUPPORT_PHONE, EXTENDED_REACH_LABEL } from '@/lib/constants';
import { PROGRESS_STAGES, progressIndex, formatDeliveryDate, isDeliveryLate, deliveredOnDate } from '@/lib/order-progress';
import { CancelledOrderPanel } from '@/components/orders/CancelledOrderPanel';
import { QuoteApprovalCard } from '@/components/orders/QuoteApprovalCard';
import { TotalApprovalCard } from '@/components/orders/TotalApprovalCard';
import { GoogleReviewCard } from '@/components/orders/GoogleReviewCard';
import styles from './page.module.css';
import { garmentLabel, isCharged, publicActor } from '@/lib/order-labels';

export default function OrderDetailPage() {
  const routeParams = useParams();
  const id = (routeParams?.id as string) || '';
  const { data, isLoading, error, refetch } = useOrderDetail(id);
  const { data: claimsData } = useOrderClaims(id);
  const cancelOrderMutation = useCancelOrder();
  const addToast = useUIStore((s) => s.addToast);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  // A late cancel's fee (or waiver), shown before the customer confirms (client 2026-10-08)
  const [lateFeeNotice, setLateFeeNotice] = useState<{ message: string; fee: number; waived: boolean } | null>(null);

  if (isLoading) {
    return <Loader fullScreen text="Loading live garment status..." />;
  }

  if (error && !isNotFoundError(error)) {
    // A failed load (rate limit, outage, no signal) is not a missing order (P05 AR-10)
    return (
      <div className={styles.errorContainer}>
        <h2>We couldn&apos;t load this order</h2>
        <p>Please check your connection and try again. If it keeps happening, call us at {SUPPORT_PHONE}.</p>
        <Button variant="primary" onClick={() => refetch()}>
          Try Again
        </Button>
      </div>
    );
  }

  if (error || !data?.order) {
    return (
      <div className={styles.errorContainer}>
        <h2>Order Not Found</h2>
        <p>Could not locate the requested order details.</p>
        <ButtonLink href={ROUTES.dashboard} variant="primary">Return to Dashboard</ButtonLink>
      </div>
    );
  }

  const order = data.order;
  const currentStageIndex = progressIndex(order.status);
  const isCancelled = order.status === 'cancelled';
  const orderClaims = claimsData?.claims || [];
  const financials = calculateOrderFinancials({
    subtotal: order.subtotal,
    discountAmount: order.discount_amount || 0,
    extendedReachFee: Number(order.extended_reach_fee) || 0,
  });

  // Judged in Dallas time, not on the phone's clock (P05 AR-10)
  const isDelayed = isDeliveryLate(order);

  const handleConfirmCancel = async () => {
    try {
      const result = await cancelOrderMutation.mutateAsync({ orderId: order.id, confirmLateFee: Boolean(lateFeeNotice) });
      setIsCancelModalOpen(false);
      setLateFeeNotice(null);
      addToast({
        type: 'success',
        title: 'Pickup Cancelled',
        message: result?.lateCancel?.status && result.lateCancel.status !== 'none' && result.lateCancel.status !== 'waived'
          ? result.message
          : 'Your pickup has been successfully cancelled. Zero charges were applied.',
      });
    } catch (err: unknown) {
      // Under 2 hours before the window: show the fee and ask again (client 2026-10-08)
      if ((err as { code?: string }).code === 'LATE_CANCEL_FEE') {
        setLateFeeNotice({ message: (err as Error).message, fee: (err as { fee?: number }).fee ?? 0, waived: Boolean((err as { waived?: boolean }).waived) });
        return;
      }
      addToast({
        type: 'error',
        title: 'Cancellation Failed',
        message: (err as Error).message || 'Could not cancel pickup. Please try again.',
      });
    }
  };

  return (
    <AuthGuard allowedRoles={['admin', 'customer']}>
      <div className={styles.page}>
        <div className={styles.container}>
        {/* Top Breadcrumb Nav */}
        <div className={styles.navRow}>
          <Link href={ROUTES.dashboard} className={styles.backLink}>
            ← Back to Dashboard
          </Link>
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            {order.status === 'booked' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsCancelModalOpen(true)}
                style={{ borderColor: 'var(--color-error)', color: 'var(--color-error)' }}
              >
                <Icon icon={Ban} /> Cancel Pickup
              </Button>
            )}
            <ButtonLink href={ROUTES.claim(order.id)} variant="outline" size="sm">
              <Icon icon={ShieldCheck} /> Make It Right Claim
            </ButtonLink>
          </div>
        </div>

        {/* Quotes waiting for the customer's OK (Parts B-D) */}
        <TotalApprovalCard orderId={order.id} total={Number(order.total) || 0} status={order.total_approval} />
        <QuoteApprovalCard orderId={order.id} items={order.items || []} />

        {order.status === 'delivered' && <GoogleReviewCard />}

        {/* Order Hero Card */}
        <Card variant="bordered" padding="lg" className={styles.headerCard}>
          <div className={styles.headerTop}>
            <div>
              <span className={styles.orderIdLabel}>Order #{order.order_number || order.id.slice(0, 8)}</span>
              <h1 className={styles.orderTitle}>
                {order.order_type === 'wash_fold'
                  ? 'Wash & Fold'
                  : order.order_type === 'dry_clean'
                  ? 'Dry Cleaning'
                  : 'Wash & Fold + Dry Cleaning'}
              </h1>
            </div>
            <Badge
              variant={
                order.status === 'delivered'
                  ? 'delivered'
                  : order.status === 'in_cleaning' || order.status === 'match_ready_check'
                  ? 'cleaning'
                  : order.status === 'out_for_delivery'
                  ? 'out_for_delivery'
                  : order.status === 'weighed_itemized'
                  ? 'weighed'
                  : order.status === 'cancelled'
                  ? 'error'
                  : 'booked'
              }
              size="md"
              dot
            >
              {ORDER_STATUSES.find((s) => s.key === order.status)?.label || order.status}
            </Badge>
          </div>

          {/* A cancelled order shows what happened instead of a delivery estimate (P05 AR-04) */}
          {isCancelled ? (
            <CancelledOrderPanel pickupDate={order.pickup_date} />
          ) : (
            <div
              className={styles.countdownBox}
              style={
                isDelayed
                  ? { border: '1px solid rgba(245, 158, 11, 0.4)', background: 'rgba(245, 158, 11, 0.05)' }
                  : undefined
              }
            >
              <div className={styles.countdownLeft}>
                <span
                  className={styles.clockIcon}
                  role="img"
                  aria-label={order.status === 'delivered' ? 'Order delivered' : isDelayed ? 'Delivery delayed' : 'Delivery schedule'}
                >
                  <Icon icon={order.status === 'delivered' ? CircleCheck : isDelayed ? TriangleAlert : Timer} />
                </span>
                <div>
                  <strong>
                    {order.status === 'delivered'
                      ? 'Delivered'
                      : isDelayed
                      ? 'Match-Ready Guarantee: Plant Rescheduling In Progress'
                      : 'Match-Ready Guarantee: 2 Business Days'}
                  </strong>
                  <p>
                    {order.status === 'delivered'
                      ? 'Delivered on '
                      : isDelayed
                      ? 'Target delivery was '
                      : 'Target delivery by '}
                    <strong>
                      {order.status === 'delivered'
                        ? formatDeliveryDate(deliveredOnDate(order))
                        : formatDeliveryDate(order.delivery_date, order.delivery_window)}
                    </strong>
                    {order.status === 'delivered'
                      ? ' • 100% Make It Right Protected'
                      : isDelayed
                      ? ' • Concierge operations is actively prioritizing dispatch'
                      : ''}
                  </p>
                </div>
              </div>
              <Badge variant={order.status === 'delivered' ? 'delivered' : isDelayed ? 'warning' : 'success'}>
                {order.status === 'delivered' ? 'Completed' : isDelayed ? 'Delayed' : 'On Schedule'}
              </Badge>
            </div>
          )}
        </Card>

        {!isCancelled && (
          <>
            {/* 6-Stage Timeline (not shown for a cancelled order, P05 AR-04) */}
            <Card variant="bordered" padding="lg" className={styles.trackerWrapper}>
              <div className={styles.trackerStages}>
                {PROGRESS_STAGES.map((stage, idx) => {
                  const isPassed = idx <= currentStageIndex;
                  const isCurrent = idx === currentStageIndex;
                  return (
                    <div
                      key={stage.key}
                      className={`${styles.stageCol} ${isPassed ? styles.passedStage : ''} ${isCurrent ? styles.currentStage : ''}`}
                    >
                      <div
                        className={styles.stageIconCircle}
                        role="img"
                        aria-label={`${stage.label} stage ${isCurrent ? 'active' : isPassed ? 'completed' : 'pending'}`}
                      >
                        {isPassed ? stage.icon : '○'}
                      </div>
                      <span className={styles.stageLabel}>{stage.label}</span>
                    </div>
                  );
                })}
              </div>
            </Card>
          </>
        )}

        {/* Garment Passport Photo Inspection (Carvana Standard) */}
        <GarmentPassportTimeline order={order} />

        {/* Active Make It Right Claims */}
        {orderClaims.length > 0 && (
          <Card variant="bordered" padding="lg" className={styles.claimBannerCard}>
            <div className={styles.claimBannerHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <Icon icon={ShieldCheck} size={24} />
                <span className={styles.claimBannerTitle}>
                  Make It Right Claim Logged ({orderClaims[0].issue_type.replace('_', ' ').toUpperCase()})
                </span>
              </div>
              <Badge
                variant={
                  orderClaims[0].status === 'resolved' || orderClaims[0].status === 'refunded'
                    ? 'delivered'
                    : orderClaims[0].status === 'investigating'
                    ? 'cleaning'
                    : 'warning'
                }
                dot
              >
                {orderClaims[0].status === 'open'
                  ? 'In Executive Review'
                  : orderClaims[0].status === 'investigating'
                  ? 'Plant Inspection Active'
                  : orderClaims[0].status === 'refunded'
                  ? 'Refund Issued'
                  : 'Resolved'}
              </Badge>
            </div>

            <div className={styles.claimBannerBody}>
              <p className={styles.claimReportText}>
                <strong>Your Issue Report:</strong> &ldquo;{orderClaims[0].description}&rdquo;
              </p>

              {orderClaims[0].resolution_notes ? (
                <div className={styles.adminResolutionReply}>
                  <p className={styles.adminReplyTitle}>
                    <Icon icon={MessageSquare} /> First Eleven Executive Resolution Response:
                  </p>
                  <p className={styles.adminReplyText}>{orderClaims[0].resolution_notes}</p>
                  {orderClaims[0].refund_amount && orderClaims[0].refund_amount > 0 ? (
                    <span className={styles.claimRefundPill}>
                      <Icon icon={Receipt} /> Refund Issued: ${orderClaims[0].refund_amount.toFixed(2)}
                    </span>
                  ) : null}
                </div>
              ) : (
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-navy)', margin: 0 }}>
                  <Icon icon={Timer} /> Our plant director is reviewing the garment passport photos. An executive response will be posted here and sent via SMS within 2 business hours.
                </p>
              )}
            </div>
          </Card>
        )}

        {/* Two Column Section: Itemized Ticket & Events Timeline */}
        <div className={styles.detailsGrid}>
          {/* Itemized Receipt */}
          <Card variant="bordered" padding="md" className={styles.detailCard}>
            <h3 className={styles.cardHeaderSmall}><Icon icon={Receipt} /> Itemized Garment Receipt</h3>
            <div className={styles.itemsList}>
              {order.items?.map((item) => (
                <div key={item.id} className={styles.itemRow}>
                  <div>
                    <p className={styles.itemLabel}>{item.notes || garmentLabel(item.garment_type)}</p>
                    <span className={styles.itemSubtext}>Qty: {item.quantity}</span>
                  </div>
                  <span className={styles.itemTotal}>${item.subtotal.toFixed(2)}</span>
                </div>
              ))}
            </div>

            <div className={styles.totalsTable}>
              <div className={styles.totalRow}>
                <span>Subtotal</span>
                <span>${order.subtotal.toFixed(2)}</span>
              </div>
              {order.discount_amount > 0 && (
                <div className={styles.discountRow}>
                  <span>Promo Discount ({order.promo_code})</span>
                  <span>-${order.discount_amount.toFixed(2)}</span>
                </div>
              )}
              {financials.extendedReachFee > 0 && (
                <div className={styles.totalRow}>
                  <span>{EXTENDED_REACH_LABEL}</span>
                  <span>${financials.extendedReachFee.toFixed(2)}</span>
                </div>
              )}
              <div className={styles.totalRow}>
                <span>{ENV_FEE_LABEL}</span>
                <span>${financials.environmentalFee.toFixed(2)}</span>
              </div>
              <div className={styles.totalRow}>
                <span>{SALES_TAX_LABEL}</span>
                <span>${financials.salesTax.toFixed(2)}</span>
              </div>
              <div className={styles.finalRow}>
                <span>{isCharged(order.payment_status) ? 'Final Total Charged' : 'Estimated total'}</span>
                <span>${order.total ? order.total.toFixed(2) : financials.total.toFixed(2)}</span>
              </div>
            </div>

            <div className={styles.receiptActions}>
              <ButtonLink href={ROUTES.claim(order.id)} variant="outline" size="sm" fullWidth className={styles.claimLink}>
                <Icon icon={ShieldCheck} /> Make It Right Claim
              </ButtonLink>
            </div>
          </Card>

          {/* Activity Events Timeline */}
          <Card variant="bordered" padding="md" className={styles.detailCard}>
            <h3 className={styles.cardHeaderSmall}><Icon icon={ClipboardList} /> Status Event Timeline</h3>
            <div className={styles.timelineList}>
              {order.events?.map((ev) => (
                <div key={ev.id} className={styles.timelineItem}>
                  <div className={styles.timelineMarker} />
                  <div className={styles.timelineContent}>
                    <p className={styles.eventNote}>{ev.note}</p>
                    <span className={styles.eventTime}>
                      {new Date(ev.timestamp).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      • {publicActor(ev.triggered_by || '')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      {/* Cancellation Confirmation Modal */}
      <Modal
        isOpen={isCancelModalOpen}
        onClose={() => {
          setIsCancelModalOpen(false);
          setLateFeeNotice(null);
        }}
        title="Cancel Upcoming Pickup?"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <p style={{ color: 'var(--color-gray-700)', fontSize: 'var(--text-sm)', lineHeight: '1.6', margin: 0 }}>
            Are you sure you want to cancel pickup for <strong>Order #{order.order_number || order.id.slice(0, 8)}</strong> scheduled for <strong>{order.pickup_date} ({order.pickup_window})</strong>?
          </p>
          {lateFeeNotice ? (
            <div role="alert" style={{ background: 'rgba(239, 68, 68, 0.08)', padding: '12px 16px', borderRadius: 'var(--radius-lg)', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
              <p style={{ color: 'var(--color-navy)', fontSize: 'var(--text-sm)', margin: 0 }}>{lateFeeNotice.message}</p>
            </div>
          ) : (
          <div style={{ background: 'var(--color-cream)', padding: '12px 16px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-gray-200)' }}>
            <p style={{ color: 'var(--color-navy)', fontSize: 'var(--text-xs)', margin: 0, fontWeight: 'bold' }}>
              <Icon icon={Lightbulb} /> Zero Risk Checkout Promise:
            </p>
            <p style={{ color: 'var(--color-gray-600)', fontSize: 'var(--text-xs)', margin: '4px 0 0' }}>
              Because your payment card is only charged after digital intake &amp; scale weighing at our plant, zero fees have been charged to your card.
            </p>
          </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '8px' }}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setIsCancelModalOpen(false);
                setLateFeeNotice(null);
              }}
            >
              Keep Pickup
            </Button>
            <Button
              variant="danger"
              size="sm"
              isLoading={cancelOrderMutation.isPending}
              onClick={handleConfirmCancel}
            >
              {lateFeeNotice && !lateFeeNotice.waived ? `Cancel and Pay $${lateFeeNotice.fee.toFixed(2)}` : 'Yes, Cancel Pickup'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
    </AuthGuard>
  );
}
