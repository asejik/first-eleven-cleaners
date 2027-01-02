'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui';
import { ROUTES } from '@/lib/constants';
import type { SalesSwitch } from '@/lib/sales-switch';

/** Whether the owner can open the Sales Command Center: not while the sales tools are off (the page doesn't exist then). */
export function useSalesOpenForOwner(enabled = true): boolean {
  const { data } = useQuery<SalesSwitch>({
    queryKey: ['sales_switch'],
    queryFn: async () => {
      const res = await fetch('/api/mission-control/sales-switch');
      if (!res.ok) throw new Error('Could not load the sales switch');
      return res.json();
    },
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    enabled,
  });
  return Boolean(data && data.mode !== 'off');
}

/** The way into the Sales Command Center from the Growth tab. Nothing while the sales tools are off. */
export function SalesLinkCard() {
  if (!useSalesOpenForOwner()) return null;
  return (
    <Card variant="bordered" padding="lg" style={{ background: '#0d1527', borderColor: '#1e293b' }}>
      <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#ffffff', margin: '0 0 4px' }}>Field sales</h3>
      <p style={{ fontSize: '13px', color: '#94a3b8', margin: '0 0 8px' }}>Mission 1,000, the team’s week, prospects and conversions.</p>
      <Link href={ROUTES.salesCommandCenter} style={{ color: '#C9A14A', fontWeight: 700, textDecoration: 'underline' }}>Open the Sales Command Center</Link>
    </Card>
  );
}
