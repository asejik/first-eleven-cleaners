import { describe, it, expect, vi, beforeEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

// Client 2026-12-07: the printed QR codes open booking and record which piece was scanned.
const inserts: Record<string, unknown>[] = [];
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ insert: async (v: Record<string, unknown>) => (inserts.push(v), { error: null }) }) }),
}));
vi.mock('@/lib/rate-limiter', () => ({ checkRateLimitAsync: async () => ({ allowed: true }), getClientIp: () => '1.1.1.1' }));

import { printLink } from '@/lib/print-links';
import { bookingAttribution, parseSourceCookie, PRINT_SOURCES } from '@/lib/marketing-source';

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)';
const scan = (path: string, headers: Record<string, string> = {}) =>
  new Request(`https://firstelevencleaners.com${path}`, { headers: { 'user-agent': PHONE, ...headers } });

beforeEach(() => {
  inserts.length = 0;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
});

describe('printed QR links', () => {
  it('the four printed addresses exist and stay', () => {
    for (const piece of ['lc', 'card', 'ref', 'bag']) {
      const file = `src/app/${piece}/route.ts`;
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file, 'utf8')).toContain(`printLink(request, '${piece}')`);
    }
    expect(PRINT_SOURCES).toEqual({ lc: 'PRINT-LC', card: 'PRINT-CARD', ref: 'PRINT-REF', bag: 'PRINT-BAG' });
  });

  it('records the scan, sets the source cookie and opens booking', async () => {
    const res = await printLink(scan('/bag'), 'bag');
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://firstelevencleaners.com/book');
    expect(inserts[0]).toMatchObject({ source: 'PRINT-BAG', channel: 'qr', event: 'visit' });
    const cookie = res.cookies.get('fe_src')?.value;
    expect(parseSourceCookie(cookie)).toMatchObject({ source: 'PRINT-BAG', channel: 'qr' });
    // the booking is stamped with the piece
    expect(await bookingAttribution({} as never, { cookieHeader: `fe_src=${cookie}`, phoneE164: null })).toEqual({ source: 'PRINT-BAG', channel: 'qr' });
  });

  it('keeps the first van or piece visit', async () => {
    const first = (await printLink(scan('/lc'), 'lc')).cookies.get('fe_src')!.value;
    const res = await printLink(scan('/card', { cookie: `fe_src=${first}` }), 'card');
    expect(res.cookies.get('fe_src')).toBeUndefined();
    expect(inserts[1]).toMatchObject({ source: 'PRINT-CARD' });
  });

  it('/ref passes a driver code on; link previews are not counted', async () => {
    const res = await printLink(scan('/ref?rep=1d-w1-jm', { 'user-agent': 'WhatsApp/2.0' }), 'ref');
    expect(res.headers.get('location')).toBe('https://firstelevencleaners.com/book?rep=1D-W1-JM');
    expect(inserts).toHaveLength(0);
  });
});
