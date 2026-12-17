# GORILLA 8 — Property & Business Planning Dashboard

A local React/TypeScript/MUI dashboard for planning a gaming + pool café called
**GORILLA 8**. Built for Shreyas to evaluate two candidate properties and now
also track setup expenses. This is a personal project — see **Git & hosting**
below, this is important.

## What this app is for

Shreyas is opening a gaming lounge (pool tables, PS5 stations, possibly carrom
and a racing simulator). Two properties were under consideration:

- **1,350 sq ft** — lower rent (₹40k/mo), ₹15L setup investment, ₹15L left in
  reserve. Fixed capacity: 3 pool tables + 5 PS5 stations, no carrom.
- **2,000 sq ft** — higher rent (₹70k/mo), ₹22L setup investment, only ₹8L left
  in reserve. Expandable capacity: 3–4 pool tables, 5–8 PS5 stations, 0–1 carrom
  board.

**Decision made:** Shreyas has settled on **1,350 sq ft** based on capital
efficiency and faster payback (see the Comparison page for the full math). The
app's Home page now treats 1,350 sq ft as "the plan," with the full two-property
comparison moved to a separate page for anyone who wants to see the reasoning.

**New idea (added mid-project):** 1,350 sq ft leaves ₹15L of capital idle. A
racing simulator rig (steering wheel + pedals) was proposed as a way to use
some of that: it earns ₹350/hour, vs. a plain PS5's ₹200/hour. This is modeled
as an optional, toggleable 4th revenue category, exclusive to 1,350 sq ft (the
2,000 sq ft option doesn't get this — it was specifically framed as "what to do
with 1,350's spare capital").

## Tech stack

React 19.2.x (pinned — see "3D Walkthrough" gotcha below, do not bump to
19.3+) + TypeScript + Vite + MUI v9 (Material UI) + MUI X Charts +
react-router-dom v7 + Three.js via `@react-three/fiber` + `@react-three/drei`
(the 3D walkthrough) + Supabase (`@supabase/supabase-js`) for the Expenses
page's data. No custom backend/API of our own — the app talks to Supabase's
auto-generated REST API directly from the browser.

## Architecture

Config-driven: all financial assumptions live in typed config files, never
scattered through components.

- `src/config/properties.ts` — the two `PropertyConfig` objects (rent,
  investment, capacity ranges for pool/PS5/carrom/racing sim) and shared rate
  constants (`RATE_PER_STATION_PER_HOUR` = ₹200, `RATE_PER_CARROM_PER_HOUR` =
  ₹100, `RATE_PER_RACING_SIM_PER_HOUR` = ₹350, `OPERATING_DAYS_PER_MONTH` = 30).
- `src/config/expenses.ts` — the setup-expense item checklist (name + category
  only, no prices — prices are entered live in the UI).
- `src/lib/calculations.ts` — `calcScenario()` is the one function that turns
  `{pool, ps5, carrom, racingSim, hoursPerDay}` into revenue/surplus/payback.
  Every component funnels through this — never duplicate the math inline.
- `src/lib/supabaseClient.ts` — creates the Supabase client from
  `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (both in `.env.local`,
  gitignored). `isSupabaseConfigured` is `false` if either is missing.
- `src/lib/useCapitalStatus.ts` — "remaining capital" = the ₹20L total pool minus the Ledger's
  running total (the initial, pre-launch expenses Shreyas logs there). NOT derived from the
  Expenses-page checklist — that page is planning estimates, the Ledger is what's actually been
  spent. Read by Home's capital bar and Finance's corpus base; once the venue launches, ongoing
  costs move to Finance's monthly entries instead, so this figure settles rather than double-
  counting Finance's expenses.
- `src/lib/expenses.ts` — load/save/compute helpers for the Expenses page.
  `loadExpenseState()`/`saveExpenseState()` are now **async**: they read/write
  a single row (`id = 'singleton'`, `data` = the whole state as JSONB) in the
  Supabase `expense_data` table when configured, and always mirror to a
  `localStorage` backup too — so a network hiccup or missing Supabase config
  never loses data, it just falls back silently.
- `src/lib/editAccess.ts` — the Expenses-page edit gate (see below).
- `src/pages/` — `HomePage.tsx` (`/`), `ComparisonPage.tsx` (`/comparison`),
  `ExpensesPage.tsx` (`/expenses`). `App.tsx` is just the router shell.
- `src/pages/LedgerPage.tsx` (`/ledger`) + `src/lib/ledger.ts` — dated log of money
  actually spent (distinct from the Expenses checklist, which is planning: expected vs
  final price per item). Viewable by everyone; admins get an Edit/View toggle (same as
  Expenses) and Add/edit/delete only appear in edit mode. Persists as one singleton jsonb row
  (`data = { entries }`) in the Supabase `ledger_entries` table + a localStorage backup;
  saves immediately on each add/edit/delete (no debounce).
- **Kitchen** (`renderType: "kitchen"`, catalog id `kitchen`, default 10x8x9.2 ft) — corner kiosk built by
  `Kitchen`/`KitchenFace`/`KitchenAwning` in `WalkthroughScene.tsx`. At 0° the north/west faces are solid
  (sit them in a room corner) and the south/east faces are open: a service window with 1 ft of solid wall at
  each end, a fluted counter + slab outside it, and a red/white scalloped awning + sign band. Rotate (90° steps)
  to open other corners. `lib/kitchenGeometry.ts` holds the shared dims + `kitchenOpenings()`, used by the 3D
  model and by `KitchenMarks.tsx` (striped band + arrow on each open side in the Design/Floor Plan 2D views).
- `src/pages/FinancePage.tsx` (`/finance`) + `src/lib/monthlyFinance.ts` — monthly revenue vs.
  expenses (admin adds each month + its expense lines, default seeded Rent/Salary/WiFi/Electricity;
  everyone can view). A month's net profit (revenue minus its expense lines) splits 50/25/25 between
  the three partners (Shreyas/Tushar/Yashwanth) ONLY when net > 0 — a loss or exact break-even pays
  nobody. A loss instead subtracts from a running "corpus" (`corpusTimeline()`), a shared reserve that
  starts at an admin-entered `startingCorpus` (`null` = not set — never invented, per the rule below).
  Profit is NOT banked back into the corpus, only paid out. Same admin Edit/View gating + debounced
  autosave as Expenses; persists as one singleton jsonb row in Supabase table `monthly_finance`.
- `src/components/` — reusable pieces (`PropertyCard`, `MetricCard`,
  `ScenarioControls`, the various charts, `PageHeader` for the top nav).

### Supabase setup (already done, for reference)

- Project ref `ezmcgqgodupdeivknhqp`, URL `https://ezmcgqgodupdeivknhqp.supabase.co`.
- Five tables total, all created via the SQL editor (same shape/pattern —
  singleton-row jsonb blobs for the two `_data`/`_layout` tables, plain rows
  for the three catalog tables):
  ```sql
  create table expense_data (
    id text primary key,
    data jsonb not null,
    updated_at timestamptz not null default now()
  );
  alter table expense_data disable row level security;

  create table furniture_layout (
    id text primary key,
    data jsonb not null,
    updated_at timestamptz not null default now()
  );
  alter table furniture_layout disable row level security;

  create table furniture_catalog (
    id text primary key,
    name text not null,
    builtin boolean not null default false,
    render_type text not null,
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
  ```
  `furniture_layout`, `furniture_catalog`, `expense_categories`, and
  `expense_items` were all added after the initial `expense_data` table
  (see "Site-wide admin mode", "Furniture layout architecture", and
  "Expenses catalog architecture" below) — **Shreyas needs to run each
  `create table`/`alter table` block himself in the Supabase SQL editor**
  if it isn't already there (also saved as `supabase_new_tables.sql` at the
  repo root for convenience); this repo has no service-role key or
  migration tooling, only the anon key, so Claude cannot create tables
  directly. Every app-side loader for these already degrades gracefully
  (falls back to a hardcoded/local-backup default, surfaces a specific
  error rather than crashing) if a table doesn't exist yet — check for that
  class of failure first if something looks broken after adding a table.
