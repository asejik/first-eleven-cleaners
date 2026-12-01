'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { CreditCard, Lock, Receipt, RotateCw, TriangleAlert } from 'lucide-react';
import { Button, Badge, Loader, Modal, Icon } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { ROUTES, SUPPORT_PHONE } from '@/lib/constants';
import styles from './page.module.css';
import { garmentLabel } from '@/lib/order-labels';

interface StoredCard {
  id: string;
  brand: string;
  last4: string;
  exp_month: number;
  exp_year: number;
}

interface InvoiceItem {
  id: string;
  garment_type: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

interface Invoice {
  id: string;
  order_number: string;
  date: string;
  order_type: string;
  weight_lbs?: number | null;
  subtotal: number;
  discount_amount: number;
  total: number;
  payment_id: string | null;
  payment_status: string;
  items: InvoiceItem[];
}

interface BillingResponse {
  payment_methods: StoredCard[];
  invoices: Invoice[];
}

export default function BillingPage() {
  const queryClient = useQueryClient();
  const addToast = useUIStore((s) => s.addToast);

  const [selectedReceipt, setSelectedReceipt] = useState<Invoice | null>(null);

  // Fetch billing data
  const { data, isLoading, error, refetch } = useQuery<BillingResponse>({
    queryKey: ['customer_billing_data'],
    queryFn: async () => {
      const res = await fetch('/api/customer/payment-methods');
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to fetch payment methods');
      }
      return res.json();
    },
  });

  const paymentMethods = data?.payment_methods || [];
  const invoices = data?.invoices || [];

