import { printLink } from '@/lib/print-links';

// Printed QR code (client 2026-12-07): keep this address live for good.
export const dynamic = 'force-dynamic';
export const GET = (request: Request) => printLink(request, 'card');
