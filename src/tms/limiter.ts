
export type Priority = "chat" | "background";
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Sliding window: at most `max` requests in any 60 s, per TMS key.
 * Waiting chat requests always go before background ones, so polling 2,000 NDRs
 * cannot make a customer wait. Background work also leaves `reserve` requests free.
 */
export class RateLimiter {
  private sent: number[] = [];
  private chat: (() => void)[] = [];
  private background: (() => void)[] = [];
  private pausedUntil = 0;
  private timer: NodeJS.Timeout | null = null;
  private max: number;
  private reserve: number;
  private windowMs: number;

  constructor(max = 28, reserve = 10, windowMs = 60_000) {
    this.max = max;
    this.reserve = reserve;
    this.windowMs = windowMs;
  }

  acquire(priority: Priority): Promise<void> {
    return new Promise((resolve) => {
      this[priority].push(resolve);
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
    this.sent = this.sent.filter((t) => now - t < this.windowMs);
    if (now >= this.pausedUntil) {
      while (this.chat.length && this.sent.length < this.max) this.grant(this.chat, now);
      while (!this.chat.length && this.background.length && this.sent.length < this.max - this.reserve) this.grant(this.background, now);
    }
    if (this.chat.length || this.background.length) {
      const wait = Math.max(this.pausedUntil - now, Math.min(250, this.windowMs));
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);
    }
  }

  private grant(queue: (() => void)[], now: number) {
    this.sent.push(now);
    queue.shift()!();
  }
}

