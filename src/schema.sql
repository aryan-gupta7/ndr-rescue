create table if not exists tenants (
  id text primary key,                 -- hash of the TMS key
  api_key text not null                -- sandbox keys only; see ARCHITECTURE.md
);

create table if not exists conversations (
  id text primary key,
  token text not null unique,          -- the customer's unguessable chat link
  tenant_id text not null references tenants(id),
  source text not null,                -- live | demo | eval
  ndr_id text not null,
  awb text not null,
  brand text not null,
  reason_code text not null,
  courier_remark text not null default '',
  attempt_no int not null default 1,
  attempted_at timestamptz not null,
  cod_amount int not null default 0,
  item text not null default '',
  customer_name text not null default '',
  phone text not null default '',
  customer_key text not null,          -- who STOP applies to
  line1 text not null default '',
  landmark text not null default '',
  city text not null default '',
  pincode text not null default '',
  lang text not null default 'en',
  status text not null default 'backlog',
  outcome text,
  controlled_by text not null default 'agent',
  attention_reason text,
  state jsonb not null default '{}',
  scheduled_date text,
  scheduled_slot text,
  llm_cost_inr double precision not null default 0,
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  first_reply_at timestamptz,
  last_message_at timestamptz,
  waiting_since timestamptz,           -- set while we wait for the customer
  reminder_sent_at timestamptz,
  resolved_at timestamptz,
  unique (tenant_id, ndr_id)
);
create index if not exists conversations_status on conversations (status, last_message_at desc);
create index if not exists conversations_awb on conversations (awb);

create table if not exists messages (
  id bigserial primary key,
  conversation_id text not null references conversations(id),
  sender text not null,                -- agent | customer | ops | system
  text text not null,
  client_id text,                      -- set by the browser, so a repeated POST counts once
  at timestamptz not null default now()
);
create index if not exists messages_conv on messages (conversation_id, id);

create table if not exists events (
  id bigserial primary key,
  conversation_id text not null references conversations(id),
  source text not null,                -- agent | tms | ops | system
  event text not null,
  detail text not null default '',
  ok boolean,
  at timestamptz not null default now()
);
create index if not exists events_conv on events (conversation_id, id);

-- Outbox: every TMS write is a row here before it is sent.
create table if not exists writes (
  id bigserial primary key,
  conversation_id text not null references conversations(id),
  tenant_id text not null,
  awb text not null,
  ndr_id text not null,
  kind text not null,                  -- reattempt | address | prepaid | rto | opt_out
  payload jsonb not null,
  idem_key text not null unique,
  requested_by text not null,          -- agent | ops
  override boolean not null default false, -- the desk confirmed a second booking
  -- pending | done | failed (refused, nothing written) | unknown (no clear answer, it may have been written) | cancelled
  status text not null default 'pending',
  attempts int not null default 0,
  last_error text,
  next_try_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  done_at timestamptz
);
-- Databases made before these columns existed. Safe to run on every start.
alter table writes add column if not exists override boolean not null default false;
alter table messages add column if not exists client_id text;
create unique index if not exists messages_client on messages (conversation_id, client_id);
create index if not exists writes_conv on writes (conversation_id, id);
create index if not exists writes_pending on writes (next_try_at) where status = 'pending';
-- The agent may book one re-attempt per NDR. The database enforces it, not just the code.
create unique index if not exists one_live_agent_reattempt on writes (tenant_id, ndr_id)
  where kind = 'reattempt' and requested_by = 'agent' and status not in ('failed', 'cancelled');
drop index if exists one_agent_reattempt; -- older version, which also counted cancelled writes

-- Model tokens used per day, for the daily limit.
create table if not exists llm_days (day date primary key, tokens int not null);

create table if not exists opt_outs (
  tenant_id text not null,
  customer_key text not null,
  at timestamptz not null default now(),
  primary key (tenant_id, customer_key)
);