- RLS is **disabled on purpose** (Shreyas explicitly chose "fast & open" over
  adding auth/RLS, given the repo is public and this is just expense-planning
  data, not sensitive). The anon/publishable key is safe to have in the client
  bundle by Supabase's design — the thing actually gating writes is the
  passcode UI (see below), not RLS. Don't add RLS/auth back without being
  asked — it was a deliberate tradeoff, not an oversight.
- Credentials live in `.env.local` (gitignored) as `VITE_SUPABASE_URL` /
  `VITE_SUPABASE_ANON_KEY`. `.env.example` documents the variable names with
  placeholders for anyone re-cloning this.

### Site-wide admin mode (passcode, not real auth)

`src/lib/editAccess.ts` (unchanged) + `src/state/adminAuth.tsx` (new,
site-wide) + the tap gesture in `PageHeader.tsx`. Originally this was
Expenses-only (an "Edit" button opening a passcode dialog on that one page);
Shreyas asked for it to become one global admin mode covering both Expenses
editing and Design-page publishing, unlocked from anywhere:

- Tap the round gaming-icon logo in the header **5 times within 3 seconds**
  (`TAP_COUNT_REQUIRED`/`TAP_WINDOW_MS` in `PageHeader.tsx`) to open the
  passcode dialog. Correct passcode (`VITE_EDIT_PASSCODE` in `.env.local`,
  default fallback `"gorilla8"`) sets `isAdmin = true` in `AdminProvider`
  (wraps the whole app in `App.tsx`).
- While admin: Expenses has **no Edit button at all** — the table is just
  directly editable, no re-prompting. Design page shows its admin-only
  "Import code" + "Save as default for everyone" controls (see below).
  A small "Admin — tap to exit" chip appears in the header; tapping it logs
  out (`lock()`).
- While NOT admin: Expenses' Edit button is **gone entirely** (not shown,
  not just disabled) — there is no path to unlock from the Expenses page
  itself anymore, only via the header's 5-tap gesture.
- **Persists to `localStorage`** (`gorilla8-admin-v1`) as of 2026-12-04 —
  this used to be deliberately in-memory only, but once `Gate.tsx`'s
  logged-out redirect became a hard cross-domain jump to gorilla8.app (see
  "Customer-facing site split" below), that meant a plain page refresh
  would bounce Shreyas off his own admin dashboard onto the customer site —
  flagged directly as bad UX, and fixed by request. See `adminAuth.tsx` for
  the full reasoning. Don't revert this to session-only without being asked
  again.
- Still explicitly **not real security** — same caveat as always, the
  passcode ships in the client bundle. Don't "upgrade" to real auth unless
  asked.

### Two-tier access gate (`Gate.tsx`, `viewerAuth.tsx`, `/team`) — added 2026-11-17

Until now, every page above was world-readable by design (see Supabase RLS
notes: "fast & open," the passcode only ever gated *writes*) — a reasonable
tradeoff when the only people with this site's URL were Shreyas and his two
partners. That stopped being true the moment a banner QR (see "QR banner
scan tracking" below) started funneling strangers to `/coming-soon`: one tap
of the browser's back button, or stripping the URL down to the domain root,
would otherwise land a random customer on the real internal dashboard —
capital, partner dividend split, the lot.

**Route-renaming would NOT have fixed this** — `Gorilla8-planning` is a
public GitHub repo, so `src/App.tsx` and every route name in it is plainly
readable by anyone who checks. Shreyas's first instinct (give every internal
page an "unguessable" slug) was flagged as not actually solving the problem
before building anything else — the real fix had to be a credential check
enforced at render time, not an obscure URL.

The fix, layered on top of the existing admin mode above rather than
replacing it:

- `src/state/viewerAuth.tsx` (`ViewerProvider`/`useViewer`, wraps the app in
  `App.tsx` alongside `AdminProvider`) — a second, lower-stakes `isViewer`
  flag, separate from `isAdmin`. Gates *viewing*, not editing. Unlike
  `isAdmin` (deliberately session-only, see above), `isViewer` **does**
  persist to `localStorage` (`gorilla8-viewer-v1`) — this is an everyday
  convenience gate for Tushar/Yashwanth, not a one-off safety rail against
  accidental edits, so forcing a re-entry on every refresh would be pure
  friction with no real security upside (the passcode ships in the bundle
  either way).
- `src/lib/editAccess.ts` gained a second passcode pair:
  `getConfiguredViewPasscode()`/`checkViewPasscode()`, reading
  `VITE_VIEW_PASSCODE` (default fallback `"gorilla8team"`) — deliberately a
  **different value** from `VITE_EDIT_PASSCODE`, so partners can be given
  view access without also getting edit access.
- `src/components/Gate.tsx` wraps every internal route's element in
  `App.tsx` (Home, Expenses, Ledger, Finance, Marketing, Floor Plan, Design,
  Walkthrough, QR Scans — everything except `/team` itself). Renders
  children if `isAdmin || isViewer`, else redirects away. No passcode field
  lives in `Gate` itself — it only ever redirects away. **As of 2026-12-03,
  that redirect is a hard `window.location` navigation to `gorilla8.app`**
  (a separate repo), not react-router's `<Navigate>` to an in-app route —
  see "Customer-facing site split out" below for why.
- `src/pages/TeamAccessPage.tsx` (`/team`) — the one entry point past `Gate`
  on a device that's never unlocked before. Not linked from any nav
  (`PageHeader` only ever renders on a page `Gate` already let through, so
  there's no way to surface a link to it from inside the gated app) — just a
  URL to bookmark/share directly with partners. One passcode field; tries
  the admin passcode first, then the view one, whichever matches wins, then
  navigates to `/`. Doesn't need to be a secret path itself (same "URLs
  aren't secrets here" reasoning as above) since the passcode is the actual
  barrier, not the fact that this page is at `/team`.
- If a future page is added and should be internal/business-facing (not
  something a QR-scanning stranger should reach), wrap its route element in
  `<Gate>` too — it's opt-out by omission otherwise.

### Customer-facing site split into a separate repo — 2026-12-03

`ComingSoonPage.tsx`, `WalletPage.tsx`, `PrivacyPage.tsx`, and
`api/send-wallet-whatsapp.ts` **no longer live in this repo** — they moved
to **`gorilla8-site`** (`~/Documents/Shreyas/gorilla8-site`, deployed to
**gorilla8.app**, a domain Shreyas bought directly through Vercel). Read
that repo's own `CLAUDE.md` for the full picture; the short version:

- **Why**: every banner-scanning customer was downloading this entire
  admin app's ~2.6MB JS bundle just to see a landing page, even though
  `Gate.tsx` correctly blocked them from ever rendering the admin parts.
  Splitting means the customer-facing bundle is now ~720KB and contains
  zero admin code at all.
- **Also why**: `*.vercel.app` is a shared hosting subdomain. Both
  WhatsApp's automatic link-safety warning (shown to Shreyas when he
  clicked his own wallet link) and Meta's Business Verification flow
  (silently rejected the website field, repeatedly, with no error message
  — just never advanced past "Next") treat shared subdomains as unable to
  prove exclusive ownership. A real purchased domain fixes both.
- **What changed here**: `api/qr/[banner].ts`'s redirect is now an
  ABSOLUTE url to `https://gorilla8.app` (was a relative `/coming-soon`
  path) — printed banners still encode `gorilla8-planning.vercel.app/api/qr/<id>`
  unchanged, only the redirect's destination moved. `Gate.tsx`'s redirect
  changed from `<Navigate>` to a real `window.location` navigation, since
  it now crosses to a different domain entirely. `src/lib/qrFunnel.ts` lost
  `claimWelcomeCredit`/`getWalletByToken`/`sendWalletWhatsApp`/
  `logQrAction`/`WELCOME_CREDIT` (all moved to the other repo's trimmed
  copy of this file) — what's left here is admin-only
  (`redeemCredit`/`addCredit`/`loadWalletTransactions`) plus read-only
  analytics (`loadQrActions`/`loadLeads`).
