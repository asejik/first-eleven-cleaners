import { describe, it, expect } from 'vitest';
import { FieldQueue, MAX_SERVER_ERRORS, resultFromStatus, retryDelay, type QueueItem, type QueueState, type SendResult } from '@/lib/field-queue';

// ---------------------------------------------------------------------------
// The weak-signal queue (docs/phase-2/weak-signal.md, AT-9 to AT-11): kept on the phone, sent
// in the order tapped, retried on a timer, each item saved once, refused items set aside.
// ---------------------------------------------------------------------------
function memoryStorage(initial: QueueState = { items: [], failed: [] }) {
  const store = { state: JSON.parse(JSON.stringify(initial)) as QueueState, saves: 0 };
  return {
    store,
    storage: {
      load: async () => JSON.parse(JSON.stringify(store.state)) as QueueState,
      save: async (s: QueueState) => {
        store.saves += 1;
        store.state = JSON.parse(JSON.stringify(s));
      },
    },
  };
}

function fakeTimers() {
  const pending: { fn: () => void; ms: number }[] = [];
  return {
    pending,
    opts: {
      setTimer: (fn: () => void, ms: number) => {
        const t = { fn, ms };
        pending.push(t);
        return t;
      },
      clearTimer: (h: unknown) => {
        const i = pending.indexOf(h as { fn: () => void; ms: number });
        if (i >= 0) pending.splice(i, 1);
      },
    },
    fire: async () => {
      const t = pending.shift();
      t?.fn();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

const item = (n: number): QueueItem => ({
  client_id: `00000000-0000-4000-8000-00000000000${n}`,
  kind: 'visit',
  label: `${n} Elm St: Not home`,
  payload: { street: `${n} Elm St`, zip: '75093', outcome: 'not_home' },
  queued_at: '2027-01-05T15:00:00.000Z',
});

describe('The weak-signal queue', () => {
  it('maps server answers: saved, refused for good, or try again', () => {
    expect(resultFromStatus(200)).toEqual({ status: 'saved' });
    for (const s of [400, 403, 409, 422]) expect(resultFromStatus(s, 'Nope').status).toBe('refused');
    // Signed in as someone else, switch briefly closed, too many requests: the item waits
    for (const s of [401, 404, 408, 429]) expect(resultFromStatus(s)).toEqual({ status: 'retry' });
    for (const s of [500, 502, 503]) expect(resultFromStatus(s)).toEqual({ status: 'retry', serverError: true });
  });

  it('retries after 30 s, 1 min, 2 min, then every 5 min', () => {
    expect([0, 1, 2, 3, 4, 9].map(retryDelay)).toEqual([30_000, 60_000, 120_000, 300_000, 300_000, 300_000]);
  });

  it('keeps an item on the phone before sending, and drops it once saved', async () => {
    const { store, storage } = memoryStorage();
    const sentWhileStored: number[] = [];
    const q = new FieldQueue(storage, async () => {
      sentWhileStored.push(store.state.items.length);
      return { status: 'saved' };
    });
    await q.add(item(1));
    expect(sentWhileStored).toEqual([1]);
    expect(store.state.items).toHaveLength(0);
  });

  it('with no signal, 7 items wait, then all go in the order tapped, each once (AT-9)', async () => {
    const { store, storage } = memoryStorage();
    const timers = fakeTimers();
    let online = false;
    const received: string[] = [];
    const q = new FieldQueue(
      storage,
      async (i) => {
        if (!online) return { status: 'retry' };
        received.push(i.client_id);
        return { status: 'saved' };
      },
      timers.opts
    );
    for (let n = 1; n <= 7; n++) await q.add(item(n));
    expect(q.snapshot.items).toHaveLength(7);
    expect(store.state.items).toHaveLength(7);
    // One retry timer at a time, never one per item
    expect(timers.pending).toHaveLength(1);
    online = true;
    await q.flush();
    expect(received).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => item(n).client_id));
    expect(q.snapshot.items).toHaveLength(0);
    expect(timers.pending).toHaveLength(0);
  });

  it('a timer retry sends what was waiting', async () => {
    const { storage } = memoryStorage();
    const timers = fakeTimers();
    let online = false;
    const q = new FieldQueue(storage, async () => (online ? { status: 'saved' } : { status: 'retry' }), timers.opts);
    await q.add(item(1));
    expect(timers.pending[0].ms).toBe(30_000);
    await timers.fire();
    expect(timers.pending[0].ms).toBe(60_000);
    online = true;
    await timers.fire();
    expect(q.snapshot.items).toHaveLength(0);
  });

  it('an item that can’t be sent yet holds back the ones after it', async () => {
    const { storage } = memoryStorage();
    const timers = fakeTimers();
    const sent: string[] = [];
    let first = true;
    const q = new FieldQueue(
      storage,
      async (i) => {
        sent.push(i.client_id);
        if (i.client_id === item(1).client_id && first) {
          first = false;
          return { status: 'retry' };
        }
        return { status: 'saved' };
      },
      timers.opts
    );
    await q.add(item(1));
    expect(q.snapshot.items.map((i) => i.client_id)).toEqual([item(1).client_id]);
    // Tapping the next door sends again, the earlier item first
    await q.add(item(2));
    expect(sent).toEqual([item(1).client_id, item(1).client_id, item(2).client_id]);
    expect(q.snapshot.items).toHaveLength(0);
  });

  it('a refused item goes to “Couldn’t save” and is never retried; the rest carry on', async () => {
    const { store, storage } = memoryStorage();
    const calls: string[] = [];
    const q = new FieldQueue(storage, async (i): Promise<SendResult> => {
      calls.push(i.client_id);
      return i.client_id === item(1).client_id ? { status: 'refused', reason: 'Check the address, ZIP and outcome.' } : { status: 'saved' };
    });
    await q.add(item(1));
    await q.add(item(2));
    await q.flush();
    expect(calls).toEqual([item(1).client_id, item(2).client_id]);
    expect(store.state.failed).toEqual([{ ...item(1), reason: 'Check the address, ZIP and outcome.' }]);
    await q.dismiss(item(1).client_id);
    expect(store.state.failed).toEqual([]);
  });

  it('after the app is closed, reopening it sends what was left (AT-10)', async () => {
    const { store, storage } = memoryStorage({ items: [item(1), item(2)], failed: [] });
    const received: string[] = [];
    const q = new FieldQueue(storage, async (i) => {
      received.push(i.client_id);
      return { status: 'saved' };
    });
    await q.flush();
    expect(received).toHaveLength(2);
    expect(store.state.items).toHaveLength(0);
  });

  it('the same item added twice is queued once, and a send that throws is retried', async () => {
    const { storage } = memoryStorage();
    const timers = fakeTimers();
    const q = new FieldQueue(
      storage,
      async () => {
        throw new Error('network');
      },
      timers.opts
    );
    await q.add(item(1));
    await q.add(item(1));
    expect(q.snapshot.items).toHaveLength(1);
    expect(timers.pending).toHaveLength(1);
  });

  it('two sends at once never send an item twice', async () => {
    const { storage } = memoryStorage({ items: [item(1)], failed: [] });
    let calls = 0;
    const q = new FieldQueue(storage, async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 5));
      return { status: 'saved' };
    });
    await Promise.all([q.flush(), q.flush(), q.flush()]);
    expect(calls).toBe(1);
  });

  it('stopped (sign-out), it sends nothing more and cancels its timer', async () => {
    const { storage } = memoryStorage();
    const timers = fakeTimers();
    let calls = 0;
    const q = new FieldQueue(
      storage,
      async () => {
        calls += 1;
        return { status: 'retry' };
      },
      timers.opts
    );
    await q.add(item(1));
    q.stop();
    expect(timers.pending).toHaveLength(0);
    await q.flush();
    expect(calls).toBe(1);
  });

  it('an item the server keeps failing on is set aside, so the rest still go', async () => {
    const { store, storage } = memoryStorage();
    const timers = fakeTimers();
    const q = new FieldQueue(
      storage,
      async (i): Promise<SendResult> => (i.client_id === item(1).client_id ? { status: 'retry', serverError: true } : { status: 'saved' }),
      timers.opts
    );
    await q.add(item(1));
    await q.add(item(2));
    for (let n = 0; n < MAX_SERVER_ERRORS; n++) await timers.fire();
    expect(store.state.items).toHaveLength(0);
    expect(store.state.failed.map((f) => f.client_id)).toEqual([item(1).client_id]);
  });

  it('signed out while a send is on its way: nothing is written back to the phone', async () => {
    const { store, storage } = memoryStorage({ items: [item(1), item(2)], failed: [] });
    let release: (r: SendResult) => void = () => undefined;
    const q = new FieldQueue(storage, () => new Promise<SendResult>((r) => (release = r)));
    const running = q.flush();
    await new Promise((r) => setTimeout(r, 0));
    const savesBefore = store.saves;
    q.stop();
    release({ status: 'saved' });
    await running;
    expect(store.saves).toBe(savesBefore);
    await q.add(item(3));
    expect(store.saves).toBe(savesBefore);
  });

  it('storage that can’t be read is never overwritten; the item is still sent from memory', async () => {
    const saved: QueueState[] = [];
    let readable = false;
    const storage = {
      load: async (): Promise<QueueState> => {
        if (!readable) throw new Error('IndexedDB unavailable');
        return { items: [item(9)], failed: [] };
      },
      save: async (st: QueueState) => {
        saved.push(st);
      },
    };
    const sent: string[] = [];
    const q = new FieldQueue(storage, async (i) => {
      sent.push(i.client_id);
      return { status: 'retry' };
    });
    await q.add(item(1));
    expect(saved).toHaveLength(0);
    expect(sent).toEqual([item(1).client_id]);
    // Readable again: what was stored is kept, ahead of what was added meanwhile
    readable = true;
    await q.add(item(2));
    expect(saved.at(-1)?.items.map((i) => i.client_id)).toEqual([item(9).client_id, item(1).client_id, item(2).client_id]);
  });

  it('a save that fails keeps the item in memory and still sends it', async () => {
    const storage = {
      load: async (): Promise<QueueState> => ({ items: [], failed: [] }),
      save: async () => {
        throw new Error('quota');
      },
    };
    const sent: string[] = [];
    const q = new FieldQueue(storage, async (i) => {
      sent.push(i.client_id);
      return { status: 'saved' };
    });
    await expect(q.add(item(1))).resolves.toBeUndefined();
    expect(sent).toEqual([item(1).client_id]);
  });
});

