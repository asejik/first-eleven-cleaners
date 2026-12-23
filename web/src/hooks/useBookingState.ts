'use client';

import { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  catalogSubtotal,
  catalogLineTotal,
  WASH_FOLD_PRICE_PER_LB,
  WASH_FOLD_MINIMUM_PRICE,
  calculateOrderFinancials,
  isExpressExcluded,
  orderMinimumGap,
  memberZoneMinimum,
  MEMBER_PROMO_NOT_COMBINED,
  type ZoneConfig,
} from '@/lib/constants';
import {
  zoneDeliveryDate,
  isRoutineFrequency,
  nextZoneRouteDay,
  isZoneRouteDay,
  DEFAULT_COVERAGE,
  type Coverage,
} from '@/lib/coverage';
import { useCoverage, useAddressCoverage } from '@/hooks/useCoverage';
import { addDaysToDate, dayOfWeek } from '@/lib/texas-time';
import { useUIStore } from '@/stores/ui-store';
import { useAuth } from '@/hooks/useAuth';
import { useAvailableSlots, useValidatePromoCode, useSubmitBooking } from '@/hooks/useBooking';
import { earliestPickupDate, isExpressPickupDay, latestPickupDate, FOUNDER_HEAD_START_DAYS } from '@/lib/schedule';
import { promoFinancialInputs, type AppliedPromo } from '@/lib/promo';
import { normalizeRepCode, REP_CODE_PATTERN } from '@/lib/reps';
import { INTRO_DISCOUNT, INTRO_RETURNING_LINE } from '@/lib/intro-offer';
import { planFromQuery } from '@/lib/routine';
import { cityForZip } from '@/lib/city-pages';
import { bookingAddressFields, defaultAddress } from '@/lib/saved-addresses';
import { useCustomerAddresses } from '@/hooks/useAddresses';
import type { Address } from '@/types';
import { holdAmountFor, shouldPlaceHoldNow } from '@/lib/payment-hold';
import {
  newAlterationDraft,
  draftToLine,
  checkAlterationLine,
  buttonsOnlyError,
  type AlterationDraft,
} from '@/lib/alterations';

// Helper to format local date to YYYY-MM-DD (avoiding UTC timezone shift)
export function formatLocalDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Helper to format display date (e.g. Wednesday, Sep 2, 2026)
export function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

// Earliest pickup dates come from the same Dallas-time rules the server enforces (PR-12)
export function getMinPickupDate(tier: 'standard' | 'express_24hr' = 'standard') {
  return earliestPickupDate(tier);
}

// Estimated delivery date: the same rule the server stores. The plant runs Mon-Fri; Zones 3
// and 4 deliver on their next route day (client 2026-10-07, 8B).
export function getEstimatedDeliveryDate(
  pickupDateStr: string,
  tier: 'standard' | 'express_24hr' = 'standard',
  hasAlterations = false,
  zone: ZoneConfig | null = null,
  coverage: Coverage = DEFAULT_COVERAGE
) {
  if (!pickupDateStr) return '';
  // An order with alterations returns together on the alteration date (Parts B-D)
  return formatDisplayDate(zoneDeliveryDate(zone, pickupDateStr, tier, { alterations: hasAlterations }, coverage));
}

/** The next days this zone picks up on, from the earliest one. */
function soonestCandidates(zone: ZoneConfig | null, latest: string): string[] {
  const dates: string[] = [];
  let date = earliestPickupDate('standard');
  while (dates.length < 7 && date <= latest) {
    if (dayOfWeek(date) !== 0 && (!zone || isZoneRouteDay(zone, date))) dates.push(date);
    date = addDaysToDate(date, 1);
  }
  return dates;
}

/** Zones with set route days pick from a list: Zone 3/4 route days, Zone 5 run dates (client 8B-8C). */
// Only days inside the booking window (14 days ahead, a founder 15: client 2026-10-11)
function routeDateOptions(zone: ZoneConfig | null, coverage: Coverage, zone5Runs: string[] | null, latest: string): string[] | null {
  if (!zone) return null;
  // Zone 5: the next open run always shows (its first can be weeks out), later ones in the window
  if (zone.id === 'zone_5') return zone5Runs ? zone5Runs.filter((d, i) => i === 0 || d <= latest) : null;
  if (zone.routeDays.length >= 6) return null;
  const dates: string[] = [];
  let date = nextZoneRouteDay(zone, earliestPickupDate('standard'), coverage);
  while (dates.length < 8 && date <= latest) {
    dates.push(date);
    date = nextZoneRouteDay(zone, addDaysToDate(date, 1), coverage);
  }
  return dates;
}

