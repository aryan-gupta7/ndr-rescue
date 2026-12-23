import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dateProblem } from "../src/clock.ts";
import type { Ndr, Shipment } from "../src/tms/client.ts";

/**
 * An in-memory TMS that copies the sandbox behaviour we measured, including the awkward parts:
 * a second re-attempt with a new key is accepted, and a key reused on another AWB returns the first AWB's result.
 */
export class FakeTms {
  ndrs = new Map<string, Ndr>();
  shipments = new Map<string, Shipment & { timeline: any[] }>();
  writes: { awb: string; action: string; body: any }[] = []; // writes that took effect
  requests: { method: string; path: string; key?: string }[] = [];
  /** Queue of faults, one used per request: error = 500 without acting, drop = act, then cut the connection, wrong = act, then answer about another shipment, null = none. */
  faults: ("error" | "drop" | "429" | "wrong" | null)[] = [];
  chance = { error: 0, drop: 0 };
  serviceable = (_pin: string) => true;
  url = "";
  private seen = new Map<string, unknown>();
  private server!: Server;

  add(n: Partial<Ndr> & { awb: string; reason_code: string }): Ndr {
    const ndr: Ndr = {
      ndr_id: `NDR-${n.awb}`, brand: "Plum", courier_remark: "", attempt_no: 1, attempted_at: new Date().toISOString(), payment_mode: "COD", cod_amount: 499,
      customer: { name: "Asha Verma", phone: `98${n.awb.replace(/\D/g, "").padStart(8, "0").slice(-8)}`, preferred_language: "en" },
      address: { line1: "12, Old Road", city: "Mumbai", pincode: "400001" }, items: [{ sku: "S1", name: "Kurta", qty: 1 }], ...n,
    };
    this.ndrs.set(ndr.awb, ndr);
    this.shipments.set(ndr.awb, { awb: ndr.awb, status: "NDR", payment_mode: "COD", payment_link: null, address: { ...ndr.address }, next_attempt: null, opted_out: false, timeline: [] });
    return ndr;
  }

  async start() {
    this.server = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const url = new URL(req.url!, "http://x");
      const key = req.headers["idempotency-key"] as string | undefined;
      this.requests.push({ method: req.method!, path: url.pathname, key });
      const fault = this.faults.length ? this.faults.shift() : (Math.random() < this.chance.error ? "error" : Math.random() < this.chance.drop ? "drop" : null);
      const reply = (status: number, body: unknown, headers = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(body));
      };
      if (fault === "error") return reply(500, { error: { code: "INTERNAL", message: "Upstream timeout" } });
      if (fault === "429") return reply(429, { error: { code: "RATE_LIMITED", message: "Slow down" } }, { "retry-after": "1" });
      const [status, body] = this.handle(req.method!, url, raw ? JSON.parse(raw) : {}, key);
      if (fault === "drop") return void req.socket.destroy();
      if (fault === "wrong") return reply(200, { ...(body as Shipment), awb: "OTHER" });
      reply(status, body);
    });
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  private handle(method: string, url: URL, body: any, key?: string): [number, unknown] {
    const err = (s: number, code: string): [number, unknown] => [s, { error: { code, message: code } }];
    const p = url.pathname.split("/").slice(2);
    if (p[0] === "ndr") {
      const awb = url.searchParams.get("awb");
      const rows = [...this.ndrs.values()].filter((n) => !awb || n.awb === awb);
      const page = Number(url.searchParams.get("page") ?? 1), per = Number(url.searchParams.get("per_page") ?? 50);
      return [200, { data: rows.slice((page - 1) * per, page * per), next_page: page * per < rows.length ? page + 1 : null }];
    }
    if (p[0] === "pincodes") return [200, { pincode: p[1], valid: /^\d{6}$/.test(p[1]!), serviceable: /^\d{6}$/.test(p[1]!) && this.serviceable(p[1]!) }];
    const s = this.shipments.get(p[1]!);
    if (!s) return err(404, "NOT_FOUND");
    if (method === "GET") return [200, s];
    if (key && this.seen.has(key)) return [200, this.seen.get(key)];
    if (s.opted_out && p[2] !== "opt-out") return err(409, "OPTED_OUT");
    if (p[2] === "reattempt") {
      if (dateProblem(body.date) === "past" || dateProblem(body.date) === "too_far" || dateProblem(body.date) === "sunday") return err(422, "BAD_DATE");
      s.status = "REATTEMPT_SCHEDULED";
      s.next_attempt = { date: body.date, slot: body.slot };
    } else if (p[2] === "address") {
      if (!/^\d{6}$/.test(body.pincode ?? "")) return err(422, "BAD_PINCODE");
      if (!this.serviceable(body.pincode)) return err(422, "NOT_SERVICEABLE");
      s.address = body;
    } else if (p[2] === "payment-mode") {
      s.payment_mode = "PREPAID_PENDING";
      s.payment_link = `https://pay.dellivery.example/${s.awb}`;
    } else if (p[2] === "rto") s.status = "RTO_CONFIRMED";
    else if (p[2] === "opt-out") s.opted_out = true;
    else return err(404, "NOT_FOUND");
    s.timeline.push({ at: new Date().toISOString(), event: p[2]!, detail: "" });
    this.writes.push({ awb: s.awb, action: p[2]!, body });
    const { timeline: _t, ...result } = structuredClone(s);
    if (key) this.seen.set(key, result);
    return [200, result];
  }
}
