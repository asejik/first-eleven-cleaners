'use client';

import { useEffect, useMemo, useState } from 'react';
import type { FieldQueue, QueueState } from '@/lib/field-queue';
import { fieldQueueFor, stopFieldQueue } from '@/lib/field-queue-browser';

/** The signed-in associate's weak-signal queue and what's waiting in it (docs/phase-2/weak-signal.md). */
export function useFieldQueue(userId: string | null | undefined): { queue: FieldQueue | null; state: QueueState } {
  const queue = useMemo(() => (userId && typeof window !== 'undefined' && typeof indexedDB !== 'undefined' ? fieldQueueFor(userId) : null), [userId]);
  const [state, setState] = useState<QueueState>({ items: [], failed: [] });
  useEffect(() => {
    // Signed out, or someone else signed in: the previous associate's queue stops sending
    if (!queue) {
      stopFieldQueue();
      return;
    }
    return queue.subscribe(setState);
  }, [queue]);
  return { queue, state };
}
