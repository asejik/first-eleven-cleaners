import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Client 2026-12-02: booked, collected and delivered are texted; the receipt goes by email unless
// there is none; problem messages are always texted; the delivered text carries the review link.
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    throw new Error('no database in this test');
  },
}));
vi.mock('@/lib/resend', async (original) => ({ ...(await original<typeof import('@/lib/resend')>()), sendEmail: async () => ({ success: true }) }));

import { messagingService } from '@/lib/messaging';
import { formatStageMessage, type MessagePayload } from '@/lib/messaging/templates';

const base: MessagePayload = { orderId: 'o1', orderNumber: 'F11-1', customerName: 'Ada', customerPhone: '+12145550100', customerEmail: 'ada@example.com', smsConsent: true, stage: 'booked', trackingUrl: 'https://x.test/track/o1' };
const twilio = vi.fn(async () => new Response(JSON.stringify({ sid: 'SM1' })));

beforeEach(() => {
  twilio.mockClear();
  vi.stubGlobal('fetch', twilio);
  vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123');
  vi.stubEnv('TWILIO_AUTH_TOKEN', 'secret');
  vi.stubEnv('TWILIO_PHONE_NUMBER', '+12145550000');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const texted = async (patch: Partial<MessagePayload>) => {
  twilio.mockClear();
  await messagingService.dispatchStageNotification({ ...base, ...patch });
  return twilio.mock.calls.length > 0;
};

describe('which messages are texted', () => {
  it('texts the three normal ones and every problem message', async () => {
    for (const stage of ['booked', 'picked_up', 'delivered'] as const) expect(await texted({ stage })).toBe(true);
    expect(await texted({ stage: 'weighed_itemized', customMessage: 'Card declined' })).toBe(true);
  });

  it('does not text the cleaning, on-the-way or receipt messages', async () => {
    for (const stage of ['in_cleaning', 'out_for_delivery', 'weighed_itemized'] as const) expect(await texted({ stage })).toBe(false);
  });

  it('texts the receipt when there is no email', async () => {
    expect(await texted({ stage: 'weighed_itemized', customerEmail: undefined })).toBe(true);
  });

  it('puts the review link in the delivered text', () => {
    expect(formatStageMessage({ ...base, stage: 'delivered' }).smsBody).toContain('https://x.test/review');
  });
});