- **Still shared**: one Supabase project/database, same `leads`/
  `wallet_transactions`/`qr_actions` tables, read/written by both repos
  with the same anon key (RLS stays off on all of them, same as always).
  If that schema ever changes, both repos' `qrFunnel.ts` need updating.

### Debounced auto-save (important UX requirement, don't regress)

Shreyas was explicit about this: **no "Save" button, no losing a batch of
edits.** Every keystroke updates React state immediately; a `setTimeout`-based
debounce (700ms, see `SAVE_DEBOUNCE_MS` in `ExpensesPage.tsx`) resets on every
change and only actually persists once typing pauses. A small "Saving…" /
"Saved" indicator near the Edit/Lock button reflects this. If you touch this
logic, preserve the property: data is never at risk of being lost because
someone forgot to click something.

### Mobile-responsive layout (also explicit requirement)

Shreyas edits this page from his phone. `ExpensesPage.tsx` renders two
layouts side by side in the DOM, toggled by CSS breakpoint (`sx={{ display:
{xs:'block', md:'none'} }}` and its inverse) — a stacked-card view per item on
mobile (`xs`/`sm`), the original wide table with horizontal scroll on desktop
(`md+`). Don't collapse this back to table-only.

### 3D Walkthrough (`/walkthrough`)

First-person walk-through of the floor plan, built with Three.js. Key files:
`src/lib/room3d.ts` (wall-building from `WALL_SEGMENTS`, room-boundary
collision test, eye height/walk speed constants), `src/components/
walkthrough/FirstPersonController.tsx` (WASD movement via a keyboard-state
ref + `useFrame`, computing forward/right vectors from the camera's current
look direction — movement stays on the horizontal plane regardless of look
pitch), `src/components/walkthrough/WalkthroughScene.tsx` (the actual scene:
floor as a `THREE.Shape` extruded from `OUTER_POLYGON`, walls as boxes per
`WALL_SEGMENTS` — all axis-aligned in this floor plan so no rotation math
was needed, the main glass wall AND the entrance both get the same tinted
grey/10%-transmission glass material (`buildWalls()` in `room3d.ts` flags
`isGlass` for any segment labeled "glass" or "entrance" — the entrance is
a glass shutter/door, not a bare opening, per Shreyas's call), beams as
thin columns, furniture reads straight from `config/layout.ts`). Mouse-look
via `@react-three/drei`'s `PointerLockControls`; collision (`isInsideRoom`)
is purely polygon-based and never consults these wall meshes, so walking
through the entrance's glass still works exactly like walking through any
other glass/furniture in this sim (only the outer room boundary has
collision at all — no furniture collision yet — known simplification).

**Base interior (finalized, "next interior" variants build on this)**:
Shreyas signed off on this as the interior's dark-grey base look. In
`WalkthroughScene.tsx`:
- `CARPET_COLOR` (floor) and `WALL_COLOR` (walls + a new `Ceiling()` mesh,
  same footprint as `Floor()` but at `WALL_HEIGHT`) are both dark grey, but
  deliberately different shades — carpet is darker/more matte (higher
  roughness) than the wall/ceiling grey, so the surfaces still read as
  distinct materials rather than one flat box.
- Glass walls use `GLASS_COLOR` (grey), `meshStandardMaterial`, roughness
  0.85, at 90% opacity — the real glass will get outward-facing ad-sticker
  vinyl, so from inside it should read as mostly-solid tinted glass, not
  clear. Two things were tried and rejected here, both washing it out to a
  bright white/grey sheen instead: (1) physically-based `transmission` —
  it renders through its own separate render target, which conflicts with
  the `EffectComposer` post-processing stack below (Bloom/N8AO/ToneMapping),
  a known three.js/r3f incompatibility; (2) `meshPhysicalMaterial` even
  WITHOUT transmission, at a glossy roughness (0.35) — its stronger default
  specular/IOR response than `meshStandardMaterial` caught ordinary scene
  lights and bloomed into the same white glow. The fix: the exact same
  material type + a matte roughness as the opaque walls right next to it
  (which have always rendered correctly dark), just with opacity added.
  Don't reach for `meshPhysicalMaterial` or a glossy roughness here again —
  both routes are dead ends already proven not to work in this scene.
  Mullions are a dark metal (`MULLION_COLOR`), no longer the old light-beige
  tone.
- **All general room lighting was removed on purpose** (no `ambientLight`
  beyond a near-zero 0.035 fill just to keep unlit surfaces from computing
  to literal pure black, no `hemisphereLight`, no accent `pointLight`s, no
  `Environment` HDRI, no `directionalLight`). The only lit fixtures are:
  (1) TV/PS5 screens (`TVPanel()`) — an unlit glowing screen quad plus a
  real `pointLight` so it spills onto the wall/floor around it, and (2) a
  dedicated pool table light per table (`PoolTableLight()` — hanging shade
  + point lights, warm color, `distance`-limited so it lights the table,
  not the whole room) and the racing sim's monitor bank (spill light added
  next to the `RacingScreen` group). `CeilingLights()` fixtures are still
  physically modeled but switched off (dark, non-emissive) — the room has
  ceiling lights, they're just off, not removed. Don't reintroduce a
  general ambient/hemisphere/directional light here without checking with
  Shreyas first — the near-black-except-screens look is intentional, not a
  bug to "fix" by brightening things back up.
- Add-on to the "only these fixtures are lit" rule above: the reception
  `Counter()` is also a dedicated light source now, matching a reference
  photo Shreyas sent (a "GAME X" reception desk — near-black reeded/fluted
  wood front, warm LED strip glowing under the countertop lip and another
  at the floor). Ridges are real geometry (a row of thin cylinders per
  face, not a texture), applied to **all 4 sides** since this item can be
  square (`width === height`), so which pair of opposite faces ends up
  facing the room after rotation isn't knowable in the component — see
  `CounterFace` in `Counter()`. `Cabinet()`'s body/cap colors were darkened
  to match (`COUNTER_BODY_COLOR`/`COUNTER_TOP_COLOR`) since the code
  already ties the two together as "one deliberate nook."

**View settings (FOV / eye height) are user-adjustable, not one hardcoded
number**: the "room looks too big / furniture too small" complaint came up
repeatedly and was "fixed" three times by lowering the camera's `fov`
(75 → 55 → 40) — it kept coming back because there's no single FOV that
looks life-sized for every viewer's screen size and sitting distance, which
this app has no way to know. Instead of a 4th guess, `/walkthrough` now has
a "View settings" button (top-right) opening a dialog with Field of view
(25–65°) and Eye height (4.5–6.5 ft) sliders — `WalkthroughPage.tsx` owns
this state, persisted per-browser to `localStorage`
(`gorilla8-walkthrough-view-v1`, same "local only, never synced" rule as the
Design sandbox), and threads live `fov`/`eyeHeight` values down through
`WalkthroughScene` as props (no more hardcoded `EYE_HEIGHT_FT`/`fov: 40`
anywhere — `room3d.ts` only exports `DEFAULT_EYE_HEIGHT_FT`/`DEFAULT_FOV`
now). `SceneSetup` syncs `camera.fov` reactively via `updateProjectionMatrix()`
so dragging the slider updates the live render immediately, no reload. If
this complaint resurfaces, it means the *slider* needs a wider range or a
better default — not another blind camera-constant guess.

