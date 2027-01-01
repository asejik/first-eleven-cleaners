import type { createAdminClient } from '@/lib/supabase/admin';
import { reportError } from '@/lib/error-reporting';

type AdminClient = ReturnType<typeof createAdminClient>;

/** Deactivated on the staff roster: the login is banned, or marked not active. They keep their role until removed. */
export const isDeactivatedLogin = (u: { banned_until?: string | null; user_metadata?: { is_active?: unknown } | null }, now: Date = new Date()): boolean =>
  Boolean(u.banned_until && new Date(u.banned_until) > now) || u.user_metadata?.is_active === false;

/**
 * The staff in `rows` who can still sign in, for lists where someone is chosen for new work (a
 * day's plan, stock, a follow-up). Deactivation lives on the login, not on the customers row. If
 * the logins can't be read, everyone is kept: a longer list is better than an empty one.
 */
export async function activeStaffOnly<T extends { auth_id: string | null }>(supabase: AdminClient, rows: T[]): Promise<T[]> {
  if (rows.length === 0) return rows;
  try {
    // Only these people's logins: staff lists are short, the list of every login is not
    const ids = [...new Set(rows.map((r) => r.auth_id).filter((id): id is string => Boolean(id)))];
    const off = new Set<string>();
    await Promise.all(
      ids.map(async (id) => {
        const { data, error } = await supabase.auth.admin.getUserById(id);
        if (error) throw error;
        if (data.user && isDeactivatedLogin(data.user)) off.add(id);
      })
    );
    return rows.filter((r) => !r.auth_id || !off.has(r.auth_id));
  } catch (err) {
    reportError('staff-active', err, { details: 'Could not read which staff are deactivated: listing everyone' });
    return rows;
  }
}
