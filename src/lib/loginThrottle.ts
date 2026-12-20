/**
 * Counts failed logins per key (an email, an IP address) and locks the key for
 * a while after too many. In memory, like the OTP store: the API runs as one
 * process. A restart forgets the counts, which only ever helps a real user.
 */

type Entry = { failures: number[]; lockedUntil: number };

export type ThrottleCheck = { allowed: true } | { allowed: false; retryAfterSec: number };

export class LoginThrottle {
  private entries = new Map<string, Entry>();

  constructor(
    private opts: { maxFailures: number; windowMs: number; lockMs: number },
    private now: () => number = () => Date.now()
  ) {}

  check(key: string): ThrottleCheck {
    const e = this.entries.get(key);
    const t = this.now();
    if (e && e.lockedUntil > t) {
      return { allowed: false, retryAfterSec: Math.ceil((e.lockedUntil - t) / 1000) };
    }
    return { allowed: true };
  }

  fail(key: string): void {
    const t = this.now();
    const e = this.entries.get(key) ?? { failures: [], lockedUntil: 0 };
    e.failures = e.failures.filter((f) => t - f <= this.opts.windowMs);
    e.failures.push(t);
    if (e.failures.length >= this.opts.maxFailures) {
      e.lockedUntil = t + this.opts.lockMs;
      e.failures = [];
    }
    this.entries.set(key, e);
    if (this.entries.size > 10_000) this.prune(t);
  }

  succeed(key: string): void {
    this.entries.delete(key);
  }

  private prune(t: number): void {
    for (const [key, e] of this.entries) {
      const recent = e.failures.some((f) => t - f <= this.opts.windowMs);
      if (e.lockedUntil <= t && !recent) this.entries.delete(key);
    }
  }
}