describe('Prospects in the queue (New prospect, AT-9)', () => {
  it('visits and prospects go in tap order, and the server’s note for a prospect reaches the screen', async () => {
    const { storage } = memoryStorage();
    const sent: string[] = [];
    const send = async (i: QueueItem): Promise<SendResult> => {
      sent.push(`${i.kind}:${i.client_id.slice(-1)}`);
      return i.kind === 'prospect' ? resultFromStatus(200, undefined, 'Already a First Eleven customer.') : resultFromStatus(200);
    };
    const queue = new FieldQueue(storage, send, fakeTimers().opts);
    const notes: string[] = [];
    queue.onSaved((i, notice) => notes.push(`${i.label}|${notice ?? ''}`));
    await queue.add(item(1));
    await queue.add({ ...item(2), kind: 'prospect', label: 'Maria Lopez' });
    expect(sent).toEqual(['visit:1', 'prospect:2']);
    expect(notes).toEqual(['1 Elm St: Not home|', 'Maria Lopez|Already a First Eleven customer.']);
    expect(queue.snapshot.items).toHaveLength(0);
  });

  it('nothing is reported for an item still waiting, or after sign-out', async () => {
    const { storage } = memoryStorage();
    const timers = fakeTimers();
    let online = false;
    const queue = new FieldQueue(storage, async () => (online ? { status: 'saved', notice: 'Prospect saved.' } : { status: 'retry' }), timers.opts);
    const notes: string[] = [];
    queue.onSaved((_i, n) => notes.push(n ?? ''));
    await queue.add({ ...item(1), kind: 'prospect' });
    expect(notes).toEqual([]);
    online = true;
    await queue.flush();
    expect(notes).toEqual(['Prospect saved.']);
    queue.stop();
    await queue.add({ ...item(2), kind: 'prospect' });
    expect(notes).toHaveLength(1);
  });
});
