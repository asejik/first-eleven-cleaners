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
export type QueueKind = 'visit' | 'prospect' | 'follow_up' | 'prospect_action' | 'hand_out';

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

/** What the server said: saved (or already saved, with an optional note for the associate), try again later, or refused for good. */
export type SendResult = { status: 'saved'; notice?: string } | { status: 'retry'; serverError?: boolean } | { status: 'refused'; reason: string };

export type Sender = (item: QueueItem) => Promise<SendResult>;

export const RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000];
/** A server error this many times in a row on the same item: it's set aside, so it can't block the rest. */
export const MAX_SERVER_ERRORS = 6;
export const retryDelay = (attempt: number) => RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];

/** Maps an HTTP answer to a send result. Network errors and timeouts never reach here: they retry. */
export function resultFromStatus(status: number, error?: string, notice?: string): SendResult {
  if (status >= 200 && status < 300) return notice ? { status: 'saved', notice } : { status: 'saved' };
  // Not allowed or invalid: retrying won't help
  if (status === 400 || status === 403 || status === 409 || status === 422) {
    return { status: 'refused', reason: error || 'The server refused this item.' };
  }
  // A server error might clear, but not for ever (see MAX_SERVER_ERRORS)
  if (status >= 500) return { status: 'retry', serverError: true };
  // Signed out or signed in as someone else (401), the switch briefly closed (404), too many
  // requests (429): the item waits on the phone for its own associate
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
  private savedListeners = new Set<(item: QueueItem, notice: string | undefined) => void>();
  private stopped = false;
  /** Server errors in a row for the item at the front of the queue */
  private serverErrors = { clientId: '', count: 0 };
  /** False when the phone's storage couldn't be read: it's never overwritten until it can be. */
  private storageRead = false;
  private setTimer: (fn: () => void, ms: number) => unknown;
  private clearTimer: (handle: unknown) => void;

  constructor(private storage: QueueStorage, private send: Sender, opts: QueueOptions = {}) {
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.loaded = this.readStorage();
  }

  get snapshot(): QueueState {
    return { items: [...this.state.items], failed: [...this.state.failed] };
  }

  subscribe(fn: (s: QueueState) => void): () => void {
    this.listeners.add(fn);
    fn(this.snapshot);
    return () => this.listeners.delete(fn);
  }

  /** Told when an item reaches the server, with its note (e.g. "Already a First Eleven customer."). */
  onSaved(fn: (item: QueueItem, notice: string | undefined) => void): () => void {
    this.savedListeners.add(fn);
    return () => this.savedListeners.delete(fn);
  }

  private emit() {
    const s = this.snapshot;
    for (const fn of this.listeners) fn(s);
  }

  /** Reads what's kept on the phone; anything already in memory stays, after it. */
  private async readStorage(): Promise<void> {
    try {
      const s = await this.storage.load();
      const known = new Set([...this.state.items, ...this.state.failed].map((i) => i.client_id));
      this.state = {
        items: [...(s.items ?? []).filter((i) => !known.has(i.client_id)), ...this.state.items],
        failed: [...(s.failed ?? []).filter((i) => !known.has(i.client_id)), ...this.state.failed],
      };
      this.storageRead = true;
      this.emit();
    } catch {
      // Unreadable storage: work from memory and try reading again on the next save
    }
  }

  private async persist() {
    if (this.stopped) return;
    if (!this.storageRead) await this.readStorage();
    // Never overwrite storage we couldn't read, and a failed save keeps the item in memory
    if (this.storageRead) await this.storage.save(this.snapshot).catch(() => undefined);
    this.emit();
  }

  /** Queue an item (kept on the phone first), then try to send everything. */
  async add(item: QueueItem): Promise<void> {
    await this.loaded;
    if (this.stopped || this.state.items.some((i) => i.client_id === item.client_id)) return;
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
      // Signed out meanwhile: nothing more is written to the phone
      if (this.stopped) return;
      if (result.status === 'retry' && result.serverError) {
        this.serverErrors = this.serverErrors.clientId === item.client_id ? { clientId: item.client_id, count: this.serverErrors.count + 1 } : { clientId: item.client_id, count: 1 };
        if (this.serverErrors.count >= MAX_SERVER_ERRORS) {
          result = { status: 'refused', reason: 'The server couldn’t save this. Tell your manager.' };
        }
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
      this.serverErrors = { clientId: '', count: 0 };
      await this.persist();
      if (result.status === 'saved') for (const fn of this.savedListeners) fn(item, result.notice);
    }
  }

  /** Remove an item from "Couldn't save" once the associate has seen it. */
  async dismiss(clientId: string) {
    await this.loaded;
    if (this.stopped) return;
    this.state.failed = this.state.failed.filter((f) => f.client_id !== clientId);
    await this.persist();
  }

  /** Sign-out: stop retrying and forget everything (the storage itself is wiped by the caller). */
  stop() {
    this.stopped = true;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    this.listeners.clear();
    this.savedListeners.clear();
  }
}
