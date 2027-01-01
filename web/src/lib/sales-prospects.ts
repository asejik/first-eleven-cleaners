import { z } from 'zod';

/**
 * New prospect (docs/phase-2/screens.md, consent-and-privacy.md, AT-3, AT-4). Browser-safe: the
 * field app's form and the server share these rules and words.
 *
 * The consent sentence was approved by First Eleven Cleaners on 2026-12-26. Changing the words
 * means a new version: add it here, never edit or remove an old one, so every consent record
 * keeps saying which sentence the person was shown.
 */
export const CONSENT_WORDINGS = {
  /** The draft, before the client's edits */
  '2027-01':
    'By ticking a box, you agree that First Eleven Cleaners may contact you by that method about our service and offers. Consent is not required to buy. You can opt out at any time by telling us, replying STOP to a text, or using the unsubscribe link in any email.',
  '2027-01.2':
    'By ticking a box, you agree that First Eleven Cleaners may contact you by that method, at the number or email you gave us, about our service and offers. Consent is not a condition of purchase. You can opt out at any time by telling us, replying STOP to a text, or using the unsubscribe link in any email.',
} as const;
export type ConsentVersion = keyof typeof CONSENT_WORDINGS;
const CONSENT_VERSIONS = Object.keys(CONSENT_WORDINGS) as [ConsentVersion, ...ConsentVersion[]];

export const CONSENT_VERSION: ConsentVersion = '2027-01.2';
export const CONSENT_SENTENCE = CONSENT_WORDINGS[CONSENT_VERSION];

/** One tick box per channel, unticked by default. Texts are shown but off until the text registration covers marketing. */
export const CONSENT_CHANNELS = [
  { key: 'phone', label: 'Call me about First Eleven Cleaners', available: true },
  { key: 'email', label: 'Email me offers and reminders', available: true },
  { key: 'sms', label: 'Text me offers', available: false },
] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number]['key'];

export const PROSPECT_INTERESTS = [
  { key: 'dry_cleaning', label: 'Dry cleaning' },
  { key: 'wash_fold', label: 'Wash & Fold' },
  { key: 'household', label: 'Household items (bedding, drapes)' },
  { key: 'alterations', label: 'Alterations' },
  { key: 'routine', label: 'A regular pickup (Routine)' },
  { key: 'not_sure', label: 'Not sure yet' },
] as const;
const INTEREST_KEYS = PROSPECT_INTERESTS.map((i) => i.key) as [string, ...string[]];

export const FOLLOW_UP_CHANNELS = [
  { key: 'phone', label: 'Call' },
  { key: 'email', label: 'Email' },
  { key: 'visit', label: 'Visit again' },
] as const;
export type FollowUpChannel = (typeof FOLLOW_UP_CHANNELS)[number]['key'];

/** A follow-up is at most this many days ahead. */
export const FOLLOW_UP_MAX_DAYS = 60;

export const PROSPECT_STAGES = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'follow_up', label: 'Follow-up' },
  { key: 'booked', label: 'Booked' },
  { key: 'customer', label: 'Customer' },
  { key: 'not_interested', label: 'Not interested' },
  { key: 'do_not_contact', label: 'Do not contact' },
] as const;
export const stageLabel = (key: string) => PROSPECT_STAGES.find((s) => s.key === key)?.label ?? key;
/**
 * A prospect can be interested in several things (client 2027-01-01). They are kept in the one
 * `prospects.interest` column as keys joined by commas, in the order of the list above.
 */
export const splitInterests = (value: string | null | undefined): string[] => {
  const picked = new Set((value ?? '').split(',').map((k) => k.trim()));
  return INTEREST_KEYS.filter((k) => picked.has(k));
};
export const joinInterests = (keys: string | readonly string[] | null | undefined): string | null =>
  splitInterests(Array.isArray(keys) ? keys.join(',') : (keys as string | null | undefined)).join(',') || null;
export const interestLabel = (value: string | null | undefined) =>
  splitInterests(value).map((k) => PROSPECT_INTERESTS.find((i) => i.key === k)?.label).join(', ');

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));