  // Delete Card Mutation
  const deleteCardMutation = useMutation({
    mutationFn: async (cardId: string) => {
      const res = await fetch(`/api/customer/payment-methods?card_id=${encodeURIComponent(cardId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to delete card');
      }
      return res.json();
    },
    onSuccess: () => {
      addToast({
        type: 'success',
        title: 'Card Removed',
        message: 'Payment method has been removed from your profile.',
      });
      queryClient.invalidateQueries({ queryKey: ['customer_billing_data'] });
    },
    onError: (err: Error) => {
      addToast({
        type: 'error',
        title: 'Action Failed',
        message: err.message,
      });
    },
  });

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  };

  return (
    <AuthGuard>
      <div className={styles.page}>
        <div className={styles.container}>
          {/* Header */}
          <div className={styles.headerRow}>
            <div>
              <Link href={ROUTES.dashboard} className={styles.backLink}>
                ← Return to Dashboard
              </Link>
              <h1 className={styles.pageTitle}>
                <Icon icon={CreditCard} /> Billing &amp; Payment Methods
              </h1>
              <p className={styles.pageSub}>
                View the cards saved with Square when you booked, your receipts, and itemized orders.
              </p>
            </div>
          </div>

          {isLoading ? (
            <Loader text="Loading your billing profile..." />
          ) : error ? (
            <div style={{ padding: '40px', textAlign: 'center' }}>
              <p style={{ color: '#f87171', marginBottom: '16px', fontWeight: '500' }}>
                <Icon icon={TriangleAlert} /> {(error as Error).message}
              </p>
              <Button variant="outlineLight" size="sm" onClick={() => refetch()}>
                <Icon icon={RotateCw} /> Retry Loading Billing Info
              </Button>
            </div>
          ) : (
            <>
              {/* Section 1: Payment Methods on File */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div>
                    <h2 className={styles.sectionTitle}>
                      <Icon icon={Lock} /> Saved Cards
                    </h2>
                    <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                      Saved securely with Square when you book. We never see or store your full card number.
                    </span>
                  </div>
                </div>

                <div className={styles.cardsGrid}>
                  {paymentMethods.map((card) => (
                    <div key={card.id} className={styles.creditCardBox}>
                      <div className={styles.cardTopRow}>
                        <div className={styles.cardChip} />
                        <span className={styles.cardBrandBadge}>{card.brand}</span>
                      </div>

                      <div className={styles.cardNumberMask}>
                        •••• •••• •••• {card.last4}
                      </div>

                      <div className={styles.cardBottomRow}>
                        <div>
                          <span>EXPIRES</span>
                          <strong style={{ display: 'block', color: '#ffffff' }}>
                            {String(card.exp_month).padStart(2, '0')}/{String(card.exp_year).slice(-2)}
                          </strong>
                        </div>
                      </div>

                      <div className={styles.cardActions}>
                        <span style={{ fontSize: '10px', color: '#64748b' }}>
                          Verified on file
                        </span>
                        <button
                          type="button"
                          className={styles.actionLink}
                          onClick={() => deleteCardMutation.mutate(card.id)}
                          disabled={deleteCardMutation.isPending}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}

                  {/* Cards are only added through Square's secure form at checkout (SEC-21) */}
                  <Link href={ROUTES.book} className={styles.addCardDashedBox}>
                    <Icon icon={CreditCard} size={28} />
                    <strong style={{ fontSize: 'var(--text-xs)' }}>
                      {paymentMethods.length === 0 ? 'No saved cards yet' : 'Need a different card?'}
                    </strong>
                    <span style={{ fontSize: '11px' }}>Add it securely at checkout when you book a pickup.</span>
                  </Link>
                </div>
              </div>

              {/* Section 2: Invoices & Receipts */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div>
                    <h2 className={styles.sectionTitle}>
                      <Icon icon={Receipt} /> Transaction Invoices &amp; Receipts
                    </h2>
                    <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                      Itemized receipts for all completed pickups, laundry weighing, and dry clean treatments.
                    </span>
                  </div>
                </div>

                {invoices.length === 0 ? (
                  <div style={{ padding: '40px', textAlign: 'center', color: '#94a3b8', fontSize: 'var(--text-sm)' }}>
                    No billing history yet. Invoices will generate automatically upon intake weighing.
                  </div>
                ) : (
                  <div className={styles.tableWrapper}>
                    <table className={styles.invoicesTable}>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Order #</th>
                          <th>Service Type</th>
                          <th>Transaction ID</th>
                          <th>Status</th>
                          <th>Amount</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invoices.map((inv) => (
                          <tr key={inv.id}>
                            <td>{formatDate(inv.date)}</td>
                            <td>
                              <strong style={{ color: 'var(--color-gold)' }}>#{inv.order_number}</strong>
                            </td>
                            <td>
                              {inv.weight_lbs && Number(inv.weight_lbs) > 0 ? `${inv.weight_lbs} lbs Wash & Fold` : ''}
                              {inv.items.length > 0 ? (inv.weight_lbs ? ' + ' : '') + `${inv.items.length} Dry Clean Items` : ''}
                              {!inv.weight_lbs && inv.items.length === 0 ? 'Standard Service' : ''}
                            </td>
                            <td>
                              <span style={{ fontFamily: 'monospace', fontSize: '11px', color: '#94a3b8' }}>
                                {inv.payment_id || 'Not charged yet'}
                              </span>
                            </td>
                            <td>
                              <Badge
                                variant={
                                  inv.payment_status === 'charged'
                                    ? 'delivered'
                                    : inv.payment_status === 'failed'
                                    ? 'error'
                                    : inv.payment_status === 'authorized'
                                    ? 'warning'
                                    : 'booked'
                                }
                              >
                                {inv.payment_status === 'charged'
                                  ? 'Paid / Settled'
                                  : inv.payment_status === 'failed'
                                  ? 'Payment Failed'
                                  : inv.payment_status === 'authorized'
                                  ? 'Pre-Authorized'
                                  : 'Pending Intake'}
                              </Badge>
                            </td>
                            <td>
                              <strong
                                style={{
                                  color:
                                    inv.payment_status === 'charged'
                                      ? '#34d399'
                                      : inv.payment_status === 'failed'
                                      ? '#f87171'
                                      : '#ffffff',
                                }}
                              >
                                ${inv.total.toFixed(2)}
                              </strong>
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                <button
                                  type="button"
                                  className={styles.receiptBtn}
                                  onClick={() => setSelectedReceipt(inv)}
                                >
                                  <Icon icon={Receipt} /> View Receipt
                                </button>
                                {inv.payment_status === 'failed' && (
                                  <a
                                    href={`tel:${SUPPORT_PHONE.replace(/[^d+]/g, '')}`}
                                    style={{
                                      background: 'rgba(239, 68, 68, 0.15)',
                                      border: '1px solid rgba(239, 68, 68, 0.4)',
                                      color: '#f87171',
                                      padding: '4px 8px',
                                      borderRadius: 'var(--radius-sm)',
                                      fontSize: '11px',
                                      fontWeight: 600,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    Call to Update Card
                                  </a>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Itemized Digital Receipt Modal */}
          <Modal
            isOpen={Boolean(selectedReceipt)}
            onClose={() => setSelectedReceipt(null)}
            title="Digital Tax Invoice & Receipt"
            size="md"
          >
            {selectedReceipt && (
              <div className={styles.receiptPaper}>
                <div className={styles.receiptPaperHeader}>
                  <div>
                    <span className={styles.receiptBrand}>First Eleven Cleaners</span>
                    <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#64748b' }}>
                      Match-Ready Dry Cleaning &amp; Laundry
                    </p>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <strong style={{ color: '#0f172a' }}>Order #{selectedReceipt.order_number}</strong>
                    <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#64748b' }}>
                      {formatDate(selectedReceipt.date)}
                    </p>
                  </div>
                </div>

                {/* Itemized Lines */}
                <div className={styles.receiptItemsList}>
                  {selectedReceipt.weight_lbs && Number(selectedReceipt.weight_lbs) > 0 && (
                    <div className={styles.receiptItemRow}>
                      <span>Wash &amp; Fold Laundry ({selectedReceipt.weight_lbs} lbs)</span>
                      <strong>${(Math.max(15, Number(selectedReceipt.weight_lbs)) * 3.0).toFixed(2)}</strong>
                    </div>
                  )}
                  {selectedReceipt.items.map((item, idx) => (
                    <div key={idx} className={styles.receiptItemRow}>
                      <span>{item.quantity}x {garmentLabel(item.garment_type)}</span>
                      <strong>${Number(item.subtotal).toFixed(2)}</strong>
                    </div>
                  ))}
                </div>

                {/* Totals */}
                <div className={styles.receiptTotals}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', fontSize: 'var(--text-xs)' }}>
                    <span style={{ color: '#64748b' }}>Subtotal:</span>
                    <strong>${selectedReceipt.subtotal.toFixed(2)}</strong>
                  </div>
                  {selectedReceipt.discount_amount > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', fontSize: 'var(--text-xs)', color: '#10b981' }}>
                      <span>Launch Promo Discount:</span>
                      <strong>-${selectedReceipt.discount_amount.toFixed(2)}</strong>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', borderTop: '2px solid #0f172a', paddingTop: '6px', marginTop: '4px' }}>
                    <span className={styles.receiptGrandTotal}>
                      {selectedReceipt.payment_status === 'charged'
                        ? 'Total Paid:'
                        : selectedReceipt.payment_status === 'failed'
                        ? 'Total Due (Payment Declined):'
                        : 'Total:'}
                    </span>
                    <span
                      className={styles.receiptGrandTotal}
                      style={{ color: selectedReceipt.payment_status === 'failed' ? '#dc2626' : undefined }}
                    >
                      ${selectedReceipt.total.toFixed(2)}
                    </span>
                  </div>
                </div>

                {/* Payment Gateway Audit Metadata */}
                <div className={styles.receiptMeta}>
                  <span><strong>Gateway:</strong> Square Payments (PCI-DSS Level 1)</span>
                  <span><strong>Transaction Ref:</strong> {selectedReceipt.payment_id || 'Not charged yet'}</span>
                  <span>
                    <strong>Payment Status:</strong>{' '}
                    <span style={{ color: selectedReceipt.payment_status === 'failed' ? '#dc2626' : '#16a34a', fontWeight: 600 }}>
                      {selectedReceipt.payment_status === 'failed'
                        ? 'DECLINED / PAYMENT REQUIRED'
                        : selectedReceipt.payment_status.toUpperCase()}
                    </span>
                  </span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'var(--space-2)' }}>
                  <Button variant="primary" size="sm" onClick={() => setSelectedReceipt(null)}>
                    Close Receipt
                  </Button>
                </div>
              </div>
            )}
          </Modal>
        </div>
      </div>
    </AuthGuard>
  );
}
