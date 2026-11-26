export interface IdempotencyStoreOptions {
  resultTtlMs?: number;
  inFlightTimeoutMs?: number;
  maxEntries?: number;
}

interface IdempotencyEntry {
  at: number;
  fingerprint: string;
  result?: any;
  waiters: ((result: any) => void)[];
  timer?: ReturnType<typeof setTimeout>;
}

export class IdempotencyStore {
  private map = new Map<string, IdempotencyEntry>();
  private readonly resultTtlMs: number;
  private readonly inFlightTimeoutMs: number;
  private readonly maxEntries: number;

  constructor(options: IdempotencyStoreOptions = {}) {
    this.resultTtlMs = Math.max(1, options.resultTtlMs ?? 60_000);
    this.inFlightTimeoutMs = Math.max(1, options.inFlightTimeoutMs ?? 125_000);
    this.maxEntries = Math.max(1, options.maxEntries ?? 200);
  }

  reserve(
    key: string,
    fingerprint: string,
    reply: (result: any) => void,
    timeoutResult: unknown = { ok: false, error: 'Request timed out' },
  ) {
    const now = Date.now();
    for (const [k, v] of this.map) {
      if ((v.result !== undefined && now - v.at > this.resultTtlMs) || (v.result === undefined && now - v.at > this.inFlightTimeoutMs)) {
        if (v.timer) {
          clearTimeout(v.timer);
          v.timer = undefined;
        }
        this.map.delete(k);
        if (v.result === undefined && v.waiters.length) {
          for (const waiter of v.waiters.splice(0)) waiter(timeoutResult);
        }
      }
    }
    const hit = this.map.get(key);
    if (hit) {
      if (hit.fingerprint !== fingerprint) return 'conflict';
      if (hit.result !== undefined) reply(hit.result);
      else hit.waiters.push(reply);
      return 'waiting';
    }
    if (this.map.size >= this.maxEntries) {
      for (const [k, v] of this.map) {
        if (v.result !== undefined) {
          if (v.timer) {
            clearTimeout(v.timer);
            v.timer = undefined;
          }
          this.map.delete(k);
          if (this.map.size < this.maxEntries) break;
        }
      }
      if (this.map.size >= this.maxEntries) return 'full';
    }
    const entry: IdempotencyEntry = { at: now, fingerprint, waiters: [] };
    entry.timer = setTimeout(() => {
      const current = this.map.get(key);
      if (current !== entry || current.result !== undefined) return;
      current.timer = undefined;
      this.map.delete(key);
      for (const waiter of current.waiters.splice(0)) waiter(timeoutResult);
    }, this.inFlightTimeoutMs);
    entry.timer.unref?.();
    this.map.set(key, entry);
    return 'owner';
  }

  complete(key: string, result: any) {
    const hit = this.map.get(key);
    if (!hit) return;
    if (hit.timer) {
      clearTimeout(hit.timer);
      hit.timer = undefined;
    }
    hit.result = result;
    hit.at = Date.now();
    for (const reply of hit.waiters.splice(0)) reply(result);
  }

  fail(key: string, result: any) {
    const hit = this.map.get(key);
    if (!hit) return;
    if (hit.timer) {
      clearTimeout(hit.timer);
      hit.timer = undefined;
    }
    this.map.delete(key);
    for (const reply of hit.waiters.splice(0)) reply(result);
  }
}
export function canonicalPayload(value: any, topLevel = true): any {
  if (Array.isArray(value)) return value.map(item => canonicalPayload(item, false));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value)
    .filter(key => !topLevel || !['requestId', 'idempotencyKey', 'authToken'].includes(key))
    .sort().map(key => [key, canonicalPayload(value[key], false)]));
}
