-- Run this once in the Supabase SQL editor (same place as before).
-- Three new tables: a furniture "catalog" (object types, admin-manageable),
-- and expense categories/items (also admin-manageable). furniture_layout
-- and expense_data (already created) need no changes — they keep storing
-- data keyed by whatever ids these new tables define.

create table furniture_catalog (
  id text primary key,
  name text not null,
  builtin boolean not null default false,
  render_type text not null, -- 'pool' | 'ps5' | 'racingSim' | 'counter' | 'cabinet' | 'sofaUnit' | 'plantPot' | 'generic'
  default_width numeric not null,
  default_depth numeric not null,
  default_elevation numeric not null,
  color text,
  created_at timestamptz not null default now()
);
alter table furniture_catalog disable row level security;

create table expense_categories (
  id text primary key,
  name text not null,
  sort_order integer not null default 0
);
alter table expense_categories disable row level security;

create table expense_items (
  id text primary key,
  category_id text not null references expense_categories(id),
  name text not null,
  sort_order integer not null default 0
);
alter table expense_items disable row level security;

create table marketing_posts (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table marketing_posts disable row level security;

-- Ledger of actual spend (Ledger page). Same singleton-row jsonb pattern as
-- expense_data / marketing_posts: data = { entries: [...] }.
create table ledger_entries (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table ledger_entries disable row level security;

-- Monthly revenue/expense + partner dividend tracking (Finance page). Same
-- singleton-row jsonb pattern: data = { startingCorpus, months }.
create table monthly_finance (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table monthly_finance disable row level security;

-- QR banner scan log (QR Scans page). One row per scan — append-only event
-- log, NOT a singleton jsonb blob like the tables above. Written by the
-- api/qr/[banner].ts serverless redirect function (anon key, server-side),
-- read by src/lib/qrScans.ts for the dashboard page.
create table qr_scans (
  id bigint generated always as identity primary key,
  banner_id text not null, -- e.g. 'shop', 'others' — whatever slug the physical banner's QR encodes
  scanned_at timestamptz not null default now(),
  city text,
  region text,
  country text,
  user_agent text,
  referrer text
);
alter table qr_scans disable row level security;
create index qr_scans_banner_id_idx on qr_scans (banner_id);
create index qr_scans_scanned_at_idx on qr_scans (scanned_at);

-- Funnel beyond the raw scan above: explicit actions taken on the
-- /coming-soon landing page the QR now redirects to (ComingSoonPage.tsx).
-- 'directions' = tapped "Get Directions". More action types (e.g.
-- 'instagram') can be added later without a schema change.
create table qr_actions (
  id bigint generated always as identity primary key,
  banner_id text not null,
  action text not null,
  created_at timestamptz not null default now()
);
alter table qr_actions disable row level security;
create index qr_actions_banner_id_idx on qr_actions (banner_id);

-- "Claim your ₹100 welcome credit" signups from the coming-soon landing
-- page (ComingSoonPage.tsx) — one row = one person's wallet. `phone` is
-- the normalized 10-digit Indian mobile number (no +91/0 prefix — see
-- normalizePhone() in qrFunnel.ts), unique so nobody can claim twice.
-- `wallet_token` is the unguessable id in the /wallet/<token> link sent to
-- them over WhatsApp; `credit_balance` is a running total, NOT a one-time
-- thing that only ever goes down — Shreyas plans ongoing promotions that
-- top it back up over time (see wallet_transactions below), redeemed at
-- the counter via WalletAdminPage.tsx (admin-only). Phone numbers are PII
-- — the dashboard only lists the actual rows to an admin (see
-- QrScansPage.tsx), even though, same as every other table here, there's
-- no RLS on the table itself.
create table leads (
  id bigint generated always as identity primary key,
  phone text not null unique,
  banner_id text,
  wallet_token text not null unique,
  credit_balance numeric not null default 100,
  created_at timestamptz not null default now()
);
alter table leads disable row level security;
create index leads_wallet_token_idx on leads (wallet_token);

-- One unified ledger for every balance change — a positive `amount` is
-- credit ADDED (the initial ₹100 welcome credit, a future promo top-up,
-- etc.), a negative one is credit REDEEMED at the counter. `credit_balance`
-- on `leads` is the running total; this table is the audit trail behind
-- it, so "why is this balance what it is" is always answerable. Written by
-- qrFunnel.ts (claimWelcomeCredit, addCredit, redeemCredit) — adds happen
-- from the claim flow or WalletAdminPage.tsx (admin-only), redemptions
-- only from WalletAdminPage.tsx.
create table wallet_transactions (
  id bigint generated always as identity primary key,
  phone text not null,
  amount numeric not null, -- positive = credit added, negative = redeemed
  reason text not null,
  created_at timestamptz not null default now()
);
alter table wallet_transactions disable row level security;
create index wallet_transactions_phone_idx on wallet_transactions (phone);

-- Admin-side session/booking tracker (BookingsPage.tsx) — one row per
-- occupancy of a pool table or PS5 station, from "Start Session" to "End
-- Session". `ended_at is null` means the resource is currently occupied —
-- see the partial index below, which both enforces "only one open session
-- per resource" in practice (the UI checks it) and makes "is this table
-- free" a fast lookup. `amount`/`discount_*` are only filled in when the
-- session ends (src/lib/sessions.ts computeSessionCost, happy-hour-aware,
-- billed to the minute per Shreyas: "if it's like one hour 20 minutes or
-- like 22 minutes automatically it has to calculate"). `phone` is only set
-- when a wallet-redemption discount was applied at checkout — the first of
-- what Shreyas expects to be several discount types over time.
create table sessions (
  id bigint generated always as identity primary key,
  resource_id text not null, -- e.g. 'pool-1', 'ps5-3' — see RESOURCES in sessions.ts
  resource_type text not null, -- 'pool' | 'ps5'
  players integer, -- null for pool tables; 1-4 for PS5, drives the rate
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  amount numeric, -- final amount charged, set when the session ends
  discount_reason text, -- e.g. 'Wallet redemption'; null if no discount applied
  discount_amount numeric not null default 0,
  phone text, -- set only when a wallet-redemption discount was applied
  created_at timestamptz not null default now()
);
alter table sessions disable row level security;
create index sessions_open_idx on sessions (resource_id) where ended_at is null;

-- Added 2026-12-11 for "clubbed billing" — a customer finishes pool,
-- decides to do PS5 next, and the two should bill/redeem together even
-- though PS5 doesn't exist yet when pool ends. `group_id` links sessions
-- billed together (the simplest id to reuse is the FIRST session's own
-- `id` — no separate groups table needed). `paid_at` is the real "this
-- session is settled" marker, separate from `ended_at` (clock stopped):
-- a session can be ended-but-unpaid ("paused", waiting for a companion
-- session to join the group) before the whole group finally checks out
-- together. See src/lib/sessions.ts (endSession's `paid` flag,
-- loadPendingGroupSessions) and BookingsPage.tsx.
alter table sessions add column if not exists group_id bigint;
alter table sessions add column if not exists paid_at timestamptz;
create index if not exists sessions_group_id_idx on sessions (group_id) where paid_at is null;

-- Backfill: every session that already has an end time was, under the old
-- single-step endSession(), paid at that same moment — without this, every
-- historical completed session would otherwise look like an unpaid,
-- pending-group session (paid_at starts out null on the new column).
update sessions set paid_at = ended_at where ended_at is not null and paid_at is null;

-- Food/café billing (added 2026-12-14) — a lightweight POS for Maggi,
-- burgers, mocktails etc. sold at the counter, bolted onto the Bookings
-- page as its own section per Shreyas (not a separate page). Admin manages
-- a menu (name + default price); billing picks items into a cart where
-- the per-sale price can be overridden (e.g. Maggi normally ₹50, sold for
-- ₹30 as an opening/customer discount) without changing the menu's
-- default price for next time.
create table menu_items (
  id bigint generated always as identity primary key,
  name text not null,
  price numeric not null,
  created_at timestamptz not null default now()
);
alter table menu_items disable row level security;

-- `items` is a jsonb snapshot of the cart at checkout — [{name, unitPrice,
-- quantity, lineTotal}] — NOT a join against menu_items, so a later menu
-- price change or deletion never alters a past order's recorded total.
create table food_orders (
  id bigint generated always as identity primary key,
  items jsonb not null,
  total numeric not null,
  created_at timestamptz not null default now()
);
alter table food_orders disable row level security;

-- Added 2026-12-14, two extensions to food billing:
-- 1. `linked_session_id` — a loose reference tag (no FK, same style as
--    sessions.group_id) so a standalone food order can be marked "related
--    to this booking" for lookup/reporting, WITHOUT joining its payment —
--    per Shreyas, the food order still pays on its own either way.
-- 2. `buy_price` on menu_items — for resold retail items (Red Bull, chips,
--    bottled water) bought in and resold, as opposed to cooked items
--    (Maggi) where cost isn't tracked. Nullable: items with no buy_price
--    are treated as 100% margin in profit calculations. Each food_orders
--    row's `items` jsonb snapshots the buy price actually in effect at
--    sale time (as `unitBuyPrice`), so a later cost change never rewrites
--    a past order's recorded margin — same reasoning as `unitPrice`
--    already being a snapshot, not a join.
alter table menu_items add column if not exists buy_price numeric;
alter table food_orders add column if not exists linked_session_id bigint;

-- Added 2026-12-14 — a literal pause/resume on a RUNNING session (distinct
-- from the existing "Pause (pay later)" on the checkout dialog, which ends
-- the clock and frees the resource for a deferred combined bill). This is
-- for "customer stepped out for a bit, don't bill them for the gap" — the
-- resource stays reserved/occupied, the clock just stops accruing cost
-- until resumed. `paused_at` is set while currently paused (null = not
-- paused right now); `paused_ms` is the CUMULATIVE total across every
-- pause/resume cycle on this session, added to on each resume. See
-- computeSessionCost's pausedMs parameter in src/lib/sessions.ts.
alter table sessions add column if not exists paused_at timestamptz;
alter table sessions add column if not exists paused_ms bigint not null default 0;