export const ProspectSchema = z
  .object({
    client_id: z.string().uuid(),
    full_name: z.string().trim().min(2).max(120),
    phone: optionalText(30),
    email: z
      .string()
      .trim()
      .max(255)
      .nullable()
      .optional()
      .transform((v) => (v ? v.toLowerCase() : null))
      .refine((v) => v === null || z.string().email().safeParse(v).success, 'email'),
    street: optionalText(200),
    unit: optionalText(40),
    zip: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || /^\d{5}$/.test(v), 'zip'),
    // One key (forms saved on a phone before 2027-01) or a list of them; kept as one comma-joined value
    interest: z
      .union([z.enum(INTEREST_KEYS), z.array(z.enum(INTEREST_KEYS)).max(INTEREST_KEYS.length)])
      .nullable()
      .optional()
      .transform((v) => joinInterests(v)),
    consent: z.object({ phone: z.boolean(), email: z.boolean() }),
    /** The wording on the phone's screen. Only the first form (the draft wording) didn't send it. */
    consent_version: z.enum(CONSENT_VERSIONS).default('2027-01'),
    follow_up: z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        channel: z.enum(['phone', 'email', 'visit']),
      })
      .nullable()
      .optional(),
    /** The visit this prospect came from, queued just before it */
    visit_client_id: z.string().uuid().nullable().optional(),
    source: z.enum(['door', 'event', 'referral']).default('door'),
    /** The phone's time when saved (a follow-up date is checked against that day) */
    recorded_at: z.string().datetime({ offset: true }).optional(),
    /** Who queued it on the phone: it must be the signed-in associate */
    owner_id: z.string().max(64).optional(),
  })
  .refine((p) => p.phone || p.email, { message: 'phone or email', path: ['phone'] });
export type ProspectInput = z.infer<typeof ProspectSchema>;

/**
 * The channels a follow-up can use, from the ticks: a call or an email only with that consent
 * and a number or address to use; a return visit only with an address.
 */
export function followUpChannels(p: { phone?: string | null; email?: string | null; street?: string | null; consent: { phone: boolean; email: boolean } }): FollowUpChannel[] {
  const out: FollowUpChannel[] = [];
  if (p.consent.phone && p.phone) out.push('phone');
  if (p.consent.email && p.email) out.push('email');
  if (p.street) out.push('visit');
  return out;
}

/** The phone shows follow-ups due up to this many days ahead. */
export const FOLLOW_UP_WINDOW_DAYS = 14;
/** "No answer, try again" suggests this many days later. */
export const RETRY_AFTER_DAYS = 2;

/** What happened on a follow-up (docs/phase-2/screens.md "Follow-ups"). */
export const FOLLOW_UP_OUTCOMES = [
  { key: 'reached', label: 'Reached, still interested' },
  { key: 'booked', label: 'Booked' },
  { key: 'no_answer', label: 'No answer, try again' },
  { key: 'not_interested', label: 'Not interested' },
  { key: 'do_not_contact', label: 'Do not contact' },
] as const;
export type FollowUpOutcome = (typeof FOLLOW_UP_OUTCOMES)[number]['key'];
const CLOSED_LABELS: Record<string, string> = { cancelled: 'Cancelled', not_contactable: 'Closed: not to be contacted' };
export const outcomeLabel = (key: string | null | undefined) => FOLLOW_UP_OUTCOMES.find((o) => o.key === key)?.label ?? (key ? (CLOSED_LABELS[key] ?? key) : '');

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const queued = {
  client_id: z.string().uuid(),
  recorded_at: z.string().datetime({ offset: true }).optional(),
  owner_id: z.string().max(64).optional(),
};

/** A follow-up's outcome, sent by the weak-signal queue. "No answer" needs the day to try again. */
export const FollowUpOutcomeSchema = z
  .object({
    ...queued,
    follow_up_id: z.string().uuid(),
    outcome: z.enum(FOLLOW_UP_OUTCOMES.map((o) => o.key) as [FollowUpOutcome, ...FollowUpOutcome[]]),
    note: optionalText(500),
    next_date: isoDay.nullable().optional(),
  })
  .refine((o) => o.outcome !== 'no_answer' || Boolean(o.next_date), { message: 'next_date', path: ['next_date'] });
export type FollowUpOutcomeInput = z.infer<typeof FollowUpOutcomeSchema>;

/** On one of the associate's own prospects: "Do not contact", or a new follow-up. */
export const ProspectActionSchema = z.discriminatedUnion('action', [
  z.object({ ...queued, action: z.literal('do_not_contact'), prospect_id: z.string().uuid() }),
  z.object({ ...queued, action: z.literal('add_follow_up'), prospect_id: z.string().uuid(), date: isoDay, channel: z.enum(['phone', 'email', 'visit']) }),
]);
export type ProspectActionInput = z.infer<typeof ProspectActionSchema>;
