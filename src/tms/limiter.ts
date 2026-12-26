
export type Priority = "chat" | "background";
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** `go(true)` = you may send. `go(false)` = the deadline passed while waiting. */
interface Waiter { until: number; go: (ok: boolean) => void }

/**
 * Sliding window: at most `max` requests in any 60 s, per TMS key.
 * Waiting chat requests always go before background ones, so polling 2,000 NDRs
 * cannot make a customer wait. Background work also leaves `reserve` requests free.
 */
export class RateLimiter {
  private sent: number[] = [];
  private chat: Waiter[] = [];
  private background: Waiter[] = [];
  private pausedUntil = 0;
  private backgroundFrom: number;
  private timer: NodeJS.Timeout | null = null;
  private max: number;
  private reserve: number;
  private windowMs: number;

  /** `justStarted`: requests made before a restart still count at the TMS, so background work sits out the first window. */
  constructor(max = 28, reserve = 10, windowMs = 60_000, justStarted = false) {
    this.max = max;
    this.reserve = reserve;
    this.windowMs = windowMs;
    this.backgroundFrom = justStarted ? Date.now() + windowMs : 0;
  }

  /** Resolves true when it is your turn, or false if that did not happen before `until`. */
  acquire(priority: Priority, until = Infinity): Promise<boolean> {
    return new Promise((go) => {
      this[priority].push({ until, go });
      this.pump();
    });
  }

  /** Called on a 429: nobody sends until the server's Retry-After has passed. */
  pause(ms: number) {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
  }

  private pump() {
    if (this.timer) return;
    const now = Date.now();
    for (const q of ["chat", "background"] as const) {
      this[q] = this[q].filter((x) => x.until > now || (x.go(false), false));
    }
    this.sent = this.sent.filter((t) => now - t < this.windowMs);
    if (now >= this.pausedUntil) {
      while (this.chat.length && this.sent.length < this.max) this.grant(this.chat, now);
      while (now >= this.backgroundFrom && !this.chat.length && this.background.length && this.sent.length < this.max - this.reserve) this.grant(this.background, now);
    }
    if (this.chat.length || this.background.length) {
      const wait = Math.min(250, this.windowMs); // short even while paused, so a waiter's own deadline is kept
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);
    }
  }

  private grant(queue: Waiter[], now: number) {
    this.sent.push(now);
    queue.shift()!.go(true);
  }
}

