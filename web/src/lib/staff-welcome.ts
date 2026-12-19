import type { createAdminClient } from '@/lib/supabase/admin';
import { getAppBaseUrl } from '@/lib/constants';
import { sendEmail, buildStaffWelcomeEmailHtml } from '@/lib/resend';
import { reportError } from '@/lib/error-reporting';
import { STAFF_ROLE_LABELS } from '@/lib/staff-routes';
import type { StaffRole } from '@/types';

const WORK_PAGES: Record<StaffRole, string> = {
  driver: '/staff/driver',
  intake_staff: '/mission-control/intake',
  rep: '/rep',
  sales_manager: '/mission-control/sales',
};

/**
 * Emails a new staff member a one-time link to set their own password (client 2026-12-02).
 * Never sends a password. False when it could not be sent; adding the staff member still stands.
 */
export async function sendStaffWelcome(
  admin: ReturnType<typeof createAdminClient>,
  { email, name, role }: { email: string; name: string; role: StaffRole }
): Promise<boolean> {
  try {
    const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email });
    const token = data?.properties?.hashed_token;
    if (error || !token) throw error || new Error('No password token returned');
    const base = getAppBaseUrl();
    const sent = await sendEmail({
      to: email,
      subject: 'Set up your First Eleven staff login',
      html: buildStaffWelcomeEmailHtml({
        name,
        email,
        roleLabel: STAFF_ROLE_LABELS[role],
        link: `${base}/auth/confirm?token_hash=${encodeURIComponent(token)}&type=recovery`,
        forgotLink: `${base}/forgot-password`,
        workLink: `${base}${WORK_PAGES[role]}`,
      }),
    });
    if (!sent.success) throw new Error(String(sent.error));
    return true;
  } catch (err) {
    reportError('staff/welcome', err, { details: 'Staff welcome email not sent' });
    return false;
  }
}
