'use client';

import { Badge } from '@/components/ui';
import type { Order } from '@/types';
import styles from '@/app/staff/driver/page.module.css';
import { formatDeliveryDate } from '@/lib/order-progress';

export interface DriverStopCardProps {
  order: Order;
  stopIndex: number;
  type: 'to_pickup' | 'in_van' | 'picked_up' | 'ready_at_plant' | 'to_deliver' | 'delivered';
  onActionClick?: (order: { id: string; number: string; type: 'pickup' | 'delivery' | 'no_show' }) => void;
  onLoadForDelivery?: (orderId: string, orderNumber: string) => void;
  onArrived?: (orderId: string, orderNumber: string) => void;
  onZoomPhoto?: (url: string) => void;
  isActionPending?: boolean;
}

function formatTimestamp(timestamp?: string | null) {
  if (!timestamp) return null;
  const dateObj = new Date(timestamp);
  if (isNaN(dateObj.getTime())) return null;
  return (
    dateObj.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) +
    ' at ' +
    dateObj.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })
  );
}

/** Gate code and delivery instructions the customer saved in Preferences (P05 AR-03) */
function CustomerAccessNotes({ order }: { order: Order }) {
  const prefs = order.customer?.preferences;
  if (!prefs?.gate_code && !prefs?.delivery_instructions) return null;
  return (
    <div className={styles.notesAlert}>
      {prefs.gate_code && (
        <div>
          <strong>Gate Code:</strong> {prefs.gate_code}
        </div>
      )}
      {prefs.delivery_instructions && (
        <div>
          <strong>Customer Instructions:</strong> {prefs.delivery_instructions}
        </div>
      )}
    </div>
  );
}