/** The "Book with them" link's token, for this browser tab only. */
const LEAD_STORAGE_KEY = 'f11_booking_lead';

export function useBookingState() {
  const { user, isLoading: authLoading } = useAuth();
  const addToast = useUIStore((s) => s.addToast);

  // Flow State (1 to 6)
  const [step, setStep] = useState<number>(1);

  // Step 1: Customer & Address
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [smsConsent, setSmsConsent] = useState<boolean>(Boolean(user?.sms_consent) || false);
  const [smsPromotionsConsent, setSmsPromotionsConsent] = useState<boolean>(Boolean(user?.sms_promotions_consent) || false);
  // Required checkout acceptance of the hold-and-charge terms (Part A)
  const [paymentTermsAccepted, setPaymentTermsAccepted] = useState(false);
  const [street, setStreet] = useState('');
  const [unit, setUnit] = useState('');
  const [city, setCity] = useState('Dallas');
  const [zip, setZip] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [handoverInPerson, setHandoverInPerson] = useState(false);
  // The zone comes from the ZIP lists, or the driving distance for anything else (client 8A)
  const coverage = useCoverage();
  const addressCoverage = useAddressCoverage({ street, city, zip }, coverage);
  const detectedZone: ZoneConfig | null = addressCoverage.resolution.status === 'served' ? addressCoverage.resolution.zone : null;
  const isWaitlist = addressCoverage.resolution.status === 'waitlist';

  // Prefill contact details when the signed-in customer loads. The login now arrives after
  // the first render (P05 AR-05), so the initial values above are empty. Adjusted during
  // render when the customer changes; never overwrites anything already typed.
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  if (user && prefilledFor !== user.id) {
    setPrefilledFor(user.id);
    if (!fullName) setFullName(user.full_name || '');
    if (!email) setEmail(user.email || '');
    if (!phone) setPhone(user.phone || '');
    if (user.sms_consent) setSmsConsent(true);
    if (user.sms_promotions_consent) setSmsPromotionsConsent(true);
  }

  // Saved addresses (client review 2026-10-20, #13): a signed-in customer's default address is
  // filled in when the address is still empty (a restored draft wins), and any saved one can be
  // picked on the Address step
  const isCustomer = Boolean(user && (!user.role || user.role === 'customer'));
  const { data: addressData } = useCustomerAddresses({ enabled: isCustomer });
  const savedAddresses = isCustomer ? addressData?.addresses ?? [] : [];
  const applySavedAddress = (a: Address | null) => {
    const f = a ? bookingAddressFields(a) : { street: '', unit: '', city: 'Dallas', zip: '', deliveryNotes: '' };
    setStreet(f.street);
    setUnit(f.unit);
    setCity(f.city);
    setZip(f.zip);
    setDeliveryNotes(f.deliveryNotes);
  };
  const [addressPrefilledFor, setAddressPrefilledFor] = useState<string | null>(null);
  if (user && savedAddresses.length > 0 && addressPrefilledFor !== user.id) {
    setAddressPrefilledFor(user.id);
    if (!street.trim() && !zip.trim()) applySavedAddress(defaultAddress(savedAddresses));
  }

  // Step 2: Services
  const [serviceType, setServiceType] = useState<'dry_clean' | 'wash_fold' | 'mixed'>('mixed');
  const [washFoldWeight, setWashFoldWeight] = useState<number>(15);
  const [dryCleanQuantities, setDryCleanQuantities] = useState<Record<string, number>>({});
  // Alterations: one line per piece with its fit instruction (Parts B-D)
  const [alterationLines, setAlterationLines] = useState<AlterationDraft[]>([]);
  const addAlteration = (garmentType: string) => setAlterationLines((prev) => [...prev, newAlterationDraft(garmentType)]);
  const updateAlteration = (uid: string, patch: Partial<AlterationDraft>) =>
    setAlterationLines((prev) => prev.map((l) => (l.uid === uid ? { ...l, ...patch } : l)));
  const removeAlteration = (uid: string) => setAlterationLines((prev) => prev.filter((l) => l.uid !== uid));

  // Step 3: Schedule
  const [expressTier, setExpressTier] = useState<'standard' | 'express_24hr'>('standard');
  const [pickupDate, setPickupDate] = useState<string>(getMinPickupDate('standard'));
  const [pickupWindow, setPickupWindow] = useState<'morning' | 'evening'>('morning');
  const [frequency, setFrequency] = useState<'one_time' | 'weekly' | 'biweekly'>('one_time');
  // Weekly or Bi-Weekly joins the Routine: the auto-renewal agreement (client 2026-10-08)
  const [routineTermsAccepted, setRoutineTermsAccepted] = useState(false);
  // Already a member (signed in): this booking is an extra one-time pickup
  const { data: routineStatus } = useQuery({
    queryKey: ['routine-membership'],
    queryFn: async (): Promise<{ membership: { cadence: 'weekly' | 'biweekly' } | null; founder?: { number: number } | null }> => {
      const res = await fetch('/api/routine');
      if (!res.ok) return { membership: null };
      return res.json();
    },
    enabled: Boolean(user && (!user.role || user.role === 'customer')),
    staleTime: 60 * 1000,
  });
  const isRoutineMember = Boolean(routineStatus?.membership);
  // Founding members get first pick of each new day (client 2026-10-11); the server checks too
  const maxPickupDate = latestPickupDate(routineStatus?.founder ? FOUNDER_HEAD_START_DAYS : 0);
  // Member pricing (client 2026-10-08): a member's every booking is priced at their plan
  const planFrequency: 'one_time' | 'weekly' | 'biweekly' = routineStatus?.membership?.cadence ?? frequency;

  const handleSelectTier = (tier: 'standard' | 'express_24hr') => {
    setExpressTier(tier);
    // Express is a morning pickup only (PR-12)
    if (tier === 'express_24hr') setPickupWindow('morning');
    const minDate = getMinPickupDate(tier);
    if (pickupDate < minDate) {
      setPickupDate(minDate);
    }
  };

  // Step 4: Promo & Payment
  // No code is filled in: "First order: no promo" (client 2026-10-14); the discount is order two's
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<AppliedPromo | null>(null);
  // Why a pre-applied code was removed (e.g. a first-order code already used), shown on Review
  const [promoNotice, setPromoNotice] = useState<string | null>(null);
  // A friend's referral link (/r/CODE -> /book?ref=CODE, client 2026-10-10): their code is
  // applied in place of the launch code, and checked against this customer on Review
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref');
    const code = ref ? ref.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20) : '';
    if (!code) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the URL after hydration
    setPromoCodeInput(code);
    setAppliedPromo({ code, discount_type: 'referral', discount_value: 15 });
  }, []);

  // A field rep's code (client 2026-10-14): typed on Review, or from a rep's card (/book?rep=CODE)
  const [repCode, setRepCode] = useState('');
  // "Who gave you this card?" (client 2026-12-18): the sharer's number, sent only with the $15
  const [cardSharerPhone, setCardSharerPhone] = useState('');
  useEffect(() => {
    const rep = new URLSearchParams(window.location.search).get('rep');
    const code = rep ? rep.toUpperCase().replace(/[^0-9A-Z-]/g, '').slice(0, 20) : '';
    if (!code) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the URL after hydration
    setRepCode(code);
  }, []);

  // An associate's "Book with them" link (/book?rep=CODE#lead=TOKEN, docs/phase-2/data-model.md):
  // fills in the details the person gave at the door, all of them changeable. The token is taken
  // out of the address bar at once and kept for this visit only, so a reload still works. An old
  // or altered link fills in nothing, and the booking goes on as usual.
  const [leadToken, setLeadToken] = useState<string | null>(null);
  const [leadPrefill, setLeadPrefill] = useState<{ full_name: string; phone: string; email: string; street: string; unit: string; zip: string } | null>(null);
  const [leadApplied, setLeadApplied] = useState(false);
  /** The details came from the link: the form asks them to check them */
  const [leadFilled, setLeadFilled] = useState(false);
  useEffect(() => {
    let current = true;
    const fromLink = new URLSearchParams(window.location.hash.slice(1)).get('lead');
    let token = fromLink;
    try {
      if (fromLink) sessionStorage.setItem(LEAD_STORAGE_KEY, fromLink);
      else token = sessionStorage.getItem(LEAD_STORAGE_KEY);
    } catch {
      // no session storage: the link still works until a reload
    }
    if (!token) return;
    // A moment later, once Next's router is listening, so its own copy of the address changes too
    // (otherwise the Back button stops working on this page)
    const cleaning = setTimeout(() => {
      if (fromLink) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }, 0);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the URL after hydration
    setLeadToken(token);
    const ask = () => fetch('/api/field/handoff/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    ask()
      .catch(() => ask()) // a dropped connection gets one more try
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (current && data?.prefill) setLeadPrefill(data.prefill);
      })
      .catch(() => undefined);
    return () => {
      current = false;
      clearTimeout(cleaning);
    };
  }, []);
  // All of it or none, so two people's details never mix: nothing when something is already
  // filled in, and nothing for someone signed in (their booking belongs to their account)
  if (leadPrefill && !leadApplied && !authLoading) {
    setLeadApplied(true);
    if (!user && ![fullName, email, phone, street, zip].some((v) => v.trim())) {
      setLeadFilled(true);
      setFullName(leadPrefill.full_name);
      setEmail(leadPrefill.email);
      setPhone(leadPrefill.phone);
      setStreet(leadPrefill.street);
      setUnit(leadPrefill.unit);
      setCity(cityForZip(leadPrefill.zip) ?? 'Dallas');
      setZip(leadPrefill.zip);
    }
  }

  // Step 5: Card Simulator
  const [cardNumber, setCardNumber] = useState('•••• •••• •••• 4242');
  const [cardExpiry, setCardExpiry] = useState('12/28');
  const [cardCvc, setCardCvc] = useState('•••');

  // Step 6: Confirmation result
  const [confirmedOrder, setConfirmedOrder] = useState<{
    order_number: string;
    id: string;
    deliveryDate?: string | null;
    /** Zone 5: where this run stands with this booking included */
    routeThreshold?: { booked: number; threshold: number } | null;
    /** Joined the Routine with this booking (client 2026-10-08) */
    routine?: { cadence: 'weekly' | 'biweekly'; next_pickup_date: string; founder?: { number: number; territory: string } } | null;
  } | null>(null);
  // One key per checkout: resubmitting (double click, retry after a timeout) returns the
  // order already created instead of booking twice (PR-11)
  const checkoutKeyRef = useRef<string | null>(null);

  // TanStack Query Hooks
  const { data: slotData } = useAvailableSlots(pickupDate);
  const validatePromoMutation = useValidatePromoCode();
  const validatePromo = validatePromoMutation.mutateAsync;
  const submitBookingMutation = useSubmitBooking();

  // Load draft from sessionStorage on mount
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved = sessionStorage.getItem('f11_booking_draft');
        if (saved) {
          const d = JSON.parse(saved);
          if (d.fullName && !user?.full_name) setFullName(d.fullName);
          if (d.email && !user?.email) setEmail(d.email);
          if (d.phone && !user?.phone) setPhone(d.phone);
          if (d.smsConsent !== undefined) setSmsConsent(Boolean(d.smsConsent));
          if (d.smsPromotionsConsent !== undefined) setSmsPromotionsConsent(Boolean(d.smsPromotionsConsent));
          if (d.street) setStreet(d.street);
          if (d.unit) setUnit(d.unit);
          if (d.city) setCity(d.city);
          if (d.zip) setZip(d.zip);
          if (d.deliveryNotes) setDeliveryNotes(d.deliveryNotes);
          if (d.handoverInPerson) setHandoverInPerson(true);
          if (d.serviceType) setServiceType(d.serviceType);
          if (d.washFoldWeight) setWashFoldWeight(d.washFoldWeight);
          if (d.dryCleanQuantities) setDryCleanQuantities(d.dryCleanQuantities);
          if (Array.isArray(d.alterationLines)) setAlterationLines(d.alterationLines);
          if (d.expressTier) setExpressTier(d.expressTier);
          if (d.pickupDate) setPickupDate(d.pickupDate);
          if (d.pickupWindow) setPickupWindow(d.pickupWindow);
          if (d.frequency) setFrequency(d.frequency);
          if (d.step && d.step > 1 && d.step < 6) setStep(d.step);
        }
      } catch {
        // ignore storage errors
      }
      // "Start Your Routine" (/book?plan=weekly, client review 2026-10-20 #12) picks the plan;
      // the customer still sees the choice and the agreement on the Schedule step
      const plan = planFromQuery(new URLSearchParams(window.location.search).get('plan'));
      if (plan) setFrequency(plan);
    }, 0);
    return () => clearTimeout(timer);
  }, [user]);

  // Persist draft to sessionStorage on state updates
  useEffect(() => {
    if (step === 6) return;
    try {
      sessionStorage.setItem(
        'f11_booking_draft',
        JSON.stringify({
          fullName,
          email,
          phone,
          smsConsent,
          smsPromotionsConsent,
          street,
          unit,
          city,
          zip,
          deliveryNotes,
          handoverInPerson,
          serviceType,
          washFoldWeight,
          dryCleanQuantities,
          // Photos are too large for session storage; the rest of each line is kept
          alterationLines: alterationLines.map((line) => ({ ...line, photo: undefined })),
          expressTier,
          pickupDate,
          pickupWindow,
          frequency,
          step,
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [
    fullName,
    email,
    phone,
    smsConsent,
    smsPromotionsConsent,
    street,
    unit,
    city,
    zip,
    deliveryNotes,
    handoverInPerson,
    serviceType,
    washFoldWeight,
    dryCleanQuantities,
    alterationLines,
    expressTier,
    pickupDate,
    pickupWindow,
    frequency,
    step,
  ]);

  // Dry clean helper
  const updateDryCleanQty = (key: string, delta: number) => {
    setDryCleanQuantities((prev) => {
      const current = prev[key] || 0;
      const updated = Math.max(0, current + delta);
      if (updated === 0) {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return { ...prev, [key]: updated };
    });
  };

  // Financial calculations
  const calculatedWashFold =
    serviceType !== 'dry_clean'
      ? washFoldWeight < 15
        ? WASH_FOLD_MINIMUM_PRICE
        : washFoldWeight * WASH_FOLD_PRICE_PER_LB
      : 0;

  const calculatedDryClean =
    serviceType !== 'wash_fold'
      ? catalogSubtotal(dryCleanQuantities)
      : 0;

  const activeAlterations = serviceType !== 'wash_fold' ? alterationLines : [];
  const hasAlterations = activeAlterations.length > 0;
  const calculatedAlterations = activeAlterations.reduce((acc, l) => acc + catalogLineTotal(l.garment_type, l.quantity), 0);
  const subtotal = calculatedWashFold + calculatedDryClean + calculatedAlterations;
  // Every alteration needs a valid fit instruction; buttons alone can't be booked
  const alterationsReady = activeAlterations.every((l) => checkAlterationLine(draftToLine(l)).ok);
  const buttonsOnlyMessage = buttonsOnlyError({
    itemKeys: [
      ...(serviceType !== 'wash_fold' ? Object.keys(dryCleanQuantities).filter((k) => (dryCleanQuantities[k] || 0) > 0) : []),
      ...activeAlterations.map((l) => l.garment_type),
    ],
    hasLaundry: serviceType !== 'dry_clean' && washFoldWeight > 0,
  });

  // Excluded Garments & Capacity for 24-Hour Express
  const hasExcludedGarments =
    hasAlterations ||
    (serviceType !== 'wash_fold' &&
      Object.keys(dryCleanQuantities).some((key) => isExpressExcluded(key) && (dryCleanQuantities[key] || 0) > 0));

  // Express pickups run Monday to Thursday (client 2026-10-06)
  const isExpressDay = Boolean(pickupDate) && isExpressPickupDay(pickupDate);
  const isExpressCapacityFull = slotData?.express_available === false;
  const isExpressEligible =
    Boolean(detectedZone?.expressEligible) &&
    !hasExcludedGarments &&
    pickupWindow === 'morning' &&
    isExpressDay &&
    !isExpressCapacityFull;
  const isExpressActive = expressTier === 'express_24hr' && isExpressEligible;
  const effectiveExpressTier: 'standard' | 'express_24hr' = isExpressActive ? 'express_24hr' : 'standard';

  // Fixed-dollar codes are dollars off, as the server applies them (SEC-15, P05 AR-02)
  // Promo codes don't combine with member pricing: the code is set aside while it applies. A
  // friend's referral code is money, not a promo, so it stays (client 2026-10-10)
  const promoForPlan = planFrequency === 'one_time' || appliedPromo?.discount_type === 'referral' ? appliedPromo : null;

  // Zone 5: the Extended Reach fee line, half off for Routine members (client 8C)
  const extendedReach = detectedZone?.id === 'zone_5' ? addressCoverage.extendedReach : null;
  const isRoutine = isRoutineFrequency(planFrequency);
  const extendedReachFee = extendedReach ? (isRoutine ? extendedReach.routineFee : extendedReach.fullFee) : 0;
  // "Join the Routine": Bi-Weekly matches the Zone 5 route
  const joinRoutine = () => setFrequency('biweekly');

  // Order two (client 2026-10-14): $10 off a signed-in customer's one-time second order within
  // 21 days, automatic. Never with a promo code: whichever is bigger (the server decides the same)
  const { data: orderTwo } = useQuery({
    queryKey: ['order-two', pickupDate],
    queryFn: async (): Promise<{ discount: number }> => {
      const res = await fetch(`/api/order-two?pickup_date=${encodeURIComponent(pickupDate)}`);
      return res.ok ? res.json() : { discount: 0 };
    },
    enabled: Boolean(user && (!user.role || user.role === 'customer') && pickupDate),
    staleTime: 60 * 1000,
  });
  const pricingBase = { subtotal, isExpress: isExpressActive, frequency: planFrequency, extendedReachFee, alterationSubtotal: calculatedAlterations };
  const promoInputs = promoFinancialInputs(promoForPlan);
  const promoFinancials = calculateOrderFinancials({ ...pricingBase, discountPercent: promoInputs.discountPercent, discountAmount: promoInputs.discountAmount });
  // The $15 card (client 2026-12-18): a rep code (typed in either box, from the card's link,
  // or stamped at signup) takes $15 off a new customer's first order, members too. The server
  // checks this email and phone; a friend's code is the one $15; a bigger promo code wins.
  const typedRepCode = normalizeRepCode(repCode);
  const repCodeTyped = REP_CODE_PATTERN.test(typedRepCode);
  const { data: introCheck } = useQuery({
    queryKey: ['intro-offer', repCodeTyped ? typedRepCode : '', email.trim().toLowerCase(), phone.replace(/\D/g, '')],
    queryFn: async (): Promise<{ valid: boolean; discount_type?: string }> => {
      const res = await fetch('/api/promo/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(repCodeTyped ? { code: typedRepCode, email, phone } : { intro: true, email, phone }),
      });
      const data = await res.json().catch(() => ({}));
      return res.ok && data.discount_type === 'intro' ? data : { valid: false };
    },
    enabled: step >= 4 && Boolean(email) && (repCodeTyped || Boolean(user && (!user.role || user.role === 'customer'))),
    staleTime: 60 * 1000,
  });
  const introAmount = introCheck?.valid && promoForPlan?.discount_type !== 'referral' ? INTRO_DISCOUNT : 0;
  // "Who gave you this card?": for a new customer on a rep code, unless a friend's code is the
  // referral. The sharer earns even if a bigger promo code beat the $15: the card brought them.
  const showCardSharer = Boolean(introCheck?.valid) && promoForPlan?.discount_type !== 'referral';
  const introFinancials = introAmount > 0 ? calculateOrderFinancials({ ...pricingBase, discountPercent: 0, discountAmount: introAmount }) : null;
  const introApplied = Boolean(introFinancials && introFinancials.finalTotal <= promoFinancials.finalTotal);
  const orderTwoAmount = planFrequency === 'one_time' && promoForPlan?.discount_type !== 'referral' && !introApplied ? orderTwo?.discount ?? 0 : 0;
  const orderTwoFinancials = orderTwoAmount > 0 ? calculateOrderFinancials({ ...pricingBase, discountPercent: 0, discountAmount: orderTwoAmount }) : null;
  const orderTwoApplied = Boolean(orderTwoFinancials && orderTwoFinancials.finalTotal <= promoFinancials.finalTotal);
  const effectivePromo = orderTwoApplied || introApplied ? null : promoForPlan;
  const discountPercent = orderTwoApplied || introApplied ? 0 : promoInputs.discountPercent;
  const financials =
    orderTwoApplied && orderTwoFinancials ? orderTwoFinancials : introApplied && introFinancials ? introFinancials : promoFinancials;

  // Route-day zones pick from their dates; keep the pickup on one of them (adjusted during
  // render, like the sign-in prefill above)
  const routeDates = routeDateOptions(detectedZone, coverage, extendedReach ? extendedReach.runs.map((r) => r.date) : null, maxPickupDate);
  if (routeDates && routeDates.length > 0 && !routeDates.includes(pickupDate) && expressTier === 'standard') {
    setPickupDate(routeDates[0]);
  }
  // The soonest window we can really do comes already selected (client 2026-12-02), until the
  // customer changes it
  const scheduleTouched = useRef(false);
  const chooseDate = (val: string) => {
    scheduleTouched.current = true;
    setPickupDate(val);
  };
  const chooseWindow = (val: 'morning' | 'evening') => {
    scheduleTouched.current = true;
    setPickupWindow(val);
  };
  const candidateKey = (routeDates ?? soonestCandidates(detectedZone, maxPickupDate)).slice(0, 7).join(',');
  useEffect(() => {
    if (step !== 3 || expressTier !== 'standard' || scheduleTouched.current || !candidateKey) return;
    let stale = false;
    (async () => {
      for (const date of candidateKey.split(',')) {
        const res = await fetch(`/api/slots?date=${date}`).catch(() => null);
        if (!res?.ok) return;
        const { slots = [] } = (await res.json()) as { slots?: Array<{ window: 'morning' | 'evening'; is_available: boolean }> };
        if (stale || scheduleTouched.current) return;
        const open = slots.find((s) => s.is_available);
        if (open) {
          setPickupDate(date);
          setPickupWindow(open.window);
          return;
        }
      }
    })();
    return () => {
      stale = true;
    };
  }, [step, expressTier, candidateKey]);
  const isWindowOpen = slotData?.slots?.find((s: { window: string }) => s.window === pickupWindow)?.is_available !== false;

  const getDeliveryDate = (pickupDateStr: string, tier: 'standard' | 'express_24hr' = 'standard', alterations = false) =>
    getEstimatedDeliveryDate(pickupDateStr, tier, alterations, detectedZone, coverage);

  const expressSurcharge = financials.expressSurcharge;
  const discountAmount = financials.discountAmount;
  const total = financials.finalTotal;
  const zoneMinimumGap = orderMinimumGap(subtotal, detectedZone, planFrequency, calculatedAlterations);
  // Card hold shown at checkout; the server computes the real one from its own prices (Part A)
  const holdAmount = holdAmountFor(total, detectedZone ? memberZoneMinimum(detectedZone, planFrequency) : 0);
  const holdNow = Boolean(pickupDate) && shouldPlaceHoldNow(pickupDate);

  // Step Validations: Step 1 requires full address (including city) AND a valid recognized service zone
  const isStep1Valid = Boolean(fullName && email && phone && street && city && zip && detectedZone !== null && !addressCoverage.checking);
  const isStep2Valid =
    ((serviceType !== 'dry_clean' && washFoldWeight > 0) ||
      (serviceType !== 'wash_fold' && Object.values(dryCleanQuantities).some((q) => q > 0)) ||
      hasAlterations) &&
    alterationsReady &&
    !buttonsOnlyMessage;
  const isStep3Valid = Boolean(
    pickupDate && pickupWindow && isWindowOpen && (!routeDates || routeDates.includes(pickupDate)) && (frequency === 'one_time' || routineTermsAccepted)
  );

  // Handle Promo Validation
  const handleApplyPromo = async () => {
    if (!promoCodeInput.trim()) return;
    setPromoNotice(null);
    // A rep's code typed here is the rep code (client 2026-12-18): it moves to the rep code
    // box, which says whether we know it, and its $15 shows in the total
    const asRepCode = normalizeRepCode(promoCodeInput);
    if (REP_CODE_PATTERN.test(asRepCode)) {
      setRepCode(asRepCode);
      setPromoCodeInput('');
      return;
    }
    // (A member's code is checked by the server: only a friend's referral code applies)
    try {
      const result = await validatePromoMutation.mutateAsync({ code: promoCodeInput.trim(), email });
      setAppliedPromo({ code: result.code, discount_type: result.discount_type, discount_value: result.discount_value });
      addToast({ type: 'success', title: 'Promo Applied!', message: result.message });
    } catch (err: unknown) {
      setAppliedPromo(null);
      addToast({ type: 'error', title: 'Invalid Code', message: (err as Error).message });
    }
  };

  // On reaching Review, re-check the applied code against this customer, so a code they
  // have already used (e.g. a one-use code) is removed before the card step instead
  // of failing at Confirm (P05 AR-02)
  const recheckPromoRef = useRef<string | null>(null);
  useEffect(() => {
    if (step !== 4 || !appliedPromo || !email) return;
    const key = `${appliedPromo.code}|${email.trim().toLowerCase()}`;
    if (recheckPromoRef.current === key) return;
    recheckPromoRef.current = key;
    const recheckPromo = async () => {
      try {
        await validatePromo({ code: appliedPromo.code, email });
      } catch (err: unknown) {
        setAppliedPromo(null);
        setPromoCodeInput('');
        setPromoNotice((err as Error).message);
      }
    };
    recheckPromo();
  }, [step, appliedPromo, email, validatePromo]);

  // Handle Final Booking Submission
  const handleCompleteBooking = async (
    paymentToken?: string,
    cardBrand: string = 'visa',
    last4: string = cardNumber ? cardNumber.slice(-4) : '4242'
  ) => {
    try {
      if (!checkoutKeyRef.current && typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        checkoutKeyRef.current = crypto.randomUUID();
      }
      const payload = {
        idempotency_key: checkoutKeyRef.current ?? undefined,
        rep_code: repCode.trim() || null,
        lead_token: leadToken,
        card_sharer_phone: showCardSharer && cardSharerPhone.trim() ? cardSharerPhone.trim() : null,
        customer: { full_name: fullName, email, phone },
        address: { street, unit, city, state: 'TX', zip, delivery_notes: deliveryNotes },
        handover_in_person: handoverInPerson,
        services: {
          type: serviceType,
          dry_clean_items: Object.entries(dryCleanQuantities).map(([garment_type, quantity]) => ({
            garment_type,
            quantity,
          })),
          estimated_weight_lbs: serviceType !== 'dry_clean' ? washFoldWeight : 0,
          alteration_items: activeAlterations.map(draftToLine),
        },
        schedule: {
          pickup_date: pickupDate,
          pickup_window: pickupWindow,
          express_tier: effectiveExpressTier,
          // A member's extra pickup is one-time; joining needs the agreement
          frequency: isRoutineMember ? 'one_time' : frequency,
        },
        pricing: {
          subtotal,
          discount_amount: discountAmount,
          total,
          promo_code: effectivePromo?.code || null,
        },
        payment_method: {
          card_brand: cardBrand,
          last_4: last4,
          payment_token: paymentToken || null,
        },
        consents: {
          sms_order_updates: smsConsent,
          sms_promotions: smsPromotionsConsent,
          payment_terms: paymentTermsAccepted,
          routine_terms: frequency !== 'one_time' && routineTermsAccepted,
        },
      };

      const result = await submitBookingMutation.mutateAsync(payload);
      setConfirmedOrder({
        order_number: result.order_number,
        id: result.order.id,
        deliveryDate: result.order.delivery_date ?? null,
        routeThreshold: result.route_threshold ?? null,
        routine: result.routine ?? null,
      });
      checkoutKeyRef.current = null; // the next booking is a new checkout
      try {
        sessionStorage.removeItem('f11_booking_draft');
        sessionStorage.removeItem(LEAD_STORAGE_KEY);
      } catch {
        // ignore
      }
      setStep(6);
      addToast({
        type: 'success',
        title: 'Booking Confirmed!',
        message: 'Order created with our Match-Ready Guarantee.',
      });
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: 'Booking Error',
        message: (err as Error).message || 'Failed to complete order. Please try again.',
      });
    }
  };

  return {
    user,
    leadFilled,
    addToast,
    step,
    setStep,
    fullName,
    setFullName,
    email,
    setEmail,
    phone,
    setPhone,
    smsConsent,
    setSmsConsent,
    smsPromotionsConsent,
    setSmsPromotionsConsent,
    street,
    setStreet,
    unit,
    setUnit,
    city,
    setCity,
    zip,
    setZip,
    deliveryNotes,
    setDeliveryNotes,
    handoverInPerson,
    setHandoverInPerson,
    savedAddresses,
    applySavedAddress,
    detectedZone,
    coverage,
    addressCoverage,
    isWaitlist,
    extendedReach,
    extendedReachFee,
    isRoutine,
    joinRoutine,
    routeDates,
    getDeliveryDate,
    serviceType,
    setServiceType,
    washFoldWeight,
    setWashFoldWeight,
    dryCleanQuantities,
    updateDryCleanQty,
    alterationLines: activeAlterations,
    addAlteration,
    updateAlteration,
    removeAlteration,
    hasAlterations,
    buttonsOnlyMessage,
    expressTier: effectiveExpressTier,
    handleSelectTier,
    pickupDate,
    setPickupDate: chooseDate,
    pickupWindow,
    setPickupWindow: chooseWindow,
    frequency,
    setFrequency,
    promoCodeInput,
    setPromoCodeInput,
    appliedPromo: effectivePromo,
    handleApplyPromo,
    // Set aside while member pricing applies (client 2026-10-08)
    promoNotice:
      planFrequency !== 'one_time' && appliedPromo && !promoForPlan
        ? MEMBER_PROMO_NOT_COMBINED
        : orderTwoApplied && promoForPlan
          ? `Order two's $${orderTwoAmount} off is bigger than this code, so it applies instead.`
          : introApplied && promoForPlan
            ? `The $${INTRO_DISCOUNT} off your first order is bigger than this code, so it applies instead.`
            : repCodeTyped && introCheck && !introCheck.valid && introCheck.discount_type === 'intro' && !appliedPromo
              ? INTRO_RETURNING_LINE
              : promoNotice,
    orderTwoDiscount: orderTwoApplied ? orderTwoAmount : 0,
    introDiscount: introApplied ? introAmount : 0,
    cardNumber,
    setCardNumber,
    cardExpiry,
    setCardExpiry,
    cardCvc,
    setCardCvc,
    confirmedOrder,
    slotData,
    submitBookingMutation,
    calculatedWashFold,
    calculatedDryClean,
    subtotal,
    hasExcludedGarments,
    isExpressCapacityFull,
    isExpressEligible,
    isExpressActive,
    discountPercent,
    financials,
    expressSurcharge,
    discountAmount,
    total,
    zoneMinimumGap,
    holdAmount,
    holdNow,
    paymentTermsAccepted,
    setPaymentTermsAccepted,
    isStep1Valid,
    isStep2Valid,
    isStep3Valid,
    routineTermsAccepted,
    setRoutineTermsAccepted,
    isRoutineMember,
    maxPickupDate,
    repCode,
    setRepCode,
    // The box shows once a rep code's $15 is open to this customer, unless a friend's code is
    // the referral (client 2026-12-18)
    showCardSharer,
    cardSharerPhone,
    setCardSharerPhone,
    handleCompleteBooking,
  };
}
