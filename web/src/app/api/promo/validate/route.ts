import { NextResponse } from 'next/server';
import { PROMO_CODE_LAUNCH, ORDER_TWO_DISCOUNT, ORDER_TWO_WINDOW_DAYS } from '@/lib/constants';

const ORDER_TWO_PROMO_LINE = `That first-order code has ended. Your second pickup within ${ORDER_TWO_WINDOW_DAYS} days is $${ORDER_TWO_DISCOUNT} off, automatically.`;
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limiter';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { apiError } from '@/lib/api-errors';
import { hasUsedPromo, promoUsedMessage } from '@/lib/promo';
import { checkReferralForBooking, referrerForCode, REFERRAL_AMOUNT } from '@/lib/referrals';
import { findActiveRep, normalizeRepCode, parseRepCode } from '@/lib/reps';
import { INTRO_ACCEPTED_LINE, INTRO_DISCOUNT, INTRO_RETURNING_LINE, isFirstOrderCustomer } from '@/lib/intro-offer';

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const rateCheck = await checkRateLimitAsync(`promo:${clientIp}`, 10, 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { valid: false, message: 'Too many promo validation attempts. Please try again later.' },
        { status: 429 }
      );
    }

    const { code, email, intro } = await request.json();
    const isSupabaseConfigured =
      Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

    // The $15 card (client 2026-12-18): a rep code's $15 for a new customer. Booking asks with
    // the code typed in either box (a switched-off one falls back to the code stamped at
    // signup, as the booking does), or with intro: true and no code. Only "yes, $15" or "not
    // this time": never whose code. Checked like a friend's code: the signed-in account, or a
    // guest record on this email, never a search by email or phone, so it can't be used to
    // look people up; the booking checks email and phone again before anything is charged.
    const introFor = async (repCode: string | null) => {
      if (!isSupabaseConfigured) return null;
      const supabase = createAdminClient();
      const rep = (repCode ? await findActiveRep(supabase, repCode) : null) ?? (await findActiveRep(supabase, await signedInRepCode(supabase)));
      if (!rep) return null;
      const customerId = await resolveCustomerId(supabase, typeof email === 'string' ? email : null);
      const isNew = customerId ? await isFirstOrderCustomer(supabase, { customerId }) : true;
      return NextResponse.json({
        valid: isNew,
        code: rep.code,
        discount_type: 'intro',
        discount_value: INTRO_DISCOUNT,
        message: isNew ? INTRO_ACCEPTED_LINE : INTRO_RETURNING_LINE,
      });
    };
    if (intro === true && (!code || typeof code !== 'string')) {
      return (await introFor(null)) ?? NextResponse.json({ valid: false, message: '' });
    }

    if (!code || typeof code !== 'string') {
      return NextResponse.json({ valid: false, message: 'Please provide a valid code.' }, { status: 400 });
    }

    const cleanCode = code.trim().toUpperCase();
    if (parseRepCode(normalizeRepCode(cleanCode))) {
      const answer = await introFor(cleanCode);
      if (answer) return answer;
    }

    // The launch code is retired: "First order: no promo" (client 2026-10-14)
    if (cleanCode === PROMO_CODE_LAUNCH) {
      return NextResponse.json({ valid: false, message: ORDER_TWO_PROMO_LINE });
    }

    // 1. Check live Supabase promo_codes table
    if (isSupabaseConfigured) {
      try {
        const supabase = createAdminClient();
        const { data: promo, error } = await supabase
          .from('promo_codes')
          .select('id, code, discount_type, discount_value, max_uses, current_uses, valid_from, valid_until, is_active')
          .eq('code', cleanCode)
          .eq('is_active', true)
          .maybeSingle();

        if (!error && promo) {
          const now = new Date();

          // Validate date window
          if (promo.valid_from && new Date(promo.valid_from) > now) {
            return NextResponse.json({ valid: false, message: 'This promo code is not yet active.' });
          }
          if (promo.valid_until && new Date(promo.valid_until) < now) {
            return NextResponse.json({ valid: false, message: 'This promo code has expired.' });
          }

          // Validate max usage
          if (promo.max_uses !== null && promo.current_uses >= promo.max_uses) {
            return NextResponse.json({ valid: false, message: 'This promo code has reached its maximum usage limit.' });
          }

          // One use per customer (SEC-15), checked here so the customer hears it before the
          // card step instead of at Confirm (P05 AR-02). Signed in: their account. Signed out:
          // a returning guest's record for this email (a registered email must log in to book).
          const customerId = await resolveCustomerId(supabase, typeof email === 'string' ? email : null);
          if (customerId && (await hasUsedPromo(supabase, customerId, cleanCode))) {
            return NextResponse.json({ valid: false, already_used: true, message: promoUsedMessage(cleanCode) });
          }

          const discountValue = Number(promo.discount_value);
          const discountMsg =
            promo.discount_type === 'percentage'
              ? `${discountValue}% discount applied!`
              : `$${discountValue.toFixed(2)} discount applied!`;

          return NextResponse.json({
            valid: true,
            code: promo.code,
            discount_type: promo.discount_type,
            discount_value: discountValue,
            message: discountMsg,
          });
        }

        // A friend's referral code (client 2026-10-10): $15 off a first order
        if (!promo && (await referrerForCode(supabase, cleanCode))) {
          const signedInOrGuest = await resolveCustomerId(supabase, typeof email === 'string' ? email : null);
          const check = await checkReferralForBooking(supabase, cleanCode, { customerId: signedInOrGuest, email: typeof email === 'string' ? email : '' });
          if (!check.ok) return NextResponse.json({ valid: false, message: check.error });
          return NextResponse.json({
            valid: true,
            code: check.code,
            discount_type: 'referral',
            discount_value: REFERRAL_AMOUNT,
            message: `A friend's code: $${REFERRAL_AMOUNT} off your first order!`,
          });
        }
      } catch (dbErr) {
        console.warn('Promo database lookup error, falling back to static constants:', dbErr);
      }
    }

    return NextResponse.json({
      valid: false,
      message: 'Invalid or expired promo code.',
    });
  } catch (err: unknown) {
    return apiError('api/promo/validate', err, 400);
  }
}

async function resolveCustomerId(
  supabase: ReturnType<typeof createAdminClient>,
  email: string | null
): Promise<string | null> {
  try {
    const authClient = await createClient();
    const { data: { user } } = await authClient.auth.getUser();
    if (user) {
      const { data } = await supabase.from('customers').select('id').eq('auth_id', user.id).maybeSingle();
      if (data?.id) return data.id;
    }
  } catch {
    // No session: fall through to the guest lookup
  }

  const cleanEmail = email?.trim();
  if (!cleanEmail) return null;
  const { data: guest } = await supabase.from('customers').select('id, auth_id').eq('email', cleanEmail).maybeSingle();
  return guest && !guest.auth_id ? guest.id : null;
}

/** The rep code stamped on the signed-in customer at signup, if any. */
async function signedInRepCode(supabase: ReturnType<typeof createAdminClient>): Promise<string | null> {
  try {
    const { data: { user } } = await (await createClient()).auth.getUser();
    if (!user) return null;
    const { data } = await supabase.from('customers').select('rep_code').eq('auth_id', user.id).maybeSingle();
    return data?.rep_code ?? null;
  } catch {
    return null;
  }
}
