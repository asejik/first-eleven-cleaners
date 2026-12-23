import { FieldQueue, resultFromStatus, type QueueItem, type QueueState, type QueueStorage, type SendResult } from '@/lib/field-queue';

/**
 * The browser side of the weak-signal queue (docs/phase-2/weak-signal.md): IndexedDB storage
 * under the signed-in associate's id, sending with an 8-second timeout, retry on the `online`
 * event and when the app comes back to the front, and the sign-out rules (try once more, warn,
 * then wipe). Only unsent items are kept on the phone, never anyone's records.
 */
const DB_NAME = 'fe-field';
const STORE = 'queues';
const TIMEOUT_MS = 8_000;

const ENDPOINTS: Record<QueueItem['kind'], string> = {
  visit: '/api/field/visits',
  prospect: '/api/field/prospects',
  follow_up: '/api/field/follow-ups',
  prospect_action: '/api/field/prospect-actions',
  hand_out: '/api/field/materials',
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export function indexedDbStorage(userId: string): QueueStorage {
  const key = `queue:${userId}`;
  return {
    load: async () => ((await withStore<QueueState | undefined>('readonly', (s) => s.get(key))) ?? { items: [], failed: [] }),
    save: async (state) => {
      await withStore('readwrite', (s) => s.put(state, key));
    },
  };
}

/**
 * Sends one item as its owner: the server refuses it (401, so it waits) when the phone is now
 * signed in as someone else, so one associate's visits are never saved as another's.
 */
export async function sendQueueItem(item: QueueItem, ownerId: string): Promise<SendResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(ENDPOINTS[item.kind], {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...item.payload, client_id: item.client_id, owner_id: ownerId }),
      signal: controller.signal,
      cache: 'no-store',
    });
    const json = await res.json().catch(() => ({}));
    return resultFromStatus(res.status, json.error, typeof json.notice === 'string' ? json.notice : undefined);
  } catch {
    return { status: 'retry' };
  } finally {
    clearTimeout(timer);
  }
}

let active: { userId: string; queue: FieldQueue; detach: () => void } | null = null;

/** The queue for this associate, created once per page load and retried on signal and on reopen. */
export function fieldQueueFor(userId: string): FieldQueue {
  if (active?.userId === userId) return active.queue;
  active?.queue.stop();
  active?.detach();
  const queue = new FieldQueue(indexedDbStorage(userId), (item) => sendQueueItem(item, userId));
  const retry = () => void queue.flush();
  const onVisible = () => {
    if (document.visibilityState === 'visible') retry();
  };
  window.addEventListener('online', retry);
  document.addEventListener('visibilitychange', onVisible);
  active = {
    userId,
    queue,
    detach: () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
  void queue.flush();
  return queue;
}

/** Stops the running queue (no listeners, no timer) when nobody with field tools is signed in. Its items stay stored. */
export function stopFieldQueue(): void {
  active?.queue.stop();
  active?.detach();
  active = null;
}

/** Items still waiting on this phone, for every login that used it. */
async function waitingCount(): Promise<number> {
  if (typeof indexedDB === 'undefined') return 0;
  try {
    const all = await withStore<QueueState[]>('readonly', (s) => s.getAll());
    return all.reduce((n, s) => n + (s?.items?.length ?? 0), 0);
  } catch {
    return 0;
  }
}

/**
 * Before signing out: send once more, then, if anything is still waiting, ask first (AT-11).
 * Returns false when the associate chose to stay signed in.
 */
export async function readyToSignOut(): Promise<boolean> {
  if (active) await active.queue.flush().catch(() => undefined);
  const waiting = await waitingCount();
  if (waiting === 0) return true;
  return window.confirm(`${waiting} ${waiting === 1 ? 'item hasn’t' : 'items haven’t'} been sent yet (visits, prospects, follow-ups or hand-outs). Sign out anyway?`);
}

/** On sign-out: nothing from the associate is left on the phone (AT-11). */
export async function wipeFieldQueues(): Promise<void> {
  active?.queue.stop();
  active?.detach();
  active = null;
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}
