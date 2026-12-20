import { notFound } from 'next/navigation';
import { canOpenSalesPage } from '@/lib/sales-access';
import { SalesCommandCenter } from '@/components/sales/SalesCommandCenter';

/** The Sales Command Center (Phase 2). Behind the sales switch: closed, it doesn't exist. */
export const dynamic = 'force-dynamic';

export default async function SalesCommandCenterPage() {
  if (!(await canOpenSalesPage())) notFound();
  return <SalesCommandCenter />;
}
