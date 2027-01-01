/**
 * Counts failures per key and locks the key once it reaches the limit.
 * Memory is bounded: stale entries are pruned, then the oldest are dropped.
 */
export class AttemptLimiter {
  private readonly entries = new Map<string, { count: number; expires: number; locked: boolean }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  isLocked(key: string): boolean {
    const e = this.entries.get(key);
    return !!e && e.locked && e.expires > Date.now();
  }

  fail(key: string): void {
    const now = Date.now();
    let e = this.entries.get(key);
    if (!e || e.expires <= now) e = { count: 0, expires: now + this.windowMs, locked: false };
    e.count++;
    if (e.count >= this.max && !e.locked) {
      e.locked = true;
      e.expires = now + this.windowMs;
    }
    this.entries.delete(key);
    this.entries.set(key, e);
    if (this.entries.size > this.maxKeys) this.prune(now);
  }

  clear(key: string): void {
    this.entries.delete(key);
  }

  reset(): void {
    this.entries.clear();
  }

  private prune(now: number): void {
    for (const [k, e] of this.entries) if (e.expires <= now) this.entries.delete(k);
    for (const k of this.entries.keys()) {
      if (this.entries.size <= this.maxKeys) break;
      this.entries.delete(k);
    }
  }
}
