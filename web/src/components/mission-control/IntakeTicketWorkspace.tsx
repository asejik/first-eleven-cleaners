'use client';

import { useState, useMemo, useRef } from 'react';
import { useSubmitIntake, useIntakePreview } from '@/hooks/useIntake';
import { Button, Badge } from '@/components/ui';
import { useUIStore } from '@/stores/ui-store';
import { DRY_CLEAN_PRICES, WASH_FOLD_PRICE_PER_LB, WASH_FOLD_MINIMUM_LBS, type OrderStatusKey } from '@/lib/constants';
import { IntakeItemCounter } from './IntakeItemCounter';
import { ENV_FEE_LABEL, SALES_TAX_LABEL } from '@/lib/published-prices';
import { priceIntakeLine, quoteBandMaxCents } from '@/lib/intake-quote';
import type { Order } from '@/types';
import styles from '@/app/mission-control/intake/page.module.css';
import { prepareImageForUpload } from '@/lib/image-upload';
import { MatchReadyChecklist } from './MatchReadyChecklist';

/** One step per screen (client 2026-12-01) */
const STEPS = ['Count or weigh', 'Checks', 'Review', 'Finalize'];

export interface IntakeTicketWorkspaceProps {
  order: Order;
  onIntakeCompleted: (newStatus: OrderStatusKey) => void;
  onZoomPhoto: (url: string) => void;
}