**Critical version pin — do not "helpfully" upgrade React on this project**:
`@react-three/fiber` (even its latest 10.0.0 canary builds, checked
2026-09-17) hard-caps its peer range at `react "<19.3"`. This project had
been scaffolded with React 19.3.0, which is silently, completely
incompatible with fiber's custom reconciler — not a cosmetic peer-warning
mismatch. Symptom was brutal to diagnose: no console errors, WebGL context
healthy, canvas sized correctly, but the entire scene rendered pure black
forever (confirmed via reading back canvas pixel alpha = 0, i.e. nothing
was ever actually drawn). Fixed by pinning `react`, `react-dom`,
`@types/react`, `@types/react-dom` to `19.2.x` (used 19.2.8 / 19.2.7 — exact
patch version doesn't matter, just needs to be `<19.3`). If a future
`npm install` or "update dependencies" pass bumps React back to 19.3+, the
3D walkthrough will silently break again with zero errors — check this
pin first if `/walkthrough` ever goes black again. Installed with
`--legacy-peer-deps` throughout since `@expo/*` peer deps (irrelevant to
this web-only project, fiber supports React Native too) also complain.

### Furniture layout architecture (`/design`, Floor Plan, Walkthrough)

`src/state/furnitureLayout.tsx` (`FurnitureLayoutProvider`, wraps the app in
`App.tsx`) is the single source of truth for furniture, shared by three
pages. Two layers, deliberately kept separate:

- **`baseItems`** — the "real" published layout, a full array of instances.
  Loaded once from the `furniture_layout` Supabase table on app mount
  (`src/lib/furnitureLayoutRemote.ts`, same load/save/local-backup pattern
  as `expenses.ts`), falling back to the hardcoded `config/layout.ts`
  constants if nothing's ever been published. **The Floor Plan page renders
  only this** (`FloorPlanPage.tsx` passes `baseItems` into `<FloorPlanSvg
  items={baseItems} />`) — so a visitor idly editing `/design` never affects
  what anyone else sees on Floor Plan.
- **`items`** — the local sandbox's full instance list if the browser has
  made *any* edit (move/resize/rotate/add/remove instance — `localStorage`,
  key `gorilla8-furniture-layout-v3`), else identical to `baseItems`. This
  is what `/design` and `/walkthrough` both render. Unlike an earlier
  per-id-diff version of this file, this has to be a full array now since
  instances can be added or removed, not just repositioned — don't go back
  to a sparse-overrides model without re-solving that.

**Furniture catalog** (`src/lib/furnitureCatalog.ts`, table
`furniture_catalog`): the object *types* an admin can place instances of —
not the instances themselves. Seeded with the 5 types this space actually
has (pool table, PS5 station, racing sim, counter, cabinet — `builtin:
true`, bespoke 3D models) the first time the table is empty. An admin can
also create arbitrary new types from the Design page's "Add an object"
search box (MUI `Autocomplete`, `AddObjectControl` in `DesignPage.tsx`):
typing filters existing catalog entries by substring match, and if nothing
matches exactly, a synthetic "+ Create '\<query\>'" option appears,
disclosing up front that new types render as a plain box (not a detailed
model). Creating one opens a small dialog (name, width, depth, height,
color) that inserts a new `renderType: "generic"` catalog row, then
immediately places one instance of it. Every `FurnitureItem` instance
carries its own `catalogId`/`renderType`/`typeName`/`color` (denormalized
from the catalog at creation time) so rendering never needs the catalog
loaded — the catalog is only consulted by the "add object" UI.

**Elevation**: every instance also has `elevation` (vertical height, ft) —
editable per-instance on `/design` alongside width/length. Threaded exactly
into `PoolTable`/`Counter`/`Cabinet` (their 3D geometry has one real "body
height" to swap in); `PS5Station`/`RacingSim` instead get a uniform
vertical `<group scale={[1, elevation/defaultElevation, 1]}>` around their
whole hand-built assembly (a known simplification — their internals have
several fixed absolute Y positions, not one height variable, so this
stretches the assembly proportionally rather than precisely reflowing each
part). `GenericObject` (for `renderType: "generic"`) is just a box sized to
`width × elevation × height` with a floating `drei` `<Text>` label.

**Admin publish flow**: on `/design`, an admin sees a "Save as default for
everyone" button (behind a confirm dialog, since it's shared/public state).
It takes the current *resolved* `items` (whatever the local sandbox has —
additions, removals, and all), writes it to `furniture_layout` via
`publishLayout()`, then promotes it to be the new `baseItems` and clears
the local sandbox (it's baked in now). From that point on, every visitor's
Floor Plan page — and every visitor's `/walkthrough` and fresh `/design`
sandbox — starts from this new baseline.

**Sharing without admin**: any visitor (admin or not) can hit "Copy layout
code" on `/design`, which base64-encodes the *entire current instance
array* (`exportCode()`, full `FurnitureItem[]`, not just a diff — needed
since a shared code might describe instances that don't exist in the
recipient's base at all) to the clipboard — meant to be pasted into a
chat/WhatsApp message to Shreyas. An admin can paste a received code into
the "Import code" field (`importCode()`) to load someone else's whole
arrangement into their own sandbox for review, then decide whether to
publish it.

**Undo**: `beginGesture()` snapshots the current local-sandbox array (or
`null`, meaning "no edits yet") onto an in-memory history stack
(`HISTORY_LIMIT = 50`); it's called once at the *start* of a drag/resize
(`DesignCanvas.tsx`'s pointerdown handlers) or on focusing a precise-
position text field — not on every intermediate pointermove/keystroke, so
one Ctrl+Z (Cmd+Z on Mac) undoes a whole gesture, not one pixel-notch of
it. `toggleRotation`/`addInstance`/`removeInstance`/`resetOne`/`resetAll`/
`importCode` each push their own snapshot before mutating. History is
in-memory only (lost on refresh, same as everything else here).

**Rotation model** (also relevant to `WalkthroughScene.tsx`): an item's
`width`/`height` fields are always the *intrinsic*, 0°-orientation
dimensions — `footprint(item)` (in `config/layout.ts`) returns the actual
on-floor `{w, h}`, swapping them on odd `rotationSteps` (90°/270°). This
went through two versions:
- **v1 (wrong, don't bring back)**: a boolean `rotated` flag. It round-trips
  footprint width/height fine, but can only ever encode 2 distinct facing
  directions — it can't tell 0° apart from 180°, or 90° apart from 270°,
  because those pairs have identical footprints. Shreyas caught this
  directly: rotating the racing sim on the Design page always "flipped"
  back to a wall-facing direction it couldn't escape, because the 4 real
  orientations were being squashed into 2.
- **v2 (current)**: `rotationSteps: 0 | 1 | 2 | 3`, each step = 90°.
  `toggleRotation` cycles `(steps + 1) % 4` — click it 4 times to get back
  to where you started, same as physically spinning something a full
  circle. `footprint()` only cares about parity (`steps % 2`) for
  width/height swapping, but the 3D scene's `RotatedFootprint` wrapper uses
  the full step count (`rotationSteps * 90°`) for the actual turn — that's
  what lets two orientations with the *same footprint* still face opposite
  directions. `normalizeFurnitureItem` migrates old boolean `rotated` data
  (`true` → step 1) automatically. Don't go back to a boolean; the whole
  point was that 2 states aren't enough to represent a real rotation.

The 3D scene renders each item centered at local `(0,0)` with its intrinsic
dimensions, then an outer `<group>` positions it at the true footprint
center and applies the turn — so rotating in the 3D view spins the whole
assembly in place around its own center, not around some arbitrary corner.

PS5 used to have its own thing: a `nearestWallFacing()` helper
(`lib/furnitureFacing.ts`, since deleted) picked whichever wall was closest
to the station's x-position and pointed the TV there, ignoring rotation
entirely. It only checked vertical walls, so a PS5 placed against a
horizontal wall (e.g. the 35ft wall) never faced it — a real bug Shreyas
caught. Removed per his call ("you can also remove that feature... I will
only turn it") rather than fixing the wall list — PS5 is now
rotation-driven exactly like the racing sim: same `rotationSteps` formula
in `WalkthroughScene.tsx` and the same `facingVector()` branch in
`DesignCanvas.tsx`, and the sidebar/canvas rotate controls are no longer
disabled for it.

### Expenses catalog architecture (categories + items are DB-managed too)

Same idea as the furniture catalog, for the Expenses page. `src/lib/
expenseCatalog.ts` (tables `expense_categories`, `expense_items`) replaces
what used to be hardcoded in a now-deleted `config/expenses.ts` — seeded
with the exact same ids/names/order that file had the first time these
tables are empty, so pre-existing real `expense_data` entries (quantities/
prices someone already typed in, keyed by item id) keep matching correctly.
`ExpensesPage.tsx` loads both on mount; an admin sees a "Manage categories &
items" panel (add a category, add an item to a category, delete either —
deleting a category is blocked while it still has items, to avoid silently
orphaning them). `src/lib/expenses.ts` (the actual quantity/price state,
table `expense_data`) no longer imports a static item list at all — it's
keyed by whatever ids exist and defaults a missing row via `getRow()`, so a
brand-new item just works with no migration step.

### Pages

1. **Home (`/`)** — simplified, 1,350 sq ft only. Hours slider, racing-sim
   toggle (on by default), one full property card, one simple 2-line chart
   (revenue + profit vs. hours), a capital bar, and a CTA to the comparison
   page. This is the "anyone new should understand this" view.
2. **Comparison (`/comparison`)** — the full original dashboard: both
   properties side by side, all controls (pool/PS5/carrom for 2,000 sq ft,
   racing sim for 1,350 sq ft), revenue/surplus charts, crossover analysis,
   capital allocation, capacity comparison, free-play scenario simulator.
3. **Expenses (`/expenses`)** — setup-cost checklist, ~37 items across 8
   categories (Gaming Equipment, Furniture, Interior & Decor, Lighting,
   Electrical & Climate, Tech & Security, F&B Setup, Marketing & Digital).
   Per item, per property: quantity, **expected** price/unit (planning
   estimate), **final** price/unit (0 = not yet ordered; fill in once an order
   is actually placed). Grand totals sum Expected always, but Final only counts
   items where a final price has been entered — so "Final total" is literally
   "money committed so far." Persisted to Supabase (with a `localStorage`
   fallback/backup — see Architecture below). Read-only by default; editing
   only an admin can edit, no per-page passcode anymore (see "Site-wide
   admin mode").
4. **Floor Plan (`/floorplan`)** — the candidate space's actual floor plan,
   reconstructed to scale from a hand-measured notebook sketch (numbers live
   in `src/config/floorplan.ts` — outer wall polygon, wall segment lengths/
   labels, the glass wall, the entrance shutter opening, two structural
   beams). Renders as an SVG (`FloorPlanSvg.tsx`) plus the **published**
   furniture layout (`baseItems` from `FurnitureLayoutProvider` — see
   "Furniture layout architecture" below; falls back to `src/config/
   layout.ts`'s hardcoded defaults if nothing's been published yet: 3 pool
   tables grouped to share clearance, 5 PS5s each backed onto a real wall
   for its TV, 1 racing sim, 1 counter + 1 cabinet on the glass wall beside
   the entrance with a clear sightline). Every original placement was
   verified programmatically (no overlaps, nothing outside the walls, no
   beam collisions, every PS5 touches a real wall) — see git history for the
   verification scripts if redoing this. A "Customize and see" button links
   to `/design`.
5. **Design (`/design`)** — drag/resize/rotate any furniture item on a 2D
   plan, with live gap-to-wall/gap-to-item measurements while dragging,
   overlap/out-of-bounds warnings, Ctrl+Z undo, and a "See it in 3D" link to
   Walkthrough. A personal `localStorage` sandbox for everyone; admin-only
   controls to publish it as the new default or import a code someone else
   shared. See "Furniture layout architecture" below.
6. **Walkthrough (`/walkthrough`)** — full-screen first-person 3D view of
   the current furniture layout (published default + this browser's local
   Design-page tweaks, if any), built with Three.js via `@react-three/fiber`
   + `@react-three/drei`. See "3D Walkthrough" and "Furniture layout
   architecture" below.
7. **QR Scans (`/qr-scans`)** — read-only dashboard for the physical banner
   QR codes: total scans, directions-click count, leads-captured count,
   scans/day chart (last 14 days), per-banner counts, and a recent-scans
   table (when, which banner, coarse location, device). No admin gating on
   the page itself (nothing here is user-edited, it's just a log view) —
   except the actual phone-number list under "Leads", which is PII and only
   shown once admin mode is on. See "QR banner scan tracking" below.
8. **Team Access (`/team`)** — public, no `PageHeader`. One passcode field;
   the only way to unlock past `Gate.tsx` on a device that's never been
   admin/viewer before. See "Two-tier access gate" above.
9. **Wallet Admin (`/wallet-admin`, renamed from `/redeem` 2026-11-26)** —
    gated (`Gate.tsx`) and additionally **admin-only** inside the page
    itself (not just `isViewer`) — a real write against money-like data.
    Look up a wallet by phone; redeem some/all of its credit at the
    counter, OR add more (future promotions) — see "₹100 welcome credit
    wallet" below.

### QR banner scan tracking (`/qr-scans`, `api/qr/[banner].ts`)

Each physical banner's printed QR code encodes `https://gorilla8-planning.
vercel.app/api/qr/<banner-id>` — NOT the Google Maps link directly. Pointing
a QR straight at Maps gives zero data back, since Google owns that redirect.
Instead:

- `api/qr/[banner].ts` is a **Vercel serverless function**, not part of the
  Vite app (not in `tsconfig.app.json`'s `include`, not type-checked by
  `tsc -b`/`npm run build`, no `@vercel/node` dependency needed). On every
  request it logs a row to Supabase table `qr_scans` (banner id, timestamp,
  coarse IP-derived city/region/country from Vercel's automatic
  `x-vercel-ip-*` request headers — no GPS, no permission prompt, not
  available in local `npm run dev`/`vercel dev`, only in the real deployment
  — user-agent, referrer), then issues a 302 redirect to the hardcoded
  `MAPS_URL` constant. Logging failures never block the redirect.
- Reuses the existing `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` env vars
  already configured in the Vercel project for the client app — the `VITE_`
  prefix only matters for Vite's client bundling, Vercel injects env vars
  into serverless functions regardless of prefix. Anon key insert is fine:
  RLS is disabled on every table here (see Supabase setup above).
- `qr_scans` (SQL at the bottom of `supabase_new_tables.sql`, **not yet run
  by Shreyas as of 2026-11-17** — same "Claude has no migration tooling,
  only the anon key" situation as every other table here) is a plain
  append-only rows table, unlike the singleton-jsonb pattern most other
  tables use — this is an event log, not an editable blob.
- `src/lib/qrScans.ts` is read-only (the dashboard never writes to
  `qr_scans` — only the serverless function does) and returns `null`
  (distinct from `[]`) when the table doesn't exist yet or Supabase is
  unreachable, so `QrScansPage.tsx` can show a "run the SQL" message
  instead of a false "0 scans".
- `KNOWN_BANNERS` in `QrScansPage.tsx` is the id→label map for display
  (currently `shop`, `others`) — update it when a new banner goes up. The
  actual QR code images aren't generated by this app; any free QR generator
  pointed at `<domain>/api/qr/<id>` works, then print it.
- What this deliberately does NOT capture: exact GPS (`navigator.
  geolocation` always triggers a permission prompt — out of scope, this is
  IP-level city/region only).
- **Routing gotcha already hit once, don't reintroduce it**: `vercel.json`'s
  SPA catch-all rewrite (`"/(.*)" -> "/index.html"`) matched `/api/qr/shop`
  before the serverless function ever ran, so the "redirect" actually served
  a cached static `index.html` (visible as a blank page to Shreyas, and as
  `x-vercel-cache: HIT` / `content-disposition: index.html` on inspection).
  Fixed by excluding `/api/` from the rewrite pattern
  (`"/((?!api/).*)" -> "/index.html"`). If any future vercel.json edit
  touches that rewrite, keep the exclusion.
- **The banner is currently "coming soon", pre-launch** — so instead of the
  QR redirecting straight to the Maps pin (not very useful before the venue
  exists), `api/qr/[banner].ts` redirects to `/coming-soon?banner=<id>`
  (`src/pages/ComingSoonPage.tsx`), a public, no-nav landing page offering
  two individually-trackable actions instead of one silent redirect:
  - **"Get Directions"** — logs `{banner_id, action: 'directions'}` to new
    table `qr_actions` (`src/lib/qrFunnel.ts: logQrAction`), then does the
    `window.location` jump to the Maps link (now lives in this page, not
    the serverless function).
  - **"Claim My ₹100 →"** (originally a plain "Notify me," upgraded
    2026-11-26 — see "₹100 welcome credit wallet" below) — a phone number
    field; on submit, creates a wallet (table `leads`) and sends the wallet
    link over WhatsApp.
  - Both new tables (`qr_actions`, `leads`) are in `supabase_new_tables.sql`,
    same **not yet run by Shreyas** situation as `qr_scans` was initially.
  - `leads.phone` is PII: `QrScansPage.tsx` shows **counts** to everyone
    but the actual phone-number table only when `isAdmin` (same 5-tap gate
    as the rest of the site) — don't remove that gate when touching this
    page.
  - The printed QR codes themselves (`/api/qr/shop`, `/api/qr/others`)
    didn't need to change/reprint for this — only what's behind that URL
    changed, same as it didn't need to change again for the wallet upgrade
    below either.

### ₹100 welcome credit wallet (`claimWelcomeCredit`, `/wallet/:token`, `/wallet-admin`) — added 2026-11-26

Upgraded the coming-soon page's phone capture from a plain "notify me" to a
real incentive, once Shreyas decided a flat credit (vs. a vague "50% off
first week," which doesn't map onto a pay-per-hour café with no membership
concept) was the better offer for conversion. Flow, end to end:

1. Visitor enters their phone on `/coming-soon` and taps "Claim My ₹100 →".
   `claimWelcomeCredit()` (`src/lib/qrFunnel.ts`) validates it with
   `normalizePhone()` (must reduce to exactly 10 digits starting 6-9, after
   stripping a `+91`/`91`/`0` prefix), then checks `leads.phone` (unique
   constraint — see `supabase_new_tables.sql`) for an existing wallet before
   creating a new one with `credit_balance = WELCOME_CREDIT` (100) and a
   random `wallet_token` (`crypto.randomUUID()`).
2. `sendWalletWhatsApp()` POSTs to `api/send-wallet-whatsapp.ts` (a second
   Vercel serverless function, same non-Vite-app situation as
   `api/qr/[banner].ts`), which is meant to deliver
   `https://gorilla8-planning.vercel.app/wallet/<token>` over WhatsApp via a
   Business API provider.
   - **STATUS AS OF 2026-11-26: not wired to a real provider.** Shreyas is
     setting one up himself (a WhatsApp Business API provider needs his own
     Meta business verification — not something Claude can do). The function
     is written against Meta's official Cloud API request shape (what most
     providers either use directly or closely mirror) and reads
     `WHATSAPP_API_URL`/`WHATSAPP_API_TOKEN`/`WHATSAPP_PHONE_NUMBER_ID`/
     `WHATSAPP_TEMPLATE_NAME` as Vercel env vars — none of which exist yet,
     so it currently always returns `{ sent: false, reason: 'not_configured'
     }`.
   - Chose this over a "lightweight validation only, no real verification"
     MVP (an earlier, since-superseded decision in this same conversation)
     once Shreyas specifically wanted WhatsApp delivery + a self-serve
     wallet page as the actual mechanism, not a stopgap.
   - If the real provider's REST shape differs from Meta's Cloud API (e.g. a
     BSP with its own simplified API), only the `fetch()` call inside
     `api/send-wallet-whatsapp.ts` needs to change — nothing else in this
     flow (the wallet page, the redeem page, the data model) depends on
     which provider it ends up being.
   - **Graceful fallback, don't remove**: `ComingSoonPage.tsx` always checks
     `sendWalletWhatsApp()`'s return value. On `false` (not configured yet,
     or the provider call failed), it shows the `/wallet/<token>` link
     directly on-screen instead of claiming "check your WhatsApp" — the
     whole feature works end-to-end even before the provider is live,
     WhatsApp delivery is strictly an upgrade on top.
3. `/wallet/:token` (`WalletPage.tsx`) — public, no `PageHeader`, looked up
   by the unguessable token in the URL (not a login). Shows the remaining
   `₹{creditBalance}`, masked phone, "show this screen at the counter."
4. At the counter, Shreyas looks the customer up by phone on `/wallet-admin`
   (`WalletAdminPage.tsx`, renamed from `/redeem` once it grew a second
   function — see next point) — **admin-only**, not just `isViewer`, since
   this is a real write against money-like data (unlike the rest of
   `/qr-scans`, which a viewer can read). Both `redeemCredit()` and
   `addCredit()` re-read the current balance right before writing (not a
   value already sitting in client state), so two writes firing close
   together can't both succeed against a stale balance.
5. **`credit_balance` is a running total, not a one-shot thing that only
   depletes** — Shreyas: "we'll be doing more and more promotions like
   this, so the cash might get more and more added." `wallet_transactions`
   is ONE unified ledger for every balance change (not separate add/redeem
   tables): a positive `amount` is credit granted (the initial welcome
   credit, or a future promo via `addCredit()` — `WalletAdminPage.tsx`'s
   "Add credit" section, admin enters an amount + a free-text reason like
   "Diwali promo" that shows up in the customer-facing history), a negative
   one is a counter redemption. `credit_balance` on `leads` is always the
   derived running total; `wallet_transactions` is the audit trail behind
   it. `addCredit()` requires an existing wallet (looked up by phone) — a
   brand-new number should go through the normal claim flow first, not be
   granted a wallet out of band here.
6. `QrScansPage.tsx`'s "Wallets" section (renamed from "Leads") now shows
   each wallet's remaining balance, plus a site-wide "Credit outstanding"
   metric (sum of every `credit_balance` — i.e. total exposure if everyone
   redeemed at once).

**If a future change touches this flow**: the redeem-at-counter assumption
is "Shreyas personally [manages] these" (his own words) — if staff later
need to use `/wallet-admin` without his full edit passcode, that's a third
access tier to design, not a reason to drop its `isAdmin` requirement down
to `isViewer`.

## Bookings / session management (`/bookings`, added 2026-12-04)

The counter-side "start a table/station, end it whenever, bill it
automatically" tool Shreyas asked for: "bookings page will be there where
pool tables and PS5 will be shown and once selected it will ask like
number of players for PS5... based on the timings also based on the happy
hour thing it's gonna calculate the money."

- `src/config/pricing.ts` — a duplicate of `gorilla8-site`'s copy (same
  rates: pool ₹200/hr flat, PS5 ₹150/200/250/300 for 1/2/3/4 players, Happy
  Hour Mon–Fri 12–6pm at 30% off). Keep both copies in sync by hand.
- `src/lib/sessions.ts` — `RESOURCES` (3 pool tables + 4 PS5 stations, ids
  like `pool-1`/`ps5-3`), `startSession`/`endSession`/`loadActiveSessions`,
  and the actual billing math (`computeSessionCost`). Billing is to the
  **minute**, not rounded to the hour — a session that spans the Happy
  Hour boundary (e.g. starts 5:40pm, ends 6:20pm) gets split minute-by-minute
  against that boundary rather than billed entirely at one rate or the
  other; see `splitMinutesByHappyHour` for the day-by-day interval-overlap
  logic (handles any session length, including one that crosses midnight).
- `BookingsPage.tsx` — a resource grid (tap a free table/station to start
  it; PS5 asks player count first since that changes the rate). An active
  session shows a live elapsed time + running cost (ticks every second;
  also re-polls Supabase every 10s so a second device/tab stays in sync).
  Tapping an occupied resource opens checkout: the end time is captured the
  moment you tap (not when you confirm), subtotal is computed off that
  frozen instant, then a discount selector. Admin-only (not just viewer),
  same reasoning as `/wallet-admin` — this writes real money.
- **Discounts are deliberately a list, not a single hardcoded option** —
  per Shreyas: "for now this would be one of the discount which can be
  selected going on further there will be more and more things like
  this." `DISCOUNT_TYPES` in `BookingsPage.tsx` currently has one real
  entry, "Redeem Wallet Balance" (looks up the wallet by phone, calls the
  existing `redeemCredit()` from `qrFunnel.ts` — same function
  `/wallet-admin` uses — then writes the session with the discount
  applied). Adding a new discount type means adding a row to that array and
  a branch in the end-session dialog, not restructuring anything.
- `sessions` table: SQL is at the bottom of `supabase_new_tables.sql` —
  **not yet run** in the Supabase SQL editor as of this writing (same
  "Claude has no service-role key, Shreyas has to run DDL himself"
  situation as every other table here). `/bookings` will silently show
  every resource as free until that table exists (loads return `null`,
  treated as "no active sessions" rather than erroring).

## Backup export (`/backup`, added 2026-12-17)

Shreyas is on Supabase's free tier (no point-in-time recovery, and paying
for backups felt premature this early) but got genuinely worried about a
compound failure: database gone AND his laptop gone at the same time means
total data loss either way. `src/pages/BackupPage.tsx` (admin-only, same
`isAdmin` gate pattern as Wallet Admin) is the answer he picked after I
laid out the tradeoffs — a one-click export, no Google API/OAuth
integration, no backend:

- `src/lib/backupExport.ts` — `BACKUP_TABLES` is the flat list of every
  table this app writes to. `fetchAllTables()` queries all of them in
  parallel; `buildWorkbook()` turns that into an in-memory `.xlsx` via
  SheetJS, one sheet per table, raw rows, stringifying any jsonb column so
  it round-trips as text instead of `[object Object]`. This is a
  disaster-recovery dump, not a report — no filtering/summarizing, and a
  table that failed to read gets a sheet saying so rather than silently
  vanishing from the file.
- **Enforced automatically, not just a comment to remember** — per
  Shreyas, right after this feature shipped: "any changes on the db level
  should make sure the export will get the changes." `scripts/
  check-backup-coverage.js` scans every `.ts`/`.tsx` file under `src/`
  (and `api/`, if this repo ever gets one) for `.from("table_name")`
  calls, and fails the build if any table name it finds isn't also in
  `BACKUP_TABLES` — wired into `npm run build` itself
  (`tsc -b && node scripts/check-backup-coverage.js && vite build`), so a
  forgotten table add is a build failure, not a silent gap. It only
  checks one direction: a table listed in `BACKUP_TABLES` that nothing
  queries yet (e.g. a table pre-registered before its feature ships, or
  one that doesn't exist in Supabase yet — see `expense_categories`/
  `expense_items`/`marketing_posts` below) is NOT an error, since that's
  sometimes deliberate and never a data-loss risk. **The practical rule
  for any future feature work: when you add a new Supabase table (a new
  `.from("...")` call anywhere), add its name to `BACKUP_TABLES` in the
  same change — `npm run build` will refuse to pass otherwise, by design.**
- **`xlsx` is installed from SheetJS's own CDN
  (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`), not the npm
  registry.** The npm-published `xlsx` package is frozen at a version with
  unpatched prototype-pollution/ReDoS advisories — SheetJS stopped
  publishing fixes to npm and only distributes patched builds via their
  own CDN now. Those advisories are about *parsing* untrusted spreadsheet
  input, which this app never does (it only *writes* workbooks built from
  our own trusted Supabase data) — but there was no reason to carry the
  flagged package when the fixed one installs just as easily. If
  `npm install` ever "helpfully" resolves `xlsx` back to the npm registry
  version, reinstall from that CDN URL instead of `npm audit fix`-ing it.
- `src/lib/backupFolder.ts` — the actual "redundant location" part of the
  ask ("what if my laptop AND the database both go? I want it on the
  drive, not just downloaded"). Uses the browser's **File System Access
  API** (`showDirectoryPicker()`) to let Shreyas pick a local folder once;
  the chosen `FileSystemDirectoryHandle` persists in IndexedDB (the only
  place a handle like this *can* persist — not localStorage) so every
  future Export writes straight into that folder with no save dialog. The
  idea is he points it at a folder Google Drive for Desktop (or Dropbox/
  OneDrive) is already syncing, so the backup also lands off his laptop
  automatically, with zero Google API integration on our side. Chromium
  only (Chrome/Edge) — Safari/Firefox have no support for this API at all,
  so `isFileSystemAccessSupported()` gates it and `BackupPage.tsx` falls
  back to a plain `<a download>` blob whenever it's `false` or no folder
  has been picked yet.
- **Audited against the live database on 2026-12-17** (direct REST
  queries, not just reading the code): 12 of the 15 `BACKUP_TABLES`
  exist and hold real data (`sessions` 75 rows, `leads` 201, `qr_scans`
  293, `qr_actions` 256, `wallet_transactions` 236, `food_orders` 31,
  `menu_items` 23, plus the singleton-jsonb tables `expense_data`/
  `ledger_entries`/`monthly_finance`/`furniture_layout`, each confirmed
  to hold real entered content, not empty placeholders; `furniture_catalog`
  exists but was empty at audit time — it lazily re-seeds the first time
  `/design` is visited, so nothing lost, just re-seed before relying on
  an export taken while it's empty). `expense_categories`, `expense_items`,
  and `marketing_posts` don't exist in Supabase at all yet — confirmed
  harmless: their real content (category/item names, the marketing
  calendar's post schedule) is hardcoded in source (`expenseCatalog.ts`'s
  `SEED_CATEGORIES`/`SEED_ITEMS`, `marketingCalendar.ts`'s
  `MARKETING_POSTS`) and already safe in git; those tables, if they ever
  get created, would only ever hold admin-editable overrides or
  checkbox state on top of that hardcoded baseline — not irreplaceable
  data. Don't treat their absence from a backup as a problem to fix.
- Typed via `@types/wicg-file-system-access` (community types — this API
  isn't in TypeScript's bundled DOM lib). Had to add
  `"wicg-file-system-access"` to `tsconfig.app.json`'s `types` array
  explicitly — that array already existed with just `["vite/client"]`,
  and an explicit `types` list means TS won't auto-pick-up any other
  `@types/*` package just because it's installed.
- This was explicitly decided against the alternative (direct-to-Drive
  upload via Google's own API/OAuth) — that's more setup-free day-to-day
  (works from any machine, no desktop sync app needed) but requires
  Shreyas to create a Google Cloud OAuth client first, a step only he can
  do. He picked the File System Access route specifically to avoid that
  one-time cloud setup. If he later wants cross-machine backup without
  depending on a synced folder being present on whichever laptop he's
  using, that OAuth route is the fallback to revisit, not a reason to
  rebuild this from scratch.

## Data accuracy discipline

Never invent numbers. If a real figure isn't known (e.g. the 2,000 sq ft
advance, or the racing simulator's own hardware cost), show "TBD" / leave
blank rather than guessing. All revenue math is gaming-only — explicitly
excludes food, memberships, advertising beyond stated line items, and taxes.
"Operating surplus" ≠ net profit — always labeled as such.

## Known gotchas (hit and fixed during development)

- **MUI v9 breaking change**: `Stack`/`Grid` no longer accept `alignItems`/
  `justifyContent` as direct props — they must go inside `sx`. If you see a
  "component is missing" TS error on Stack/Grid, this is why.
- **Don't put `height: "100%"` on a component used both inside and outside a
  stretched flex/grid row** — caused a real bug once (a `MetricCard` used
  standalone inherited `height:'100%'` and blew up the parent card with a huge
  blank gap). `MetricCard` no longer sets a height itself.
- **Vite dependency cache**: if you `npm install` a new package while the dev
  server is already running, you'll likely get an "Invalid hook call" crash.
  Fix: stop the server, `rm -rf node_modules/.vite`, restart.
- **Editing `.env.local` also forces a full Vite server restart** (it watches
  env files), which can trigger the same transient "Invalid hook call" for an
  already-open browser tab. After any `.env.local` change, proactively do the
  same fix above (kill server, clear `node_modules/.vite`, restart) rather
  than waiting to see if the user hits a broken page.
- **npm cache on this machine**: the default `~/.npm` cache has root-owned
  files from a prior issue. `npm install` needs
  `npm_config_cache=/Users/shrego/.npm-cache-fix npm install ...` to work
  (already set up; just reuse that pattern for new installs).

## Dev workflow

```
cd ~/gorilla8-dashboard
npm run dev        # http://localhost:5173, hot reload
npm run build       # tsc -b && vite build — always run before calling something done
```

The dev server is typically left running in the background across sessions
(`nohup ... > /tmp/gorilla8-dev.log`). Check `curl -s -o /dev/null -w "%{http_code}" http://localhost:5173` and `tail /tmp/gorilla8-dev.log` before assuming it needs restarting.

Per explicit user preference: **don't loop on opening Chrome/browser tools to
visually verify every change** — it's slow. Prefer `npm run build` (catches
type errors) and reading dev server logs (catches runtime crashes). Only open
the browser if there's a specific visual thing that can't be verified any
other way, or the user asks for it.

## Git & hosting — read before running any git command here

This repo is pushed to Shreyas's **personal** GitHub
(`github.com/Shreyas6543/Gorilla8-planning`), deliberately isolated from his
work laptop's default company GitHub account (`shrego-up`). Do not disturb
that isolation:

- Global git config and `gh` CLI on this machine are the **company** identity
  (`shrego-up` / shreyas@upliance.ai) — left untouched, used everywhere else.
- **This repo only** has a local (not global) git identity: `user.name =
  Shreyas`, `user.email = shreyasm6543@gmail.com`.
- Push/pull uses a dedicated SSH alias, not the default GitHub host:
  `git remote -v` should show `git@github-personal:Shreyas6543/Gorilla8-planning.git`.
  That alias is defined in `~/.ssh/config` (`Host github-personal`) and points
  at `~/.ssh/id_ed25519_personal`, a key that exists only on Shreyas's personal
  GitHub account — never his company one.
- Before any push, sanity-check with `git remote -v` and
  `git config --local --list | grep user` — both should show the personal
  values above, never the company ones. If they don't, stop and ask.
- Never run `gh auth switch`, `gh auth login` for a new account, or touch
  global git config from within this project — that's exactly the cross-
  contamination this setup was built to avoid.

## Open items / things to follow up on with Shreyas

- Expenses page data is currently blank — Shreyas fills it in via the table UI
  as he gets quotes / places orders, not via chat. Now backed by Supabase
  (cross-device, not tied to one browser), with a `localStorage` fallback if
  Supabase is unreachable — see Architecture above.
- Racing simulator has no equipment/hardware cost modeled yet — only its
  hourly revenue rate (₹350/hr) is in the app. If Shreyas gets a quote for the
  rig itself, that's a capital cost that should probably show up either here
  or on the Expenses page.
- Two suggested expense categories were confirmed and added: Branding &
  Signage (signboard), Safety & Compliance (fire extinguisher). Two others
  were suggested but declined: POS/billing system, civil work (flooring/false
  ceiling/painting). Don't re-add those without being asked again.
- QR scan tracking (see "QR banner scan tracking" above): `qr_scans` is
  live and confirmed working (real test scan landed a row, visible on
  `/qr-scans`). Still open: (1) run the new `qr_actions` and `leads` SQL
  blocks in the Supabase editor, (2) once there's an actual opening date,
  add a countdown to `ComingSoonPage.tsx` (deliberately left out for now —
  don't invent one), (3) once an Instagram/WhatsApp channel exists, add
  "Follow us" buttons to the same page (each its own `qr_actions` row, e.g.
  `action: 'instagram'`) — requester declined both for now, don't add
  without being asked again.
- Two-tier access gate (see above): Shreyas still needs to (1) add
  `VITE_VIEW_PASSCODE` as an env var in the Vercel project dashboard (same
  "Claude can't touch Vercel project settings" situation as every other
  Vercel-side step here) — without it, the gate still works but falls back
  to the default `"gorilla8team"`, which is in this public repo's source
  and therefore not actually secret, (2) share the real value with
  Tushar/Yashwanth along with the `/team` URL, and (3) personally verify in
  an incognito/private window that hitting `/` while logged out actually
  bounces to `/coming-soon` — this was built and type-checks cleanly, but
  this session had no browser-automation tool available to visually confirm
  the redirect itself, only the code path and a successful build.
- ₹100 welcome credit wallet (see above): Shreyas still needs to (1) run the
  updated `leads` block (now with `wallet_token`/`credit_balance`/unique
  `phone`) plus the new `wallet_transactions` block in
  `supabase_new_tables.sql` — these replace the old plain `leads` schema,
  which was never actually run, so this is a clean create, not a migration,
  (2) finish setting up a WhatsApp Business API provider and set
  `WHATSAPP_API_URL`/`WHATSAPP_API_TOKEN`/`WHATSAPP_PHONE_NUMBER_ID`/
  `WHATSAPP_TEMPLATE_NAME` as Vercel env vars — until then, wallet links
  show on-screen instead of arriving over WhatsApp (see "₹100 welcome
  credit wallet" above for why that's a safe fallback, not a broken state),
  (3) if the chosen provider's API shape isn't Meta Cloud API-compatible,
  the `fetch()` call in `api/send-wallet-whatsapp.ts` needs adjusting to
  match, (4) do one real end-to-end test (claim → WhatsApp arrives → open
  `/wallet/<token>` → redeem on `/wallet-admin`) once the provider is live.

### Branding (logo, favicon) — added 2026-11-26

Real brand assets, not placeholders — sourced from Shreyas's asset folder
(`~/Documents/gorilla8`, outside this repo, not something future Claude can
re-read without being pointed at it again). Two files live in
`src/assets/`, both derived (cropped/resized/optimized) from the original
`gorilla8-logo.png` there, not committed at its original ~965KB:

- `src/assets/gorilla8-icon.png` (300×196, ~72KB) — just the gorilla head +
  gaming-headphone, no wordmark. Used small (navbar, ~44px): `PageHeader.tsx`
  (replacing the old generic `SportsEsportsIcon` circle) and
  `TeamAccessPage.tsx`'s header badge.
- `src/assets/gorilla8-logo-full.png` (700×582, ~420KB) — the full lockup
  (gorilla + "GORILLA 8" wordmark + "POOL • PLAY • CHILL" tagline),
  transparent background. Used larger on customer-facing hero moments:
  `ComingSoonPage.tsx` and `WalletPage.tsx` (replacing a generic icon +
  separate "GORILLA 8" `Typography` heading — the image already contains
  the wordmark, don't re-add a redundant text heading next to it).
- `public/favicon.png` (512×512, transparent) and
  `public/apple-touch-icon.png` (180×180, opaque `#0B0D10` background —
  iOS doesn't handle a transparent apple-touch-icon well) — both cropped
  from the same gorilla-head region as `gorilla8-icon.png`, referenced from
  `index.html`. The old generic `favicon.svg` (an unrelated placeholder,
  not a Gorilla8 asset) was deleted.
- The source folder has several other asset categories not yet used
  anywhere in this app (interior/café photos, entrance signage print
  files, a glass-poster design, a QR banner print file) — left alone since
  nothing in this app currently calls for them; revisit if a future page
  needs real venue photography.

## Communication notes

Shreyas communicates by voice/dictation — expect transcription quirks
("cave" → "capacity", "erasing control" → "racing control", "hear" → "hour",
"cloud.md" → "CLAUDE.md", "word repo" → "work repo"). When something is
ambiguous, it's usually worth a quick clarifying question rather than guessing,
especially for financial figures.
