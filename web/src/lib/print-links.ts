import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limiter';
import { reportError } from '@/lib/error-reporting';
import { ROUTES } from '@/lib/constants';
import { normalizeRepCode } from '@/lib/reps';
import {
  PRINT_SOURCES,
  SOURCE_COOKIE,
  SOURCE_COOKIE_DAYS,
  recordMarketingEvent,
  sourceCookieValue,
  sourceFromCookieHeader,
  type PrintPiece,
} from '@/lib/marketing-source';

/**
 * A printed piece's QR code (client 2026-12-07): records the scan, sets the same 60-day cookie
 * as the van page (the first van or piece visit stays), and opens booking. /ref?rep=CODE fills
 * the driver's code, in case a card is ever printed per driver. Never fails: a scan always
 * lands on booking.
 */
const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');
// Link previews (a link pasted into a chat) are not scans
const PREVIEW = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|discord|telegram/i;

export async function printLink(request: Request, piece: PrintPiece): Promise<NextResponse> {
  const source = PRINT_SOURCES[piece];
  const url = new URL(request.url);
  const target = new URL(ROUTES.book, url);
  const rep = normalizeRepCode(url.searchParams.get('rep'));
  if (rep) target.searchParams.set('rep', rep);
  const response = NextResponse.redirect(target, 307);
  response.headers.set('Cache-Control', 'no-store');

  const existing = sourceFromCookieHeader(request.headers.get('cookie'));
  const visitorId = existing?.visitorId ?? randomUUID();
  try {
    const human = !PREVIEW.test(request.headers.get('user-agent') ?? '');
    const rate = await checkRateLimitAsync(`print-visit:${getClientIp(request)}`, 60, 10 * 60 * 1000);
    if (human && rate.allowed && isSupabaseConfigured()) {
      await recordMarketingEvent(createAdminClient(), { source, channel: 'qr', event: 'visit', visitorId });
    }
  } catch (err) {
    reportError('print-links', err, { details: `${source} scan not recorded` });
  }
  if (!existing) {
    response.cookies.set(SOURCE_COOKIE, sourceCookieValue('qr', visitorId, source), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SOURCE_COOKIE_DAYS * 24 * 60 * 60,
    });
  }
  return response;
}