export function IntakeTicketWorkspace({ order, onIntakeCompleted, onZoomPhoto }: IntakeTicketWorkspaceProps) {
  const submitIntake = useSubmitIntake();
  const addToast = useUIStore((s) => s.addToast);

  // Initialize form state directly from order props
  // A bag awaiting intake starts unweighed: the booking's weight is only the customer's guess
  const [weightLbs, setWeightLbs] = useState<number>(() => (order.status === 'picked_up' ? 0 : order.weight_lbs || 0));
  const [dryCleanCounts, setDryCleanCounts] = useState<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    if (order.items && order.items.length > 0) {
      order.items.forEach((item) => {
        // Alterations have their own panel; laundry is the weight box, not a counted item
        if (item.service_type !== 'dry_clean') return;
        const matchingKey = Object.keys(DRY_CLEAN_PRICES).find(
          (k) => DRY_CLEAN_PRICES[k].label === item.garment_type
        ) || item.garment_type;
        counts[matchingKey] = (counts[matchingKey] || 0) + item.quantity;
      });
    }
    return counts;
  });
  const [intakeNotes, setIntakeNotes] = useState('');
  // Only what the order needs (client 2026-12-01); the other can be added if the bag holds it
  const [showWeight, setShowWeight] = useState(() => order.order_type !== 'dry_clean' || weightLbs > 0);
  const [showItems, setShowItems] = useState(() => order.order_type !== 'wash_fold' || Object.keys(dryCleanCounts).length > 0);
  // Staff quotes for "from" items (evening gown, wedding dress, drapes), as typed
  // (a re-intake keeps an earlier quote above the starting price)
  const [quotedPrices, setQuotedPrices] = useState<Record<string, string>>(() => {
    const quotes: Record<string, string> = {};
    (order.items || []).forEach((item) => {
      if (item.service_type === 'alteration') return;
      const key = Object.keys(DRY_CLEAN_PRICES).find((k) => DRY_CLEAN_PRICES[k].label === item.garment_type);
      const quoted = Number(item.quoted_unit_price) || Number(item.unit_price);
      if (key && DRY_CLEAN_PRICES[key].fromPrice && quoted > DRY_CLEAN_PRICES[key].price) {
        quotes[key] = quoted.toFixed(2);
      }
    });
    return quotes;
  });
  // Alterations booked with the order (kept as booked), and the confirmed price per piece for
  // "from" items, keyed by order item id (client 2026-10-06, Parts B-D)
  const alterationItems = useMemo(() => (order.items || []).filter((i) => i.service_type === 'alteration'), [order.items]);
  const [confirmedPrices, setConfirmedPrices] = useState<Record<string, string>>(() => {
    const prices: Record<string, string> = {};
    (order.items || []).forEach((item) => {
      if (item.service_type === 'alteration' && item.quoted_unit_price) prices[item.id] = Number(item.quoted_unit_price).toFixed(2);
    });
    return prices;
  });
  const customerPhotos = useMemo(() => (order.photos || []).filter((p) => p.photo_type === 'customer_reference'), [order.photos]);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Existing driver pickup photos for reference
  const pickupPhotos = useMemo(() => {
    return (order.photos || []).filter((p) => p.photo_type === 'pickup_proof');
  }, [order.photos]);

  // Care preferences the customer saved (P05 AR-03), shown on the ticket
  const careNotes = useMemo(() => {
    const prefs = order.customer?.preferences;
    if (!prefs) return [];
    const notes: string[] = [];
    if (prefs.starch_level) notes.push(`Starch: ${prefs.starch_level}`);
    if (prefs.fold_vs_hang) notes.push(prefs.fold_vs_hang === 'fold' ? 'Fold shirts' : 'Hang shirts');
    if (prefs.detergent_sensitivity) notes.push(`Detergent: ${prefs.detergent_sensitivity}`);
    return notes;
  }, [order.customer?.preferences]);

  // Intake photos state: if viewing an order already processed, show its intake photos;
  // if order is in 'picked_up' queue awaiting initial intake, start with empty array.
  const [photos, setPhotos] = useState<Array<{ photo_url: string; preview_url?: string; condition_notes?: string }>>(() => {
    if (order.status !== 'picked_up' && order.photos && order.photos.length > 0) {
      return order.photos
        .filter((p) => p.photo_type === 'intake')
        .map((p) => ({ photo_url: p.photo_url, condition_notes: p.condition_notes || '' }));
    }
    return [];
  });

  const [step, setStep] = useState(0);

  const handleCounterChange = (key: string, delta: number) => {
    setDryCleanCounts((prev) => {
      const current = prev[key] || 0;
      const next = Math.max(0, current + delta);
      return { ...prev, [key]: next };
    });
  };

  const handlePhotoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset input value so re-capturing or re-selecting same file triggers onChange
    e.target.value = '';

    setIsUploadingPhoto(true);

    // Resize in the browser, then upload. The ticket only ever holds stored links (PR-06).
    try {
      const uploadFile = await prepareImageForUpload(file);
      const formData = new FormData();
      formData.append('file', uploadFile);
      formData.append('order_id', order.id);
      formData.append('photo_type', 'intake');

      const res = await fetch('/api/upload', { method: 'POST', body: formData });
      const uploadData = await res.json().catch(() => ({}));
      if (!res.ok || !uploadData.url) {
        throw new Error(uploadData.error || 'The photo could not be uploaded. Please try again.');
      }
      setPhotos((prev) => [
        ...prev,
        { photo_url: uploadData.url, preview_url: uploadData.preview_url, condition_notes: 'Intake inspection proof' },
      ]);
      addToast({
        type: 'success',
        title: 'Photo Uploaded',
        message: 'Inspection photo saved to cloud storage.',
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Photo Not Saved',
        message: (err as Error).message || 'The photo could not be uploaded. Please try again.',
      });
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = (indexToRemove: number) => {
    setPhotos((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    addToast({
      type: 'info',
      title: 'Photo Removed',
      message: 'Inspection photo removed from intake ticket.',
    });
  };

  // Calculations
  // Same rule as the server: laundry is billed only when it was weighed (15 lb minimum then)
  const isWashFold = Number(weightLbs) > 0;
  const billedWeight = isWashFold ? Math.max(WASH_FOLD_MINIMUM_LBS, Number(weightLbs) || 0) : 0;
  const washFoldSubtotal = isWashFold ? billedWeight * WASH_FOLD_PRICE_PER_LB : 0;

  // Same line rules as the server (dozen pricing, intake quotes for "from" items)
  const quoteFor = (key: string): number | undefined => {
    const typed = (quotedPrices[key] || '').trim();
    return typed && DRY_CLEAN_PRICES[key]?.fromPrice ? Number(typed) : undefined;
  };
  // Quotes more than 25% above the from-price go to the customer for approval (not charged now)
  const linePrices = Object.keys(dryCleanCounts)
    .filter((key) => (dryCleanCounts[key] || 0) > 0)
    .map((key) => ({ key, line: priceIntakeLine(key, dryCleanCounts[key], quoteFor(key), { allowApproval: true }) }));
  const confirmedFor = (itemId: string): number | undefined => {
    const typed = (confirmedPrices[itemId] || '').trim();
    return typed ? Number(typed) : undefined;
  };
  const alterationPrices = alterationItems
    .filter((item) => !['approved', 'declined', 'returned'].includes(item.quote_status || ''))
    .map((item) => ({ item, line: priceIntakeLine(item.garment_type, item.quantity, confirmedFor(item.id), { allowApproval: true }) }));
  const quoteErrors = [...linePrices, ...alterationPrices].flatMap(({ line }) => (line.ok ? [] : [line.error]));
  const dryCleanSubtotal = linePrices.reduce((acc, { line }) => acc + (line.ok ? line.subtotal : 0), 0);
  const alterationSubtotal = alterationPrices.reduce((acc, { line }) => acc + (line.ok ? line.subtotal : 0), 0);
  const awaitingCount = [...linePrices, ...alterationPrices].filter(({ line }) => line.ok && line.awaitingApproval).length;

  const subtotal = washFoldSubtotal + dryCleanSubtotal + alterationSubtotal;

  const isAlreadyFinalized =
    order.status === 'in_cleaning' ||
    order.status === 'match_ready_check' ||
    order.status === 'out_for_delivery' ||
    order.status === 'delivered';
  const needsWeight = order.order_type === 'wash_fold' && !isWashFold;

  const payload = {
    order_id: order.id,
    weight_lbs: weightLbs,
    dry_clean_items: Object.keys(dryCleanCounts)
      .filter((k) => dryCleanCounts[k] > 0)
      .map((k) => ({
        garment_type: k,
        quantity: dryCleanCounts[k],
        ...(quoteFor(k) !== undefined ? { quoted_unit_price: quoteFor(k) } : {}),
      })),
    alteration_lines: alterationItems.map((item) => ({
      item_id: item.id,
      ...(confirmedFor(item.id) !== undefined ? { confirmed_unit_price: confirmedFor(item.id) } : {}),
    })),
  };
  const quotesInvalid = quoteErrors.length > 0;
  const preview = useIntakePreview({ ...payload, photos: [] }, !isAlreadyFinalized && !needsWeight && !quotesInvalid);
  const charge = preview.data;
  // Well above the estimate: a note or photo first (the server enforces it too)
  const needsReason = Boolean(charge?.over_estimate || charge?.needs_approval) && !intakeNotes.trim() && photos.length === 0;
  const canFinalize = !isAlreadyFinalized && !needsWeight && !quotesInvalid && !needsReason && Boolean(charge);
  const countBlocked = needsWeight || quotesInvalid;
  const errors = [
    ...quoteErrors,
    ...(needsWeight ? ["Weigh the wash & fold laundry: the weight can't be 0 lbs."] : []),
    ...(preview.error ? [(preview.error as Error).message] : []),
  ];

  const handleFinalizeIntake = async () => {
    if (!canFinalize) return;

    try {
      const res = await submitIntake.mutateAsync({
        ...payload,
        photos: photos,
        advance_to_cleaning: false,
        intake_notes: intakeNotes,
      });

      onIntakeCompleted(res.status);

      if (res.awaiting_approval) {
        addToast({
          type: 'warning',
          title: "Waiting for the customer's OK",
          message: `Order #${order.order_number || order.id.slice(0, 8)}: $${Number(res.total).toFixed(2)} is above the card hold. Nothing charged; they've been asked. Cleaning can go ahead.`,
        });
      } else if (res.payment_status === 'failed' || res.payment_failed) {
        addToast({
          type: 'warning',
          title: '⚠️ Payment Needed',
          message: `Order #${order.order_number || order.id.slice(0, 8)} weighed & itemized ($${Number(res.total).toFixed(2)}), but the card was declined. Cleaning can go ahead; delivery waits until it's paid.`,
        });
      } else {
        addToast({
          type: 'success',
          title: 'Intake & Payment Completed',
          message: `Order #${order.order_number || order.id.slice(0, 8)} weighed & itemized ($${Number(res.total).toFixed(2)}). Card on file successfully charged.`,
        });
      }
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: 'Intake Error',
        message: (err as Error).message,
      });
    }
  };

  const notesField = (
    <label style={{ fontSize: 'var(--text-xs)', fontWeight: 'bold', display: 'grid', gap: '4px' }}>
      Intake Condition &amp; Stain Notes
      <input
        type="text"
        value={intakeNotes}
        onChange={(e) => setIntakeNotes(e.target.value)}
        placeholder="e.g. Light coffee spot on right cuff treated with enzyme pre-wash."
        style={{ width: '100%', padding: '10px 14px', borderRadius: 'var(--radius-lg)', border: '1px solid #334155', background: '#0f172a', color: '#ffffff', fontSize: '16px' }}
      />
    </label>
  );

  return (
    <div className={styles.formCol}>
      {/* Payment Needed Alert Banner */}
      {order.payment_status === 'failed' && (
        <div style={{
          background: 'rgba(239, 68, 68, 0.15)',
          border: '1px solid rgba(239, 68, 68, 0.4)',
          borderRadius: 'var(--radius-lg)',
          padding: '12px 16px',
          color: '#fca5a5',
          fontSize: 'var(--text-sm)',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          marginBottom: '12px'
        }}>
          <span style={{ fontSize: '18px' }}>⚠️</span>
          <div>
            <strong>PAYMENT NEEDED:</strong> The card was declined for ${(Number(order.amount_due) > 0 ? Number(order.amount_due) : Number(order.total) || 0).toFixed(2)}. Cleaning can go ahead; delivery waits until it&apos;s paid (Mission Control &gt; Payment Needed).
          </div>
        </div>
      )}

      {/* Active Bag Summary */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#1e293b', padding: '16px 20px', borderRadius: 'var(--radius-xl)', border: '1px solid #334155' }}>
        <div>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-gold)', fontWeight: 'bold' }}>
            {order.status === 'picked_up' ? 'INSPECTION IN PROGRESS' : 'INTAKE RECORD ARCHIVE'}
          </span>
          <h2 style={{ fontSize: 'var(--text-xl)', fontWeight: 'bold', margin: '2px 0 0', color: '#ffffff' }}>
            Order #{order.order_number || order.id.slice(0, 8)} — {order.customer?.full_name}
          </h2>
          {careNotes.length > 0 && (
            <p className={styles.careNotes}>
              <strong>Customer care preferences:</strong> {careNotes.join(' • ')}
            </p>
          )}
          {order.updated_at && (
            <span style={{ fontSize: 'var(--text-xs)', color: '#94a3b8', display: 'block', marginTop: '3px' }}>
              ⏱️ Recorded: {new Date(order.updated_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} at {new Date(order.updated_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })}
            </span>
          )}
        </div>
        <Badge variant={order.status === 'picked_up' ? 'picked_up' : order.status === 'delivered' ? 'delivered' : 'weighed'}>
          {order.status.replace('_', ' ').toUpperCase()}
        </Badge>
      </div>

      <nav className={styles.stepBar} aria-label="Intake steps">
        {STEPS.map((label, i) => (
          <button
            key={label}
            type="button"
            className={`${styles.stepBtn} ${step === i ? styles.stepBtnActive : ''}`}
            aria-current={step === i ? 'step' : undefined}
            disabled={i > 0 && countBlocked}
            onClick={() => setStep(i)}
          >
            {i + 1}. {label}
          </button>
        ))}
      </nav>

      {step === 0 && (
      <>
      {/* Digital Scale Section */}
      {showWeight && (
      <div className={styles.sectionCard}>
        <h3 className={styles.sectionTitle}>
          <span>⚖️</span> Digital Scale Wash &amp; Fold Weight
        </h3>

        <div className={styles.scaleBox}>
          <input
            type="number"
            step="0.5"
            min="0"
            value={weightLbs || ''}
            onChange={(e) => setWeightLbs(Number(e.target.value))}
            className={styles.scaleInput}
            placeholder="0.0"
          />
          <div className={styles.scaleInfo}>
            <span className={styles.scalePrice}>
              {billedWeight} lbs billed @ ${WASH_FOLD_PRICE_PER_LB.toFixed(2)}/lb = ${washFoldSubtotal.toFixed(2)}
            </span>
            <span className={styles.scaleFloorNote}>
              *15-lb ($45.00) minimum published floor applied automatically.
              {!isWashFold && order.order_type === 'mixed' && ' Left at 0, no laundry is billed.'}
            </span>
          </div>
        </div>
      </div>

      )}

      {showItems && (
        <IntakeItemCounter
          counts={dryCleanCounts}
          onChange={handleCounterChange}
          quotedPrices={quotedPrices}
          onQuote={(key, value) => setQuotedPrices((prev) => ({ ...prev, [key]: value }))}
          awaitingKeys={linePrices.filter(({ line }) => line.ok && line.awaitingApproval).map((l) => l.key)}
        />
      )}

      {!isAlreadyFinalized && (!showWeight || !showItems) && (
        <Button variant="outlineLight" size="sm" type="button" onClick={() => (showWeight ? setShowItems(true) : setShowWeight(true))}>
          {showWeight ? '+ Add dry clean items' : '+ Add wash & fold laundry'}
        </Button>
      )}

      {/* Alterations booked with the order (client 2026-10-06, Parts B-D) */}
      {alterationItems.length > 0 && (
        <div className={styles.sectionCard}>
          <h3 className={styles.sectionTitle}>
            <span>🧵</span> Alterations ({alterationItems.length})
          </h3>
          <p className={styles.itemPrice} style={{ margin: '0 0 8px' }}>
            📸 Photograph the pins, or the garment tagged MATCH, for the Garment Passport. &quot;From&quot; items: enter the
            confirmed price. Up to 25% above the listed price is charged now; anything higher is sent to the customer to
            approve and isn&apos;t charged until they do.
          </p>
          {alterationItems.map((item) => {
            const meta = DRY_CLEAN_PRICES[item.garment_type];
            const decided = ['approved', 'declined', 'returned'].includes(item.quote_status || '');
            const priced = alterationPrices.find((p) => p.item.id === item.id)?.line;
            const bandMax = meta?.fromPrice ? quoteBandMaxCents(meta.price) / 100 : null;
            return (
              <div key={item.id} className={styles.itemCounterCard} style={{ alignItems: 'flex-start' }}>
                <div>
                  <span className={styles.itemLabel}>
                    {item.quantity > 1 ? `${item.quantity}x ` : ''}
                    {meta?.label || item.garment_type}
                  </span>
                  <span className={styles.itemPrice}>{item.notes}</span>
                  {decided && <span className={styles.itemPrice}>Customer decision: {item.quote_status}</span>}
                </div>
                {meta?.fromPrice && !decided ? (
                  <label className={styles.itemPrice} style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    Confirmed price each $
                    <input
                      type="number"
                      inputMode="decimal"
                      min={meta.price}
                      step="0.01"
                      placeholder={meta.price.toFixed(2)}
                      value={confirmedPrices[item.id] || ''}
                      onChange={(e) => setConfirmedPrices((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      aria-label={`Confirmed price for each ${meta.label}`}
                      style={{ width: '90px' }}
                    />
                    <span>
                      {priced?.ok && priced.awaitingApproval
                        ? "needs the customer's OK"
                        : `charged now (up to $${bandMax?.toFixed(2)})`}
                    </span>
                  </label>
                ) : (
                  <span className={styles.itemPrice}>${Number(item.subtotal || 0).toFixed(2)}</span>
                )}
              </div>
            );
          })}
          {customerPhotos.length > 0 && (
            <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
              {customerPhotos.map((photo) => (
                <button key={photo.id} type="button" onClick={() => onZoomPhoto(photo.photo_url)} style={{ background: 'none', border: '1px solid #334155', borderRadius: '6px', padding: '4px 8px', color: '#cbd5e1', cursor: 'pointer' }}>
                  Customer photo: {photo.condition_notes || 'repair'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      </>
      )}

      {step === 1 && (
      <>
      {/* Match-Ready Check items 1-5, when the bag comes in (client 2026-10-14) */}
      <MatchReadyChecklist orderId={order.id} phase="intake" />

      {/* Garment Passport Multi-Angle Photos */}
      <div className={styles.sectionCard}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
          <div>
            <h3 className={styles.sectionTitle} style={{ margin: 0 }}>
              <span>📸</span> Garment Passport Photo Inspection ({photos.length})
            </h3>
            <p style={{ fontSize: 'var(--text-xs)', color: '#cbd5e1', margin: '4px 0 0' }}>
              Optional — capture or upload photos if documenting pre-existing stains, damage, or luxury items.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoFileUpload}
              style={{ display: 'none' }}
              id="intakeCameraInput"
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/*"
              onChange={handlePhotoFileUpload}
              style={{ display: 'none' }}
              id="intakeFileInput"
            />

            <Button
              variant="outlineLight"
              size="sm"
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              disabled={isUploadingPhoto}
            >
              📷 {isUploadingPhoto ? 'Uploading...' : 'Capture with Camera'}
            </Button>

            <Button
              variant="outlineLight"
              size="sm"
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploadingPhoto}
            >
              📁 Upload Photo
            </Button>
          </div>
        </div>

        {/* Driver Doorstep Pickup Proof (Reference Only) */}
        {pickupPhotos.length > 0 && (
          <div style={{ marginTop: 'var(--space-3)', padding: '10px 14px', background: '#0f172a', borderRadius: 'var(--radius-md)', border: '1px solid #334155' }}>
            <span style={{ fontSize: '11px', color: '#38bdf8', fontWeight: 600, display: 'block', marginBottom: '6px' }}>
              🚪 Driver Doorstep Pickup Proof (Reference Only)
            </span>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {pickupPhotos.map((p, idx) => (
                <div key={idx} className={styles.photoPreviewBox} style={{ border: '1px solid #38bdf8' }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.photo_url}
                    alt={`Pickup Proof ${idx + 1}`}
                    onClick={() => onZoomPhoto(p.photo_url)}
                    style={{ cursor: 'pointer' }}
                    title="Click to view driver doorstep proof"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {photos.length > 0 && (
          <div className={styles.photoPreviewGrid}>
            {photos.map((p, idx) => (
              <div key={idx} className={styles.photoPreviewBox}>
                <button
                  type="button"
                  className={styles.removePhotoBtn}
                  onClick={() => handleRemovePhoto(idx)}
                  title="Remove this photo"
                >
                  ✕
                </button>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p.preview_url || p.photo_url}
                  alt={`Intake ${idx + 1}`}
                  onClick={() => onZoomPhoto(p.preview_url || p.photo_url)}
                  style={{ cursor: 'pointer' }}
                  title="Click to view full photo"
                />
              </div>
            ))}
          </div>
        )}

        {notesField}
      </div>

      </>
      )}

      {step === 2 && (
        <div className={styles.sectionCard}>
          <h3 className={styles.sectionTitle}>Review</h3>
          <ul style={{ margin: 0, paddingLeft: '18px', color: '#e2e8f0', fontSize: 'var(--text-sm)' }}>
            {isWashFold && <li>Wash &amp; fold: {weightLbs} lbs ({billedWeight} lbs billed) ${washFoldSubtotal.toFixed(2)}</li>}
            {linePrices.map(({ key, line }) => (
              <li key={key}>
                {dryCleanCounts[key]}x {DRY_CLEAN_PRICES[key]?.label || key}{line.ok ? ` $${line.subtotal.toFixed(2)}` : ''}
              </li>
            ))}
            {alterationPrices.map(({ item, line }) => (
              <li key={item.id}>
                {item.quantity}x {DRY_CLEAN_PRICES[item.garment_type]?.label || item.garment_type}{line.ok ? ` $${line.subtotal.toFixed(2)}` : ''}
              </li>
            ))}
          </ul>
        <div className={styles.totalsCol}>
          {isAlreadyFinalized ? (
            <>
              <span style={{ fontSize: 'var(--text-xs)', color: '#94a3b8' }}>ORDER TOTAL:</span>
              <span className={styles.subtotalText}>${Number(order.total || 0).toFixed(2)}</span>
            </>
          ) : (
            <>
              <span style={{ fontSize: 'var(--text-xs)', color: '#94a3b8' }}>
                {charge && charge.credit > 0 ? 'WILL BE CHARGED TO THE CARD:' : 'WILL BE CHARGED:'}
              </span>
              <span className={styles.subtotalText} aria-live="polite">
                {charge ? `$${charge.to_charge.toFixed(2)}` : preview.isFetching ? 'Calculating…' : '—'}
              </span>
              <span style={{ fontSize: 'var(--text-xs)', color: '#cbd5e1' }}>
                {order.status === 'picked_up' ? "Customer's estimate" : 'Current order total'}: ${Number(order.total || 0).toFixed(2)}
              </span>
              <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                {charge
                  ? [
                      `Items $${charge.subtotal.toFixed(2)}`,
                      charge.express_surcharge > 0 && `Express $${charge.express_surcharge.toFixed(2)}`,
                      charge.discount > 0 && `Discounts -$${charge.discount.toFixed(2)}`,
                      charge.delivery_fee > 0 && `Delivery $${charge.delivery_fee.toFixed(2)}`,
                      `${ENV_FEE_LABEL} $${charge.environmental_fee.toFixed(2)}`,
                      `${SALES_TAX_LABEL} $${charge.sales_tax.toFixed(2)}`,
                      charge.credit > 0 && `Account credit -$${charge.credit.toFixed(2)}`,
                    ].filter(Boolean).join(' · ')
                  : `Items so far $${subtotal.toFixed(2)} (before fee and tax)`}
              </span>
            </>
          )}
          {awaitingCount > 0 && (
            <span className={styles.discountPill}>
              {awaitingCount} quoted item{awaitingCount > 1 ? 's' : ''} sent for the customer&apos;s OK: not charged now
            </span>
          )}
        </div>
          {charge?.needs_approval && (
            <div role="alert" style={{ border: '1px solid #f59e0b', borderRadius: 'var(--radius-lg)', padding: '12px', color: '#fde68a', display: 'grid', gap: '8px' }}>
              <strong>Above the ${Number(charge.hold_limit || 0).toFixed(2)} card hold. Add a note here, or a photo under Checks. Nothing is charged until the customer approves.</strong>
              {notesField}
            </div>
          )}
          {charge?.over_estimate && !charge.needs_approval && (
            <div role="alert" style={{ border: '1px solid #f59e0b', borderRadius: 'var(--radius-lg)', padding: '12px', color: '#fde68a', display: 'grid', gap: '8px' }}>
              <strong>Well above the ${charge.estimate.toFixed(2)} estimate. Add a note here, or a photo under Checks. The customer is texted before the card is charged.</strong>
              {notesField}
            </div>
          )}
        </div>
      )}

      {step === 3 && (
        <div className={styles.finalizeBar}>
          <div className={styles.totalsCol}>
            <span style={{ fontSize: 'var(--text-xs)', color: '#94a3b8' }}>{isAlreadyFinalized ? 'ORDER TOTAL:' : charge?.needs_approval ? 'TO BE APPROVED:' : 'WILL BE CHARGED:'}</span>
            <span className={styles.subtotalText}>
              {isAlreadyFinalized ? `$${Number(order.total || 0).toFixed(2)}` : charge ? `$${charge.to_charge.toFixed(2)}` : preview.isFetching ? 'Calculating…' : '—'}
            </span>
            {needsReason && <span role="alert" style={{ fontSize: 'var(--text-xs)', color: '#fde68a' }}>Add a note or photo first (see Review).</span>}
          </div>
          <Button
            variant="primary"
            size="lg"
            onClick={handleFinalizeIntake}
            isLoading={submitIntake.isPending}
            disabled={submitIntake.isPending || !canFinalize}
          >
            {isAlreadyFinalized
              ? '✓ Intake Completed & Payment Settled'
              : charge?.needs_approval
                ? 'Finalize & Ask Customer to Approve'
                : '⚡ Finalize Intake & Charge Card on File'}
          </Button>
        </div>
      )}

      {errors.map((err) => (
        <span key={err} role="alert" style={{ fontSize: 'var(--text-sm)', color: '#fca5a5' }}>
          {err}
        </span>
      ))}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <Button variant="outlineLight" size="lg" type="button" disabled={step === 0} onClick={() => setStep(step - 1)}>
          ← Back
        </Button>
        {step < STEPS.length - 1 && (
          <Button variant="primary" size="lg" type="button" disabled={countBlocked} onClick={() => setStep(step + 1)}>
            Next: {STEPS[step + 1]} →
          </Button>
        )}
      </div>
    </div>
  );
}
