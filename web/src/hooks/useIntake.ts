'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { createClient } from '@/lib/supabase/client';
import type { Order } from '@/types';

export interface IntakeQueueResponse {
  queue: Order[];
  intakeHistory?: Order[];
  todayIntakeCount?: number;
  /** At the plant or back for the Match-Ready Check (client 2026-10-14) */
  matchReady?: Order[];
  /** Weighed, waiting to be handed to the plant */
  handover?: Order[];
}

export function useIntakeQueue() {
  return useQuery<IntakeQueueResponse>({
    queryKey: ['intake_queue'],
    queryFn: async () => {
      const headers: Record<string, string> = {};
      try {
        const supabase = createClient();
        const { data } = await supabase.auth.getSession();
        if (data?.session?.access_token) {
          headers['Authorization'] = `Bearer ${data.session.access_token}`;
        }
      } catch (e) {
        console.warn('Could not retrieve session token for intake queue:', e);
      }

      const res = await fetch('/api/intake', { headers });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        console.error('Failed to load central intake queue:', errJson);
        throw new Error(errJson.error || 'Failed to load central intake queue');
      }
      return res.json();
    },
    staleTime: 10 * 1000,
    refetchInterval: 25 * 1000, // 25s quiet intake queue poll (egress-protected)
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });

}

export interface IntakePayload {
  order_id: string;
  weight_lbs: number;
  dry_clean_items: Array<{ garment_type: string; quantity: number; notes?: string; quoted_unit_price?: number }>;
  alteration_lines?: Array<{ item_id: string; confirmed_unit_price?: number }>;
  photos: Array<{ photo_url: string; condition_notes?: string }>;
  advance_to_cleaning?: boolean;
  intake_notes?: string;
}

/** The server's own working of the charge (fee, tax, discounts, credit); nothing is saved. */
export interface IntakePreview {
  subtotal: number;
  express_surcharge: number;
  discount: number;
  delivery_fee: number;
  environmental_fee: number;
  sales_tax: number;
  total: number;
  credit: number;
  to_charge: number;
  estimate: number;
  /** Well above the estimate: a note or photo is needed and the customer is told first */
  over_estimate: boolean;
  /** Above the card hold: saved, not charged, until the customer approves */
  needs_approval: boolean;
  hold_limit: number | null;
}

async function postIntake(body: IntakePayload & { preview?: boolean }) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const supabase = createClient();
    const { data } = await supabase.auth.getSession();
    if (data?.session?.access_token) {
      headers['Authorization'] = `Bearer ${data.session.access_token}`;
    }
  } catch (e) {
    console.warn('Could not retrieve session token for intake submit:', e);
  }

  const res = await fetch('/api/intake', { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to finalize intake');
  return data;
}

export function useIntakePreview(payload: IntakePayload, enabled: boolean) {
  return useQuery<IntakePreview>({
    queryKey: ['intake_preview', payload.order_id, payload.weight_lbs, payload.dry_clean_items, payload.alteration_lines],
    queryFn: () => postIntake({ ...payload, photos: [], preview: true }),
    enabled,
    retry: false,
    staleTime: 10 * 1000,
    refetchOnWindowFocus: false,
  });
}

export function useSubmitIntake() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: IntakePayload) => postIntake(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['intake_queue'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['mission_control'] });
    },
  });
}
