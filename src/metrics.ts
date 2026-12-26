import { SOFT_HANDOVER } from "./agent/decide.ts";
import { llmState } from "./agent/llm.ts";
import { all, one } from "./db.ts";
import { ingestState } from "./ingest.ts";

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : null);
// "Rescued" always means a delivery slot is booked in the TMS. A new address or a payment link alone does not count.
/** Waiting for the desk: handed over, or something went wrong, or the customer wrote while the desk has the chat. */
/** Handed over only because the customer never answered. Real, but not urgent. */
export const SILENT = `coalesce(attention_reason,'')='${SOFT_HANDOVER.silent}'`;
export const ATTENTION = `(status='needs_ops' or attention_reason is not null)`;
// Refusals by our own checks are not faults of the courier system.
const OWN_CHECKS = "^(ALREADY_SCHEDULED|SLOT_PASSED|IN_RTO|DELIVERED|OPTED_OUT):";
const COUNTS = `count(*) as total, count(opened_at) as contacted, count(*) filter (where status='rescued') as rescued`;

export async function metrics() {
  const c = (await one(`select ${COUNTS},
      count(*) filter (where opened_at - attempted_at <= interval '30 minutes') as fast,
      count(first_reply_at) as replied,
      count(*) filter (where status='rto') as rto,
      count(*) filter (where status='opted_out') as opted_out,
      count(*) filter (where ${ATTENTION} and not ${SILENT}) as needs_attention,
      count(*) filter (where ${SILENT}) as silent,
      count(*) filter (where status='backlog') as backlog,
      percentile_cont(0.5) within group (order by extract(epoch from resolved_at - opened_at)/60) filter (where status in ('rescued','rto')) as median_min,
      sum(llm_cost_inr) as cost
    from conversations`))!;
  // Checked against what we actually sent, not against what the index should prevent.
  const doubles = await one("select count(*) as n from (select 1 from writes where kind='reattempt' and status='done' group by tenant_id, ndr_id having count(*) > 1) x");
  const failed = await one("select count(*) as n from writes where status in ('failed','unknown') and coalesce(last_error,'') !~ $1", [OWN_CHECKS]);
  const by = async (col: string) => (await all(`select ${col}, ${COUNTS} from conversations group by 1 order by count(*) desc`)).map((r) => ({ [col]: r[col], total: n(r.total), contacted: n(r.contacted), rescued: n(r.rescued) }));
  const contacted = Number(c.contacted), rescued = Number(c.rescued), cost = Number(c.cost ?? 0);
  return {
    total: n(c.total), contacted, contacted_within_30m_pct: pct(Number(c.fast), contacted),
    replied: n(c.replied), reply_rate_pct: pct(Number(c.replied), contacted),
    rescued, rescue_rate_pct: pct(rescued, contacted), rto: n(c.rto), opted_out: n(c.opted_out),
    needs_attention: n(c.needs_attention), silent: n(c.silent), backlog: n(c.backlog),
    median_resolve_min: c.median_min === null ? null : Math.round(Number(c.median_min) * 10) / 10,
    writes_failed: n(failed!.n), double_bookings: n(doubles!.n),
    ai: llmState(),
    llm_cost_inr: Math.round(cost * 100) / 100,
    cost_per_rescue_inr: rescued ? Math.round((1000 * cost) / rescued) / 1000 : null,
    by_reason: await by("reason_code"), by_brand: await by("brand"), by_lang: await by("lang"), ingest: ingestState,
  };
}
