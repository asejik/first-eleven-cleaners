'use client';

import { Card } from '@/components/ui';
import { ORDER_STATUS_MAP } from '@/lib/constants';
import { formatDeliveryDate } from '@/lib/order-progress';
import { todayView, type ActionItem } from '@/lib/today';
import type { Claim, Order } from '@/types';

interface TodayHomeProps {
  orders: Order[];
  claims: Claim[];
  onOpenBoard: () => void;
  onOpenClaims: () => void;
}

const card = { background: '#0d1527', borderColor: '#1e293b' } as const;
const heading = { fontSize: '16px', fontWeight: 800, color: '#ffffff', margin: '0 0 8px' } as const;
const row = {
  display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', width: '100%', textAlign: 'left',
  background: 'transparent', border: 0, borderTop: '1px solid #1e293b', padding: '10px 0', color: '#e2e8f0', fontSize: '13px', cursor: 'pointer',
} as const;

function OrderRow({ order, detail, onClick }: { order: Order; detail: string; onClick: () => void }) {
  return (
    <button type="button" style={row} onClick={onClick}>
      <span>
        <strong>{order.customer?.full_name || 'Customer'}</strong> #{order.order_number || order.id.slice(0, 8)}
      </span>
      <span style={{ color: '#cbd5e1' }}>{detail}</span>
    </button>
  );
}

/** Mission Control's first screen (client 2026-12-01). Tap a line to open the board or claims. */
export function TodayHome({ orders, claims, onOpenBoard, onOpenClaims }: TodayHomeProps) {
  const view = todayView(orders, claims);
  const status = (o: Order) => ORDER_STATUS_MAP[o.status]?.label || o.status;
  const section = (title: string, list: Order[], empty: string, detail: (o: Order) => string) => (
    <Card variant="bordered" padding="lg" style={card}>
      <h3 style={heading}>{title} ({list.length})</h3>
      {list.length === 0 ? (
        <p style={{ color: '#94a3b8', margin: 0, fontSize: '13px' }}>{empty}</p>
      ) : (
        list.map((o) => <OrderRow key={o.id} order={o} detail={detail(o)} onClick={onOpenBoard} />)
      )}
    </Card>
  );
  const actionRow = (a: ActionItem) =>
    a.order ? (
      <OrderRow key={a.key} order={a.order} detail={a.reason} onClick={onOpenBoard} />
    ) : (
      <button key={a.key} type="button" style={row} onClick={onOpenClaims}>
        <strong>{a.claim?.customer?.full_name || 'Customer'}</strong>
        <span style={{ color: '#cbd5e1' }}>{a.reason}</span>
      </button>
    );

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      <p style={{ color: '#cbd5e1', margin: 0, fontWeight: 700 }}>Today, {formatDeliveryDate(view.today)}</p>
      <Card variant="bordered" padding="lg" style={{ ...card, borderColor: view.actions.length ? '#C9A14A' : '#1e293b' }}>
        <h3 style={heading}>Needs action ({view.actions.length})</h3>
        {view.actions.length === 0 ? <p style={{ color: '#94a3b8', margin: 0, fontSize: '13px' }}>Nothing needs you right now.</p> : view.actions.map(actionRow)}
      </Card>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px', alignItems: 'start' }}>
        {section('New bookings', view.newBookings, 'No new bookings yet today.', (o) => `Pickup ${formatDeliveryDate(o.pickup_date, o.pickup_window)}`)}
        {section('Pickups', view.pickups, 'No pickups today.', (o) => `${o.pickup_window === 'morning' ? 'Morning' : 'Evening'} · ${status(o)}`)}
        {section('Deliveries', view.deliveries, 'No deliveries today.', (o) => `${o.delivery_window === 'morning' ? 'Morning' : 'Evening'} · ${status(o)}`)}
      </div>
    </div>
  );
}
