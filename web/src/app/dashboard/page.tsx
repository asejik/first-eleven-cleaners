'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { useCustomerOrders } from '@/hooks/useOrders';
import { useCustomerClaims } from '@/hooks/useClaims';
import { Button, Card, Badge, Skeleton, RefreshButton, ButtonLink, Icon } from '@/components/ui';
import { CircleCheck, CreditCard, MapPin, User as UserIcon, Plus, Repeat, RotateCw, Settings, ShieldCheck, Sparkles, Timer, TriangleAlert, Truck, WashingMachine, Zap } from 'lucide-react';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { ROUTES, ORDER_STATUSES } from '@/lib/constants';
import { ROUTINE_PATH } from '@/lib/routine';
import { ReferralCard } from '@/components/dashboard/ReferralCard';
import { RoutineCard } from '@/components/dashboard/RoutineCard';
import styles from './page.module.css';

export default function DashboardPage() {
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isCustomerPreview = searchParams?.get('view') === 'customer';

  // If staff/admin lands on customer portal without explicit preview flag, route to their command center
  useEffect(() => {
    if (isCustomerPreview) return;
    if (user?.role === 'admin') {
      router.replace(ROUTES.missionControl);
    } else if (user?.role === 'driver') {
      router.replace(ROUTES.staffDriver);
    } else if (user?.role === 'intake_staff') {
      router.replace(ROUTES.intake);
    } else if (user?.role === 'rep') {
      router.replace(ROUTES.rep);
    } else if (user?.role === 'sales_manager') {
      router.replace(ROUTES.salesCommandCenter);
    }
  }, [user, router, isCustomerPreview]);

  const { data, isLoading, isError, refetch } = useCustomerOrders();
  const { data: claimsData, refetch: refetchClaims } = useCustomerClaims();

  const handleRefresh = async () => {
    await Promise.all([refetch(), refetchClaims()]);
  };

  const orders = data?.orders || [];
  const activeOrders = orders.filter((o) => o.status !== 'delivered');
  const completedOrders = orders.filter((o) => o.status === 'delivered');
  const claims = claimsData?.claims || [];

  const activeClaims = claims.filter((c) => c.status === 'open' || c.status === 'investigating');
  const resolvedClaims = claims.filter((c) => c.status === 'resolved' || c.status === 'refunded' || c.status === 'closed');

  return (
    <AuthGuard allowedRoles={['admin', 'customer']}>
      <div className={styles.page}>
        <div className={styles.container}>
          {/* Admin Preview Banner */}
          {user?.role === 'admin' && (
            <div
              style={{
                backgroundColor: 'var(--color-navy)',
                color: 'var(--color-white)',
                padding: 'var(--space-2) var(--space-4)',
                borderRadius: 'var(--radius-lg)',
                marginBottom: 'var(--space-4)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                border: '1px solid var(--color-gold)',
                fontSize: 'var(--text-xs)',
              }}
            >
              <span><Icon icon={Zap} /> <strong>Administrator Mode:</strong> You are viewing the customer portal preview.</span>
              <ButtonLink href={ROUTES.missionControl} variant="outline" size="sm" style={{ borderColor: 'var(--color-gold)', color: 'var(--color-gold)' }}>
                Return to Mission Control →
              </ButtonLink>
            </div>
          )}

          {/* Top Welcome Bar */}
          <div className={styles.topBar}>
            <div>
              <span className={styles.welcomeSubtitle}>Customer Portal</span>
              <h1 className={styles.welcomeTitle}>
                Welcome back, {user?.full_name?.split(' ')[0] || 'Friend'}
              </h1>
            </div>
            <div className={styles.topActions}>
              <div className={styles.actionItem}>
                <RefreshButton
                  onRefresh={handleRefresh}
                  size="sm"
                  variant="outline"
                />
              </div>
              <ButtonLink href={ROUTES.billing} variant="outline" size="sm" className={`${styles.actionItem} ${styles.actionBtn}`}>
                <CreditCard size={14} strokeWidth={1.8} className={styles.btnIcon} />
                Billing &amp; Cards
              </ButtonLink>
              <ButtonLink href={ROUTINE_PATH} variant="outline" size="sm" className={`${styles.actionItem} ${styles.actionBtn}`}>
                <Repeat size={14} strokeWidth={1.8} className={styles.btnIcon} />
                Routine
              </ButtonLink>
              <ButtonLink href={ROUTES.addresses} variant="outline" size="sm" className={`${styles.actionItem} ${styles.actionBtn}`}>
                <MapPin size={14} strokeWidth={1.8} className={styles.btnIcon} />
                Addresses
              </ButtonLink>
              <ButtonLink href={ROUTES.profile} variant="outline" size="sm" className={`${styles.actionItem} ${styles.actionBtn}`}>
                <UserIcon size={14} strokeWidth={1.8} className={styles.btnIcon} />
                Profile
              </ButtonLink>
              <ButtonLink href={ROUTES.book} variant="primary" size="sm" className={`${styles.actionItem} ${styles.actionBtn}`}>
                <Plus size={14} strokeWidth={2.2} className={styles.btnIcon} />
                Schedule Pickup
              </ButtonLink>
            </div>
          </div>

          {/* First Eleven Routine (client review 2026-10-20, #12) */}
          <RoutineCard className={styles.referralCard} />

          {/* Give $15, Get $15 (client 2026-10-10) */}
          <ReferralCard className={styles.referralCard} />

          {/* Quick Stats Grid */}
          <div className={styles.statsGrid}>
            <Card variant="bordered" padding="md" className={styles.statCard}>
              <span className={styles.statIcon}><Icon icon={Truck} size={24} /></span>
              <div>
                <p className={styles.statLabel}>Active Orders</p>
                <p className={styles.statNumber}>{isLoading ? '...' : activeOrders.length}</p>
              </div>
            </Card>

            <Card variant="bordered" padding="md" className={styles.statCard}>
              <span className={styles.statIcon}><Icon icon={Sparkles} size={24} /></span>
              <div>
                <p className={styles.statLabel}>Total Orders</p>
                <p className={styles.statNumber}>{isLoading ? '...' : orders.length}</p>
              </div>
            </Card>

            <Card variant="bordered" padding="md" className={styles.statCard}>
              <span className={styles.statIcon}><Icon icon={Settings} size={24} /></span>
              <div>
                <p className={styles.statLabel}>Eleven&apos;s Memory</p>
                <Link href={ROUTES.preferences} className={styles.statLink}>
                  Manage Preferences →
                </Link>
              </div>
            </Card>

            <Card variant="bordered" padding="md" className={styles.statCard}>
              <span className={styles.statIcon}><Icon icon={ShieldCheck} size={24} /></span>
              <div>
                <p className={styles.statLabel}>Make It Right</p>
                {activeClaims.length > 0 ? (
                  <Link
                    href={ROUTES.claim(activeClaims[0].order_id)}
                    className={styles.statLink}
                    style={{ color: 'var(--color-gold-dark)', fontWeight: 'bold' }}
                  >
                    {activeClaims.length} {activeClaims.length === 1 ? 'Claim Active' : 'Claims Active'} →
                  </Link>
                ) : resolvedClaims.length > 0 ? (
                  <Link
                    href={ROUTES.claim(resolvedClaims[0].order_id)}
                    className={styles.statLink}
                    style={{ color: 'var(--color-green)', fontWeight: '600' }}
                  >
                    {resolvedClaims.length} {resolvedClaims.length === 1 ? 'Claim' : 'Claims'} Resolved <Icon icon={CircleCheck} />
                  </Link>
                ) : (
                  <p className={styles.statNumber} style={{ fontSize: 'var(--text-base)', color: 'var(--color-gray-500)', marginTop: '2px' }}>
                    100% Guaranteed
                  </p>
                )}
              </div>
            </Card>
          </div>

          {/* Active Orders Section */}
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>Active Orders & Live Tracking</h2>
              <span className={styles.countBadge}>{activeOrders.length} in progress</span>
            </div>

            {isLoading ? (
              <div className={styles.ordersList}>
                <Skeleton height="120px" borderRadius="var(--radius-xl)" />
                <Skeleton height="120px" borderRadius="var(--radius-xl)" />
              </div>
            ) : isError ? (
              <Card variant="surface" padding="lg" className={styles.emptyState}>
                <span className={styles.emptyIcon}><Icon icon={TriangleAlert} size={36} strokeWidth={1.5} /></span>
                <h3>Unable to Load Active Orders</h3>
                <p>We encountered a connection issue fetching your orders. Your data is safe.</p>
                <Button variant="outline" onClick={handleRefresh} style={{ marginTop: 'var(--space-3)' }}>
                  <Icon icon={RotateCw} /> Retry Loading Orders
                </Button>
              </Card>
            ) : activeOrders.length === 0 ? (
              <Card variant="surface" padding="lg" className={styles.emptyState}>
                <span className={styles.emptyIcon}><Icon icon={WashingMachine} size={36} strokeWidth={1.5} /></span>
                <h3>No Active Pickups Right Now</h3>
                <p>Your laundry basket looking full? Schedule a pickup in under 60 seconds.</p>
                <ButtonLink href={ROUTES.book} variant="primary" style={{ marginTop: 'var(--space-3)' }}>
                  Schedule a Pickup
                </ButtonLink>
              </Card>
            ) : (
              <div className={styles.ordersList}>
                {activeOrders.map((order) => {
                  const statusMeta = ORDER_STATUSES.find((s) => s.key === order.status);
                  return (
                    <Card key={order.id} variant="bordered" padding="md" className={styles.orderCard}>
                      <div className={styles.orderMain}>
                        <div className={styles.orderHead}>
                          <div>
                            <span className={styles.orderId}>Order #{order.order_number || order.id}</span>
                            <span className={styles.orderDate}>
                              Pickup: {order.pickup_date} ({order.pickup_window})
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
                            {order.notes?.includes('Recurring Plan') && (
                              <Badge variant="success"><Icon icon={Repeat} /> Subscription</Badge>
                            )}
                            <Badge
                              variant={
                                order.status === 'in_cleaning' || order.status === 'match_ready_check'
                                  ? 'cleaning'
                                  : order.status === 'out_for_delivery'
                                  ? 'out_for_delivery'
                                  : order.status === 'weighed_itemized'
                                  ? 'weighed'
                                  : 'booked'
                              }
                              dot
                            >
                              {statusMeta?.label || order.status}
                            </Badge>
                          </div>
                        </div>

                        <div className={styles.orderSummaryText}>
                          <span>
                            {order.order_type === 'mixed'
                              ? 'Wash & Fold + Dry Cleaning'
                              : order.order_type === 'dry_clean'
                              ? 'Dry Cleaning'
                              : 'Wash & Fold'}
                          </span>
                          <span>•</span>
                          <span>{order.status === 'weighed_itemized' ? 'Itemized Total:' : 'Est. Total:'} ${order.total.toFixed(2)}</span>
                          {order.weight_lbs && (
                            <>
                              <span>•</span>
                              <span>{order.weight_lbs} lbs</span>
                            </>
                          )}
                        </div>

                        {order.payment_status === 'failed' && (
                          <div
                            style={{
                              marginTop: 'var(--space-2)',
                              padding: '8px 12px',
                              background: 'rgba(239, 68, 68, 0.12)',
                              border: '1px solid rgba(239, 68, 68, 0.35)',
                              borderRadius: 'var(--radius-md)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '8px',
                              flexWrap: 'wrap',
                            }}
                          >
                            <span style={{ fontSize: 'var(--text-xs)', color: '#f87171', fontWeight: 600 }}>
                              <Icon icon={TriangleAlert} /> Card authorization declined (${order.total.toFixed(2)}). Update payment card so cleaning can commence.
                            </span>
                            <Link href={ROUTES.billing}>
                              <button
                                type="button"
                                style={{
                                  background: 'var(--color-gold)',
                                  color: '#0b1120',
                                  border: 'none',
                                  borderRadius: 'var(--radius-sm)',
                                  padding: '4px 10px',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                Update Card →
                              </button>
                            </Link>
                          </div>
                        )}

                        <div className={styles.deliveryEstimate}>
                          <Icon icon={Timer} /> <strong>Match-Ready Promise:</strong> Delivery on {order.delivery_date || 'Within 2 business days'}
                        </div>
                      </div>

                      <div className={styles.orderActions}>
                        <ButtonLink href={ROUTES.orderDetail(order.id)} variant="primary" size="sm">
                          Live Tracker & Photos →
                        </ButtonLink>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          {/* Past Orders History */}
          {completedOrders.length > 0 && (
            <div className={styles.section}>
              <h2 className={styles.sectionTitle}>Completed Orders & Garment Passports</h2>
              <div className={styles.ordersList}>
                {completedOrders.map((order) => (
                  <Card key={order.id} variant="bordered" padding="md" className={styles.orderCard}>
                    <div className={styles.orderMain}>
                      <div className={styles.orderHead}>
                        <div>
                          <span className={styles.orderId}>Order #{order.order_number || order.id}</span>
                          <span className={styles.orderDate}>Delivered on {order.delivery_date}</span>
                        </div>
                        <Badge variant="delivered" dot>
                          Delivered
                        </Badge>
                      </div>
                      <div className={styles.orderSummaryText}>
                        {order.payment_status === 'charged' ? (
                          <span style={{ color: 'var(--color-green)', fontWeight: 600 }}>Total Paid: ${order.total.toFixed(2)}</span>
                        ) : order.payment_status === 'failed' ? (
                          <span style={{ color: '#f87171', fontWeight: 700 }}>
                            <Icon icon={TriangleAlert} /> Payment Due: ${order.total.toFixed(2)}
                          </span>
                        ) : (
                          <span>Total: ${order.total.toFixed(2)}</span>
                        )}
                      </div>
                    </div>
                    <div className={styles.orderActions}>
                      {order.payment_status === 'failed' && (
                        <ButtonLink href={ROUTES.billing} variant="outline" size="sm" style={{ borderColor: '#ef4444', color: '#f87171' }}>
                          Settle Payment
                        </ButtonLink>
                      )}
                      <ButtonLink href={ROUTES.orderDetail(order.id)} variant="outline" size="sm">
                        View Garment Passport
                      </ButtonLink>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </AuthGuard>
  );
}
