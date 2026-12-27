# HTTP API

Everything is JSON. Errors are `{"error":{"code","message"}}` with a 4xx/5xx status. Times are in UTC (ISO format), so convert them to IST for display.

## Customer chat (no login; the token is an unguessable link)
- `GET /c/:token` the chat page
- `GET /api/chat/:token` -> `{brand, awb_masked, item, lang, status, opted_out, type_only, messages:[{id, from:"agent"|"customer"|"ops"|"system", text, at}]}`
- `POST /api/chat/:token/messages` `{text}` -> same shape as GET. `text` max 1000 chars. Optional `client_id` (8-64 of `A-Za-z0-9_-`): a repeat with the same id is ignored. The desk message endpoint takes it too.

`type_only`: the next message may be an address, so the page must not use speech recognition for it.

`lang`: `en | hi | hinglish | ta`

## Demo (only when DEMO_MODE=1)
- `POST /api/demo/ndr` `{reason_code, language, customer_name}` -> `{conversation_id, awb, chat_url}`. Makes a new sandbox NDR and opens its chat.
- `GET /api/config` -> `{demo:boolean, demo_password:string|null}` (always available)

`reason_code`: `CUSTOMER_NOT_REACHABLE | ADDRESS_ISSUE | FUTURE_DELIVERY_REQUESTED | CUSTOMER_REFUSED | COD_NOT_READY`

## Console (cookie session; 401 when not logged in)
- `POST /api/login` `{password}` -> `{ok:true}`; `POST /api/logout`
- `GET /api/console/conversations?status=&reason=&brand=&lang=&q=&page=1` -> `{data:[Row], page, per_page, total, counts:{<status>:n}}`
  - `Row`: `{id, awb, brand, reason_code, attempt_no, cod_amount, lang, status, outcome, customer_name_masked, phone_masked, attempted_at, opened_at, last_message_at, last_message, controlled_by:"agent"|"ops", needs_attention:boolean, attention_reason}`
  - `q` matches AWB
- `GET /api/console/conversations/:id` -> Row plus `{address_masked, item, courier_remark, city, chat_url, messages:[{id, from, text, at}], timeline:[{at, source:"agent"|"tms"|"tms_record"|"ops"|"system", event, detail, ok:boolean|null}], writes:[{id, kind, payload_masked, status:"pending"|"done"|"failed"|"unknown"|"cancelled", attempts, last_error, created_at, done_at}], scheduled:{date,slot}|null}`
- `POST /api/console/conversations/:id/open` start a chat for a backlog NDR
- `POST /api/console/conversations/:id/takeover` stop the agent, desk controls the chat
- `POST /api/console/conversations/:id/release` give it back to the agent
- `POST /api/console/conversations/:id/messages` `{text}` send as the desk (must have taken over; 409 `OPTED_OUT` if the customer said STOP)
- `POST /api/console/conversations/:id/action` `{kind:"reattempt",date,slot}` | `{kind:"rto",reason}` | `{kind:"prepaid"}` | `{kind:"address",line1,landmark,pincode}` -> updated detail. `409 ALREADY_SCHEDULED` if a re-attempt exists; resend with `override:true` after the user confirms. A `200` can also mean the write is still `pending`, so check the last entry in `writes`. The customer is told once it is `done`.
- `POST /api/console/conversations/:id/resolve` `{note}` close a handed-over chat
- `GET /api/console/metrics` -> `{total, contacted, contacted_within_30m_pct, replied, reply_rate_pct, rescued, rescue_rate_pct, rto, opted_out, needs_attention, silent, backlog, median_resolve_min, writes_failed, double_bookings, ai, llm_cost_inr, cost_per_rescue_inr, by_reason:[{reason_code,total,contacted,rescued}], by_brand:[{brand,total,contacted,rescued}], by_lang:[{lang,contacted,rescued}], ingest:{last_poll_at,last_error,seen}}` (percentages, medians and cost per rescue may be `null`)

`status`: `backlog` (NDR seen, no chat yet), `open` (waiting for the customer), `needs_ops`, `with_ops`, `rescued`, `rto`, `opted_out`, `closed`
`outcome`: `reattempt | address_update | prepaid | rto | opt_out | abuse | no_reply | null`

`needs_attention` leaves out `silent`: chats handed over only because the customer never answered.
`ai`: `on | off | failing | paused: daily limit`

## Service
- `GET /healthz` -> `{ok, ai, last_poll_at}`. Does not touch the database; `?db=1` does.
- `POST /webhooks/tms/<hash of the secret>` -> 202. The body is only used to know which AWB to fetch.

## Test hooks (only when EVAL_HOOKS=1)
- `POST /api/eval/conversations` `{awb, tms_api_key}` -> `{conversation_id, messages:[{text}]}`
- `POST /api/eval/conversations/:id/messages` `{text}` -> `{messages:[{text}]}`
