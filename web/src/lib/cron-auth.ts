import { timingSafeEqual } from 'node:crypto';

/** "Authorization: Bearer <CRON_SECRET>". Fails closed without a secret set. */
export function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET || '';
  if (secret.length < 16) return false;
  const given = Buffer.from(request.headers.get('authorization') || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
