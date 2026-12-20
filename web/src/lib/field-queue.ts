/**
 * The weak-signal queue (docs/phase-2/weak-signal.md, AT-9 to AT-11). What an associate does at
 * the door is queued on the phone with a client_id, sent at once, and re-sent when the signal
 * returns, when the app is reopened, and on a timer (30 s, 1 min, 2 min, then every 5 min).
 *
 * Items go in the order they were tapped; one that can't be sent yet holds back the ones after
 * it (a visit may refer to a prospect queued before it). The server saves each client_id once,
 * so a re-send after a lost reply is harmless. An item the server refuses moves to "Couldn't
 * save" and is never retried.
 *
 * This file has no browser or server imports: storage and sending are passed in, so the rules
 * are tested on their own (tests/field-queue.test.ts).
 */
export type QueueKind = 'visit';

export interface QueueItem {
  client_id: string;
  kind: QueueKind;
  /** Short text for the screen, e.g. "12 Elm St: Not home" */
  label: string;
  payload: Record<string, unknown>;
  queued_at: string;
}

export interface FailedItem extends QueueItem {
  reason: string;
}

export interface QueueState {
  items: QueueItem[];
  failed: FailedItem[];
}

export interface QueueStorage {
  load(): Promise<QueueState>;
  save(state: QueueState): Promise<void>;
}

/** What the server said: saved (or already saved), try again later, or refused for good. */
export type SendResult = { status: 'saved' } | { status: 'retry' } | { status: 'refused'; reason: string };

export type Sender = (item: QueueItem) => Promise<SendResult>;

export const RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000];
export const retryDelay = (attempt: number) => RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];

/** Maps an HTTP answer to a send result. Network errors and timeouts never reach here: they retry. */
export function resultFromStatus(status: number, error?: string): SendResult {
  if (status >= 200 && status < 300) return { status: 'saved' };
  // Not allowed, not found (switch closed), invalid: retrying won't help
  if (status === 400 || status === 403 || status === 404 || status === 409 || status === 422) {
    return { status: 'refused', reason: error || 'The server refused this item.' };
  }
  // Signed out (401), too many requests (429), server errors: try again later
  return { status: 'retry' };
}

export interface QueueOptions {
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class FieldQueue {
  private state: QueueState = { items: [], failed: [] };
  private loaded: Promise<void>;
  private flushing: Promise<void> | null = null;
  private attempt = 0;
  private timer: unknown = null;
  private listeners = new Set<(s: QueueState) => void>();
  private stopped = false;
  private setTimer: (fn: () => void, ms: number) => unknown;
  private clearTimer: (handle: unknown) => void;

  constructor(private storage: QueueStorage, private send: Sender, opts: QueueOptions = {}) {
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.loaded = storage.load().then(
      (s) => {
        this.state = { items: s.items ?? [], failed: s.failed ?? [] };
        this.emit();
      },
      () => undefined
    );
  }

  get snapshot(): QueueState {
    return { items: [...this.state.items], failed: [...this.state.failed] };
  }

  subscribe(fn: (s: QueueState) => void): () => void {
    this.listeners.add(fn);
    fn(this.snapshot);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    const s = this.snapshot;
    for (const fn of this.listeners) fn(s);
  }

  private async persist() {
    await this.storage.save(this.snapshot);
    this.emit();
  }

  /** Queue an item (kept on the phone first), then try to send everything. */
  async add(item: QueueItem): Promise<void> {
    await this.loaded;
    if (this.state.items.some((i) => i.client_id === item.client_id)) return;
    this.state.items.push(item);
    await this.persist();
    await this.flush();
  }

  /** Send waiting items in order. A second call while one runs waits for it. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.run().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async run() {
    await this.loaded;
    if (this.timer) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    while (!this.stopped && this.state.items.length) {
      const item = this.state.items[0];
      let result: SendResult;
      try {
        result = await this.send(item);
      } catch {
        result = { status: 'retry' };
      }
      if (result.status === 'retry') {
        this.timer = this.setTimer(() => {
          this.timer = null;
          void this.flush();
        }, retryDelay(this.attempt));
        this.attempt += 1;
        return;
      }
      this.state.items.shift();
      if (result.status === 'refused') this.state.failed.push({ ...item, reason: result.reason });
      this.attempt = 0;
      await this.persist();
    }
  }

  /** Remove an item from "Couldn't save" once the associate has seen it. */
  async dismiss(clientId: string) {
    await this.loaded;
    this.state.failed = this.state.failed.filter((f) => f.client_id !== clientId);
    await this.persist();
  }

  /** Sign-out: stop retrying and forget everything (the storage itself is wiped by the caller). */
  stop() {
    this.stopped = true;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    this.listeners.clear();
  }
}