export function DriverStopCard({
  order,
  stopIndex,
  type,
  onActionClick,
  onLoadForDelivery,
  onArrived,
  onZoomPhoto,
  isActionPending = false,
}: DriverStopCardProps) {
  const customer = order.customer;
  const address = order.address;
  const orderNum = order.order_number || order.id.slice(0, 8);
  const mapsUrl = address
    ? `https://maps.google.com/?q=${encodeURIComponent(`${address.street}, ${address.city}, ${address.state} ${address.zip}`)}`
    : '#';

  // "I've arrived" records the time once per stop; hand-over customers also get a text (client 2026-12-02)
  const arrived = order.events?.some((e) => e.status === order.status && e.note?.startsWith('Driver arrived'));
  const arrivedButton = (
    <>
    {order.handover_in_person && (
      <div className={styles.notesAlert} style={{ marginBottom: 'var(--space-2)' }}>
        <strong>🤝 Hand over in person:</strong> they get a text when you tap &quot;I&apos;ve arrived&quot;.
      </div>
    )}
    <button
      type="button"
      className={styles.navBtn}
      style={{ width: '100%', marginBottom: 'var(--space-2)' }}
      disabled={arrived || isActionPending}
      onClick={() => onArrived?.(order.id, orderNum)}
    >
      {arrived ? '✓ Arrival recorded' : "I've arrived"}
    </button>
    </>
  );

  if (type === 'to_pickup') {
    return (
      <div className={styles.stopCard}>
        <div className={styles.stopHead}>
          <div>
            <span className={styles.stopNumber}>Stop #{stopIndex + 1} • Pickup</span>
            <h2 className={styles.customerName}>{customer?.full_name || 'Customer'}</h2>
          </div>
          <Badge variant="warning">
            {formatDeliveryDate(order.pickup_date)} · {order.pickup_window === 'morning' ? 'Morning' : 'Evening'}
          </Badge>
        </div>

        <div className={styles.addressBox}>
          <span className={styles.streetText}>
            📍 {address?.street} {address?.unit && `(${address?.unit})`}
          </span>
          <p className={styles.cityZipText}>
            {address?.city}, {address?.state} {address?.zip}
          </p>
          {address?.delivery_notes && (
            <div className={styles.notesAlert}>
              <strong>Access / Porch Note:</strong> {address.delivery_notes}
            </div>
          )}
          <CustomerAccessNotes order={order} />
          {order.needs_routine_bag && (
            <div className={styles.notesAlert}>
              <strong>🎒 Bring a Routine bag{order.routine_bag_number ? ` (Founding, numbered #${order.routine_bag_number})` : ''}:</strong> this member hasn&apos;t had theirs yet. Tell the office once it&apos;s handed over.
            </div>
          )}
        </div>

        <div className={styles.actionsGrid}>
          <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className={styles.navBtn}>
            🗺️ GPS Map
          </a>
          <a href={`tel:${customer?.phone || ''}`} className={styles.navBtn}>
            📞 Call
          </a>
        </div>

        {arrivedButton}
        <button
          type="button"
          className={`${styles.primaryActionBtn} ${styles.pickupBtn}`}
          onClick={() => onActionClick?.({ id: order.id, number: orderNum, type: 'pickup' })}
        >
          📸 Confirm Pickup + Photo Proof
        </button>
        {/* No-show (client 2026-10-10): a photo shows the bag wasn't out; the fee is automatic */}
        <button
          type="button"
          className={styles.navBtn}
          style={{ width: '100%', marginTop: 'var(--space-2)' }}
          onClick={() => onActionClick?.({ id: order.id, number: orderNum, type: 'no_show' })}
        >
          🚫 Bag Not Out
        </button>
      </div>
    );
  }

  if (type === 'in_van') {
    const pickupPhotos = (order.photos || []).filter((p) => p.photo_type === 'pickup_proof');
    return (
      <div className={styles.stopCard}>
        <div className={styles.stopHead}>
          <div>
            <span className={styles.stopNumber}>In Van #{stopIndex + 1}</span>
            <h2 className={styles.customerName}>{customer?.full_name}</h2>
          </div>
          <Badge variant="picked_up">In Van En Route</Badge>
        </div>

        <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
          {pickupPhotos.map((photo) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={photo.id}
              src={photo.photo_url}
              alt="Pickup Verification"
              className={styles.proofThumb}
              onClick={() => onZoomPhoto?.(photo.photo_url)}
            />
          ))}
          <div style={{ fontSize: 'var(--text-xs)', color: '#cbd5e1' }}>
            <div>📍 {address?.street}, {address?.city}</div>
            <div style={{ color: '#10b981', marginTop: '2px' }}>
              🚚 Secured in van • Ready for plant drop-off
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (type === 'picked_up') {
    const pickupPhoto = order.photos?.find((p) => p.photo_type === 'pickup_proof');
    const pickupEvent = order.events?.find((e) => e.status === 'picked_up');
    const pickupTime = pickupPhoto?.captured_at || pickupEvent?.timestamp || order.created_at;
    const formattedTime = formatTimestamp(pickupTime);

    return (
      <div className={styles.stopCard} style={{ opacity: 0.95 }}>
        <div className={styles.stopHead}>
          <div>
            <span className={styles.stopNumber}>Collected #{stopIndex + 1} • #{orderNum}</span>
            <h2 className={styles.customerName}>{customer?.full_name || 'Customer'}</h2>
          </div>
          <Badge variant="picked_up">🏢 Plant Delivered</Badge>
        </div>

        <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
          {pickupPhoto && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={pickupPhoto.photo_url}
              alt="Pickup Verification"
              className={styles.proofThumb}
              onClick={() => onZoomPhoto?.(pickupPhoto.photo_url)}
              title="Click to view photo proof"
            />
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
            <span style={{ fontSize: 'var(--text-xs)', color: '#cbd5e1' }}>
              📍 {address?.street}, {address?.city}
            </span>
            {formattedTime && (
              <span style={{ fontSize: '11px', color: '#38bdf8', fontWeight: 500 }}>
                🕒 Picked Up: {formattedTime}
              </span>
            )}
            <span style={{ fontSize: '11px', color: '#10b981' }}>
              ✓ Handed off to Central Intake
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (type === 'ready_at_plant') {
    return (
      <div className={styles.stopCard} style={{ borderLeft: '3px solid #f59e0b' }}>
        <div className={styles.stopHead}>
          <div>
            <span className={styles.stopNumber}>Plant Order #{stopIndex + 1}</span>
            <h2 className={styles.customerName}>{customer?.full_name || 'Customer'}</h2>
          </div>
          <Badge variant="cleaning">Ready at Plant</Badge>
        </div>

        <div className={styles.addressBox}>
          <span className={styles.streetText}>
            📍 Destination: {address?.street} {address?.unit && `(${address?.unit})`}
          </span>
          <p className={styles.cityZipText}>
            {address?.city}, {address?.state} {address?.zip}
          </p>
          {address?.delivery_notes && (
            <div className={styles.notesAlert}>
              <strong>Drop Spot:</strong> {address.delivery_notes}
            </div>
          )}
          <CustomerAccessNotes order={order} />
        </div>

        <div style={{ display: 'flex', gap: '8px', marginTop: 'var(--space-3)' }}>
          <button
            type="button"
            className={`${styles.primaryActionBtn} ${styles.deliverBtn}`}
            onClick={() => onLoadForDelivery?.(order.id, orderNum)}
            disabled={isActionPending}
            style={{ flex: 1 }}
          >
            🚐 Load into My Van
          </button>
          <button
            type="button"
            className={`${styles.primaryActionBtn} ${styles.pickupBtn}`}
            onClick={() => onActionClick?.({ id: order.id, number: orderNum, type: 'delivery' })}
            style={{ flex: 1 }}
          >
            ✅ Deliver + Proof
          </button>
        </div>
      </div>
    );
  }

  if (type === 'to_deliver') {
    return (
      <div className={styles.stopCard} style={{ borderLeft: '3px solid #10b981' }}>
        <div className={styles.stopHead}>
          <div>
            <span className={styles.stopNumber}>Drop #{stopIndex + 1}</span>
            <h2 className={styles.customerName}>{customer?.full_name || 'Customer'}</h2>
          </div>
          <Badge variant="out_for_delivery">
            {formatDeliveryDate(order.delivery_date)} · {order.delivery_window === 'morning' ? 'Morning (7:30-10AM)' : 'Evening (5-8PM)'}
          </Badge>
        </div>

        <div className={styles.addressBox}>
          <span className={styles.streetText}>
            📍 {address?.street} {address?.unit && `(${address?.unit})`}
          </span>
          <p className={styles.cityZipText}>
            {address?.city}, {address?.state} {address?.zip}
          </p>
          {address?.delivery_notes && (
            <div className={styles.notesAlert}>
              <strong>Drop Spot:</strong> {address.delivery_notes}
            </div>
          )}
          <CustomerAccessNotes order={order} />
        </div>

        <div className={styles.actionsGrid}>
          <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className={styles.navBtn}>
            🗺️ GPS Map
          </a>
          <a href={`tel:${customer?.phone || ''}`} className={styles.navBtn}>
            📞 Call Customer
          </a>
        </div>

        {arrivedButton}
        <button
          type="button"
          className={`${styles.primaryActionBtn} ${styles.pickupBtn}`}
          onClick={() => onActionClick?.({ id: order.id, number: orderNum, type: 'delivery' })}
        >
          ✅ Confirm Delivered + Photo Proof
        </button>
      </div>
    );
  }

  // type === 'delivered'
  const deliveryPhoto = order.photos?.find((p) => p.photo_type === 'delivery_proof');
  const deliveryEvent = order.events?.find((e) => e.status === 'delivered');
  const deliveryTime = deliveryPhoto?.captured_at || deliveryEvent?.timestamp || order.updated_at || order.delivery_date;
  const formattedTime = formatTimestamp(deliveryTime);

  return (
    <div className={styles.stopCard} style={{ opacity: 0.95 }}>
      <div className={styles.stopHead}>
        <div>
          <span className={styles.stopNumber}>Drop #{stopIndex + 1} • #{orderNum}</span>
          <h2 className={styles.customerName}>{customer?.full_name || 'Customer'}</h2>
        </div>
        <Badge variant="delivered">Delivered</Badge>
      </div>

      <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
        {deliveryPhoto && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={deliveryPhoto.photo_url}
            alt="Delivery Verification"
            className={styles.proofThumb}
            onClick={() => onZoomPhoto?.(deliveryPhoto.photo_url)}
            title="Click to view delivery proof"
          />
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <span style={{ fontSize: 'var(--text-xs)', color: '#cbd5e1' }}>
            📍 {address?.street}, {address?.city}
          </span>
          {formattedTime && (
            <span style={{ fontSize: '11px', color: '#34d399', fontWeight: 500 }}>
              🕒 Delivered: {formattedTime}
            </span>
          )}
          <span style={{ fontSize: '11px', color: '#10b981' }}>
            ✓ Verified drop-off at customer doorstep
          </span>
        </div>
      </div>
    </div>
  );
}
