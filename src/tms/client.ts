import { RateLimiter, sleep, type Priority } from "./limiter.ts";
import type { Slot } from "../clock.ts";

export interface Ndr {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: { line1: string; landmark?: string; city: string; pincode: string };
  items: { sku: string; name: string; qty: number }[];
  status?: "open" | "closed";
}

export interface Shipment {
  awb: string;
  status: string;
  payment_mode: string;
  payment_link?: string | null;
  address: { line1: string; landmark?: string; city: string; pincode: string };
  next_attempt: { date: string; slot: Slot } | null;
  opted_out: boolean;
  timeline?: { at: string; event: string; detail: string }[];
}

export class TmsError extends Error {
  code: string;
  status: number;
  /** true = we gave up on a temporary fault, so the write may or may not have happened */
  temporary: boolean;
  constructor(code: string, message: string, status: number, temporary: boolean) {
    super(message);
    this.code = code;
    this.status = status;
    this.temporary = temporary;
  }
}

interface CallOptions {
  body?: unknown;
  idemKey?: string;
  priority?: Priority;
  /** Give up at this time (ms since epoch). Covers waiting for the limiter, retries and the request itself. */
  until?: number;
  /** The shipment this must be about. A reply about another one is treated as a temporary fault. */
  awb?: string;
  once?: boolean;
}

const TIMEOUT_MS = 10_000;

export class TmsClient {
  private baseUrl: string;
  private apiKey: string;
  private limiter: RateLimiter;
  private backoffMs: number;

  constructor(baseUrl: string, apiKey: string, limiter = new RateLimiter(), backoffMs = 400) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.limiter = limiter;
    this.backoffMs = backoffMs;
  }

  /**
   * One request with retries. Retries on 5xx, 429, timeouts and dropped connections.
   * A POST without an idempotency key is never retried: a lost reply may hide a write that worked.
   */
  private async call<T>(method: "GET" | "POST", path: string, o: CallOptions = {}): Promise<T> {
    const deadline = o.until ?? Date.now() + 40_000;
    const mayRetry = !o.once && (method === "GET" || !!o.idemKey);
    let last = new TmsError("TIMEOUT", "TMS did not answer in time", 0, true);

    for (let attempt = 0; attempt === 0 || mayRetry; attempt++) {
      if (Date.now() >= deadline || !(await this.limiter.acquire(o.priority ?? "chat", deadline))) break;
      let waitMs = this.backoff(attempt);
      try {
        const res = await fetch(this.baseUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            ...(o.body !== undefined && { "content-type": "application/json" }),
            ...(o.idemKey && { "idempotency-key": o.idemKey }),
          },
          body: o.body === undefined ? undefined : JSON.stringify(o.body),
          signal: AbortSignal.timeout(Math.max(1, Math.min(TIMEOUT_MS, deadline - Date.now()))),
        });
        // Reading the body can also fail when the reply is cut off, so it stays inside the try.
        const text = await res.text();
        const reply = res.ok ? JSON.parse(text) : null;
        const err = parseError(text);
        if (reply && (!o.awb || reply.awb === o.awb)) return reply as T;
        if (reply) {
          last = new TmsError("WRONG_SHIPMENT", "The TMS answered about another shipment", res.status, true);
        } else if (res.status === 429) {
          const retryAfter = Number(res.headers.get("retry-after")) || 5;
          this.limiter.pause(retryAfter * 1000);
          waitMs = 0; // the limiter does the waiting
          last = new TmsError("RATE_LIMITED", "TMS rate limit", 429, true);
        } else if (res.status >= 500) {
          last = new TmsError(err.code, err.message, res.status, true);
        } else {
          throw new TmsError(err.code, err.message, res.status, false);
        }
      } catch (e) {
        if (e instanceof TmsError) throw e;
        last = new TmsError("NO_REPLY", (e as Error).message, 0, true);
      }
      if (!mayRetry) break;
      if (waitMs) await sleep(Math.min(waitMs, Math.max(0, deadline - Date.now())));
    }
    throw last;
  }

  backoff(attempt: number) {
    return Math.min(this.backoffMs * 2 ** attempt, 8000) * (0.5 + Math.random() / 2);
  }

  async *listNdrs(status: "open" | "closed" = "open"): AsyncGenerator<Ndr[]> {
    let page: number | null = 1;
    while (page) {
      const r: { data: Ndr[]; next_page: number | null } = await this.call("GET", `/v1/ndr?status=${status}&page=${page}&per_page=50`, {
        priority: "background",
        until: Date.now() + 180_000,
      });
      yield r.data;
      page = r.next_page;
    }
  }

  async ndrByAwb(awb: string, priority: Priority = "chat"): Promise<Ndr | null> {
    const r = await this.call<{ data: Ndr[] }>("GET", `/v1/ndr?awb=${encodeURIComponent(awb)}`, { priority });
    return r.data.find((n) => n.awb === awb) ?? null;
  }

  shipment(awb: string, priority: Priority = "chat", until?: number) {
    return this.call<Shipment>("GET", `/v1/shipments/${encodeURIComponent(awb)}`, { priority, until, awb });
  }

  pincode(pin: string, until?: number) {
    return this.call<{ pincode: string; valid: boolean; serviceable: boolean }>("GET", `/v1/pincodes/${encodeURIComponent(pin)}`, { until });
  }

  /** `once` = no retry in here, because the caller reads the shipment again before each try. */
  write(awb: string, action: string, body: unknown, idemKey: string, priority: Priority = "chat", until?: number, once = false) {
    return this.call<Shipment>("POST", `/v1/shipments/${encodeURIComponent(awb)}/${action}`, { body, idemKey, priority, until, once });
  }

  registerWebhook(url: string) {
    return this.call("POST", "/v1/webhooks", { body: { url }, idemKey: `webhook:${url}`, priority: "background" });
  }

  createSandboxNdr(reason_code: string, language: string, customer_name: string) {
    return this.call<Ndr>("POST", "/v1/sandbox/ndr", { body: { reason_code, language, customer_name }, idemKey: `sandbox:${crypto.randomUUID()}` });
  }
}

function parseError(text: string): { code: string; message: string } {
  try {
    const e = JSON.parse(text).error;
    return { code: e.code ?? "UNKNOWN", message: e.message ?? text.slice(0, 200) };
  } catch {
    return { code: "UNKNOWN", message: text.slice(0, 200) };
  }
}
