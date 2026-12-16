import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Chip,
  Container,
  Dialog,
  Checkbox,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { BarChart } from "@mui/x-charts/BarChart";
import { PageHeader } from "../components/PageHeader";
import { FoodBillingSection } from "../components/FoodBillingSection";
import { loadRecentOrders, loadOrdersBetween, loadMenuItems, createOrder, type FoodOrder, type MenuItem, type OrderLineItem } from "../lib/foodBilling";
import { MetricCard } from "../components/MetricCard";
import { useAdmin } from "../state/adminAuth";
import { getWalletByPhone, redeemCredit, normalizePhone, type Wallet } from "../lib/qrFunnel";
import { bucketValues, rangeBounds, type ChartRange } from "../lib/qrScans";
import {
  RESOURCES,
  loadActiveSessions,
  loadSessionsBetween,
  loadPendingGroupSessions,
  startSession,
  endSession,
  deleteSession,
  pauseClock,
  resumeClock,
  resumeSession,
  updateSessionStart,
  computeSessionCost,
  type Resource,
  type Session,
} from "../lib/sessions";

// Simplified down from the original 8-chip row (6h/24h/1d/2d/3d/7d/14d/30d)
// after Shreyas found it hard to parse — "visualization wise it's okay but
// understanding wise it's very tough." Three named, unambiguous options
// plus Custom, rather than abbreviations that need mental math.
const HISTORY_PRESETS: { label: string; range: ChartRange }[] = [
  { label: "Today", range: { kind: "days", days: 1 } },
  { label: "Last 7 Days", range: { kind: "days", days: 7 } },
  { label: "Last 30 Days", range: { kind: "days", days: 30 } },
];

// Makes the exact period a range covers visible on screen — e.g. "11 Dec
// 2026" for Today, "5 Dec – 11 Dec 2026" for Last 7 Days — so the numbers
// below never require the viewer to mentally reconstruct the window.
function formatPeriodLabel(range: ChartRange): string {
  const { from, to } = rangeBounds(range);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  return from.toDateString() === to.toDateString() ? fmt(from) : `${fmt(from)} – ${fmt(to)}`;
}

// The "gateway" page Shreyas asked for: pool tables and PS5 stations as
// selectable resources, start a session (PS5 asks player count first,
// since that changes the rate), watch it run live, end it whenever and get
// an exact to-the-minute bill with Happy Hour already factored in.
// Admin-only, same reasoning as WalletAdminPage.tsx: this ends in a real
// money write (redeemCredit) and a session record, not just viewing.
//
// "Clubbed billing" (added 2026-12-11): a customer finishes pool, decides
// to do PS5 next — pool's clock should stop right then (not kept running
// for free, not force-paid alone either), and the two get paid together
// once PS5 is also done. That's a *pause*, not an end: see lib/sessions.ts
// (`paid: false` on endSession) and the "Pending Payment" section below.
// Checkout also supports several SEPARATE wallet redemptions in one bill
// (REDEMPTIONS below is a list, "+ Add redemption"), since a clubbed bill
// might involve more than one customer's wallet.

interface RedemptionRow {
  phone: string;
  wallet: Wallet | "not_found" | null;
  amount: string;
}

// `pausedMs` — excludes any accumulated clock-pause/resume time from the
// DISPLAYED duration, same as computeSessionCost already excludes it from
// the bill. Without this, resuming a session that sat paused for a while
// made the shown elapsed time "jump" by the whole gap (wall-clock
// startedAt-to-now keeps moving even while paused), even though the cost
// stayed correct underneath — confusing on its own.
function formatElapsed(startedAt: string, now: Date, pausedMs = 0): string {
  const ms = Math.max(0, now.getTime() - new Date(startedAt).getTime() - pausedMs);
  const totalMinutes = Math.floor(ms / 60000);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

function resourceLabel(resourceId: string): string {
  return RESOURCES.find((r) => r.id === resourceId)?.label ?? resourceId;
}

function maskPhone(phone: string): string {
  if (phone.length < 4) return phone;
  return `••••••${phone.slice(-4)}`;
}

// Splits one combined discount across several sessions' subtotals,
// proportional to each session's share of the combined bill — so when a
// customer moves from PS5 to pool mid-visit and checks out both together,
// each session's own `amount`/`discount_amount` record still adds up
// correctly instead of dumping the whole discount on just one of them.
// Rounding remainder goes to the last entry so the total matches exactly.
function allocateDiscount(subtotals: number[], totalDiscount: number): number[] {
  if (totalDiscount <= 0 || subtotals.length === 0) return subtotals.map(() => 0);
  const total = subtotals.reduce((a, b) => a + b, 0);
  if (total <= 0) return subtotals.map(() => 0);
  const allocated = subtotals.map((s) => Math.round((s / total) * totalDiscount));
  const diff = totalDiscount - allocated.reduce((a, b) => a + b, 0);
  allocated[allocated.length - 1] += diff;
  return allocated;
}

// For a <input type="datetime-local"> value — local time, no timezone
// suffix, minute precision (YYYY-MM-DDTHH:mm).
function toDatetimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function BookingsPage() {
  const { isAdmin } = useAdmin();
  const [sessionsByResource, setSessionsByResource] = useState<Record<string, Session>>({});
  const [now, setNow] = useState(new Date());
  const [startDialog, setStartDialog] = useState<Resource | null>(null);
  const [startPlayers, setStartPlayers] = useState(1);
  const [startAt, setStartAt] = useState("");
  const [joinGroupId, setJoinGroupId] = useState<number | null>(null);
  // An array, not a single session — "combine with other active sessions"
  // (e.g. someone moves from PS5 to pool mid-visit) adds more entries here,
  // all billed and redeemed against together as one checkout. Entries can
  // be a mix of still-active sessions and already-paused ones (a pending
  // group's members) — see effectiveEndedAt().
  const [endDialog, setEndDialog] = useState<{ resource: Resource; session: Session }[] | null>(null);
  const [endAt, setEndAt] = useState("");
  // Manual "bill the whole thing at Happy Hour rate" override, per
  // resource — only offered for entries actually being ended/paused RIGHT
  // NOW (an already-paused entry's bill was locked in when it was paused;
  // see endSubtotals below).
  const [forceHappyHourIds, setForceHappyHourIds] = useState<Set<string>>(new Set());
  // Per-resource start-time corrections at checkout — "we don't know when
  // the session started... I need that information to be shown there and
  // also edit information there" per Shreyas. Only offered for entries
  // still being ended right now (same scoping as the Happy Hour override);
  // a paused entry's start time is already locked into its stored bill.
  const [startEdits, setStartEdits] = useState<Record<string, string>>({});
  // Which entries currently have the start-time field open — "it should
  // not be easily editable... there should be an edit button there" per
  // Shreyas. Read-only text + an Edit button by default.
  const [editingStartIds, setEditingStartIds] = useState<Set<string>>(new Set());
  const [redemptions, setRedemptions] = useState<RedemptionRow[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pendingSessions, setPendingSessions] = useState<Session[]>([]);
  const [deleteConfirmSession, setDeleteConfirmSession] = useState<Session | null>(null);
  // Pending Payment's per-member popup — "a popup when clicked on it to
  // edit the time and all and a button there to resume that booking" per
  // Shreyas, replacing the old inline Pause/Resume button on each member.
  const [pendingMemberDialog, setPendingMemberDialog] = useState<{ resource: Resource; session: Session } | null>(null);
  const [pendingStartEdit, setPendingStartEdit] = useState("");
  // "Add Food" from inside the checkout dialog — per Shreyas, this stays a
  // SEPARATE linked order (paid on its own), not merged into the session's
  // total/redemption, same as the existing link-to-a-booking feature, just
  // reachable right from checkout instead of the Food Order section.
  const [addFoodDialog, setAddFoodDialog] = useState<{ resource: Resource; session: Session } | null>(null);
  const [foodMenuItems, setFoodMenuItems] = useState<MenuItem[] | null>(null);
  const [foodCart, setFoodCart] = useState<OrderLineItem[]>([]);
  // Every recent food order, so a checkout entry can show "food already
  // linked here: ₹X" — per Shreyas: "if any food order is linked there,
  // show me the full price there... I don't see anything there which
  // makes me confusing saying is it added or not."
  const [allFoodOrders, setAllFoodOrders] = useState<FoodOrder[]>([]);

  // Derived from endAt (editable, defaults to now) rather than a value
  // frozen when the dialog opened — editing the end time recomputes the
  // bill live, same idea as the start-time field. Only applies to entries
  // that are still actually running — a group/pay-later-paused entry
  // already has its own frozen endedAt, which editing the shared field
  // must NOT disturb. A clock-paused-but-not-ended entry (pausedAt set)
  // freezes at the moment it was paused instead, same reasoning as the
  // resource tile's frozen display.
  const endedAtIso = endAt ? new Date(endAt).toISOString() : new Date().toISOString();
  function effectiveEndedAt(session: Session): string {
    return session.endedAt ?? session.pausedAt ?? endedAtIso;
  }
  function effectiveStartedAt(resourceId: string, session: Session): string {
    const edited = startEdits[resourceId];
    return edited ? new Date(edited).toISOString() : session.startedAt;
  }
  // Already-paid/group-paused entries keep their frozen, previously-computed
  // amount — their bill was decided (including any Happy Hour override)
  // when they were paused. Only still-active entries recompute live,
  // respecting whatever's checked in forceHappyHourIds, whatever start
  // time is set right now, and any clock-pause time already accumulated.
  const endSubtotals = (endDialog ?? []).map((e) =>
    e.session.endedAt !== null
      ? (e.session.amount ?? 0)
      : computeSessionCost(
          e.resource.type,
          e.session.players,
          effectiveStartedAt(e.resource.id, e.session),
          effectiveEndedAt(e.session),
          forceHappyHourIds.has(e.resource.id),
          e.session.pausedMs,
        ),
  );
  const combinedSubtotal = endSubtotals.reduce((a, b) => a + b, 0);
  const totalRedeemed = redemptions.reduce((sum, r) => sum + (r.wallet && r.wallet !== "not_found" ? Number(r.amount) || 0 : 0), 0);
  // Other currently-occupied resources, not yet part of this checkout —
  // offered as "also checkout" options inside the dialog.
  const otherActiveEntries = endDialog
    ? Object.entries(sessionsByResource)
        .filter(([resourceId]) => !endDialog.some((e) => e.resource.id === resourceId))
        .map(([, session]) => ({ resource: RESOURCES.find((r) => r.id === session.resourceId)!, session }))
        .filter((e) => e.resource)
    : [];
  // A checkout keeps whatever groupId its members already carry (joining a
  // pending group), or — if it's a fresh ad-hoc combination of 2+ sessions
  // with no group yet — mints one by reusing the first session's own id.
  const checkoutGroupId = endDialog
    ? (endDialog.find((e) => e.session.groupId)?.session.groupId ?? (endDialog.length > 1 ? endDialog[0].session.id : null))
    : null;

  // Every session that's part of a not-yet-paid group — paused members
  // (from loadPendingGroupSessions) plus any still-ACTIVE session that was
  // started with "bill together with..." — merged and grouped by groupId
  // for the "Pending Payment" section and the Start dialog's join-chips.
  const pendingGroups = new Map<number, { resource: Resource; session: Session }[]>();
  for (const s of [...pendingSessions, ...Object.values(sessionsByResource).filter((s) => s.groupId)]) {
    if (!s.groupId) continue;
    const resource = RESOURCES.find((r) => r.id === s.resourceId);
    if (!resource) continue;
    const list = pendingGroups.get(s.groupId) ?? [];
    if (!list.some((e) => e.session.id === s.id)) list.push({ resource, session: s });
    pendingGroups.set(s.groupId, list);
  }

  async function refresh() {
    const active = await loadActiveSessions();
    if (!active) {
      setPageError("Couldn't load sessions — the `sessions` table may not be set up in Supabase yet (see CLAUDE.md).");
      return;
    }
    setPageError(null);
    const map: Record<string, Session> = {};
    for (const s of active) map[s.resourceId] = s;
    setSessionsByResource(map);
  }

  async function refreshPending() {
    const pending = await loadPendingGroupSessions();
    if (pending) setPendingSessions(pending);
  }

  async function refreshFoodOrders() {
    const orders = await loadRecentOrders();
    if (orders) setAllFoodOrders(orders);
  }

  useEffect(() => {
    void refresh();
    void refreshPending();
    void refreshFoodOrders();
    const pollId = setInterval(() => {
      void refresh();
      void refreshPending();
    }, 10000);
    const tickId = setInterval(() => setNow(new Date()), 1000);
    return () => {
      clearInterval(pollId);
      clearInterval(tickId);
    };
  }, []);

  function openCheckout(entries: { resource: Resource; session: Session }[]) {
    setEndDialog(entries);
    setEndAt(toDatetimeLocal(new Date()));
    setForceHappyHourIds(new Set());
    setStartEdits({});
    setEditingStartIds(new Set());
    setRedemptions([]);
    setStatus(null);
    void refreshFoodOrders();
  }

  function toggleEditingStart(resourceId: string) {
    setEditingStartIds((prev) => {
      const next = new Set(prev);
      if (next.has(resourceId)) next.delete(resourceId);
      else next.add(resourceId);
      return next;
    });
  }

  function toggleForceHappyHour(resourceId: string) {
    setForceHappyHourIds((prev) => {
      const next = new Set(prev);
      if (next.has(resourceId)) next.delete(resourceId);
      else next.add(resourceId);
      return next;
    });
  }

  function handleResourceClick(resource: Resource) {
    const active = sessionsByResource[resource.id];
    if (active) {
      openCheckout([{ resource, session: active }]);
      return;
    }
    setStartPlayers(1);
    setStartAt(toDatetimeLocal(new Date()));
    setJoinGroupId(null);
    setStartDialog(resource);
  }

  function handleAddToCheckout(entry: { resource: Resource; session: Session }) {
    setEndDialog((prev) => (prev ? [...prev, entry] : [entry]));
  }

  function handleRemoveFromCheckout(resourceId: string) {
    setEndDialog((prev) => {
      if (!prev || prev.length <= 1) return prev; // always keep at least one
      return prev.filter((e) => e.resource.id !== resourceId);
    });
  }

  // Reactivates a group/pay-later-paused entry right from the checkout
  // dialog — the customer came back to continue THIS booking instead of
  // paying it out now. Pulls it out of the current checkout (it's active
  // again, not being finalized) rather than just removing it from view.
  async function handleResumeEntry(session: Session) {
    setBusy(true);
    const ok = await resumeSession(session.id);
    setBusy(false);
    if (!ok) {
      setStatus("Couldn't resume that session — try again.");
      return;
    }
    setEndDialog((prev) => {
      if (!prev) return prev;
      const next = prev.filter((e) => e.session.id !== session.id);
      return next.length > 0 ? next : null;
    });
    void refresh();
    void refreshPending();
  }

  function addRedemptionRow() {
    setRedemptions((prev) => [...prev, { phone: "", wallet: null, amount: "" }]);
  }

  function updateRedemptionRow(index: number, patch: Partial<RedemptionRow>) {
    setRedemptions((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function removeRedemptionRow(index: number) {
    setRedemptions((prev) => prev.filter((_, i) => i !== index));
  }

  async function lookupRedemptionRow(index: number) {
    const row = redemptions[index];
    if (!row) return;
    setBusy(true);
    const found = await getWalletByPhone(row.phone);
    setBusy(false);
    if (!found) {
      updateRedemptionRow(index, { wallet: "not_found", amount: "" });
      return;
    }
    const othersRedeemed = redemptions.reduce(
      (sum, r, i) => sum + (i !== index && r.wallet && r.wallet !== "not_found" ? Number(r.amount) || 0 : 0),
      0,
    );
    const remaining = Math.max(0, combinedSubtotal - othersRedeemed);
    const cap = Math.min(found.creditBalance, remaining);
    updateRedemptionRow(index, { wallet: found, amount: String(cap) });
  }

  async function handleStart(resource: Resource, players: number | null) {
    setBusy(true);
    // startAt is a local datetime-local string (no timezone) — new Date()
    // parses that as local time, same as the input itself displays.
    const startedAtIso = startAt ? new Date(startAt).toISOString() : undefined;
    const created = await startSession(resource.id, resource.type, players, startedAtIso, joinGroupId ?? undefined);
    setBusy(false);
    setStartDialog(null);
    setJoinGroupId(null);
    if (created) {
      setSessionsByResource((prev) => ({ ...prev, [resource.id]: created }));
      setPageError(null);
      void refreshPending();
    } else {
      setPageError("Couldn't start the session — the `sessions` table may not be set up in Supabase yet (see CLAUDE.md).");
    }
  }

  // Closes out the dialog's sessions, optionally as "paid" (real checkout)
  // or not (pause — stop the clock, defer payment, keep the group alive so
  // a later session can join it). Shared by handleConfirmEnd and
  // handlePause so the close-and-cleanup bookkeeping only lives once.
  async function closeOutDialog(discountAmount: number, discountReason: string | null, redeemedPhone: string | null, paid: boolean) {
    if (!endDialog || endDialog.length === 0) return;
    setBusy(true);
    const discountShares = allocateDiscount(endSubtotals, discountAmount);
    // Pausing with no group yet still needs one minted (so a session
    // started later has something to join); paying just uses whatever
    // group — if any — the members already carry.
    const groupId = checkoutGroupId ?? (paid ? null : endDialog[0].session.id);
    const results = await Promise.all(
      endDialog.map((e, i) =>
        endSession({
          sessionId: e.session.id,
          subtotal: endSubtotals[i],
          discountAmount: discountShares[i],
          discountReason,
          phone: redeemedPhone,
          endedAt: effectiveEndedAt(e.session),
          // Already-paused entries keep whatever start time they already
          // have — only a still-active entry's start time can be corrected
          // in this dialog.
          startedAt: e.session.endedAt !== null ? undefined : effectiveStartedAt(e.resource.id, e.session),
          groupId,
          paid,
        }),
      ),
    );
    setBusy(false);

    const failedCount = results.filter((ok) => !ok).length;
    if (failedCount > 0) {
      setStatus(
        discountAmount > 0
          ? `Discount applied, but ${failedCount} of ${results.length} session(s) failed to close — try again (don't redeem twice).`
          : `${failedCount} of ${results.length} session(s) failed to close — try again.`,
      );
      // Only drop the ones that actually closed — leave failed ones in the
      // active list so they're still reachable to retry.
      setSessionsByResource((prev) => {
        const next = { ...prev };
        endDialog.forEach((e, i) => {
          if (results[i]) delete next[e.resource.id];
        });
        return next;
      });
      void refreshPending();
      return;
    }

    setSessionsByResource((prev) => {
      const next = { ...prev };
      endDialog.forEach((e) => delete next[e.resource.id]);
      return next;
    });
    setEndDialog(null);
    void refreshPending();
  }

  // Stop the clock, defer payment entirely — no discount, nothing redeemed
  // yet. "Confirm & Pay" below is the only place money actually moves.
  // NOT the same as the clock pause/resume below — this one ends the
  // session (frees the resource) for a deferred combined bill; that one
  // keeps the resource reserved and just stops time from accruing.
  async function handlePause() {
    setStatus(null);
    await closeOutDialog(0, null, null, false);
  }

  // Literal clock pause/resume on a resource tile — "pause the particular
  // session and resume it later" per Shreyas. The resource stays reserved
  // the whole time; this toggle never touches sessionsByResource's
  // membership, just the one session's pausedAt/pausedMs.
  async function handleToggleClock(session: Session) {
    setBusy(true);
    const ok = session.pausedAt ? await resumeClock(session.id) : await pauseClock(session.id);
    setBusy(false);
    if (ok) {
      // Both — a running group-tagged session can appear via either
      // loadActiveSessions() or loadPendingGroupSessions() (its paid_at is
      // null either way), and pendingGroups' de-dup keeps whichever copy
      // it sees first, so a stale one left over in pendingSessions would
      // otherwise hide this update.
      void refresh();
      void refreshPending();
    } else {
      setPageError("Couldn't update the session's clock — try again.");
    }
  }

  function openPendingMemberDialog(entry: { resource: Resource; session: Session }) {
    setPendingMemberDialog(entry);
    setPendingStartEdit(toDatetimeLocal(new Date(entry.session.startedAt)));
  }

  async function handleSavePendingStart() {
    if (!pendingMemberDialog || !pendingStartEdit) return;
    setBusy(true);
    const ok = await updateSessionStart(pendingMemberDialog.session.id, new Date(pendingStartEdit).toISOString());
    setBusy(false);
    if (ok) {
      void refresh();
      void refreshPending();
      setPendingMemberDialog(null);
    } else {
      setPageError("Couldn't update the start time — try again.");
    }
  }

  async function handlePendingToggleClock() {
    if (!pendingMemberDialog) return;
    await handleToggleClock(pendingMemberDialog.session);
    setPendingMemberDialog(null);
  }

  function openAddFoodDialog(entry: { resource: Resource; session: Session }) {
    setAddFoodDialog(entry);
    setFoodCart([]);
    if (foodMenuItems === null) void loadMenuItems().then(setFoodMenuItems);
  }

  function addToFoodCart(item: MenuItem) {
    setFoodCart((prev) => {
      const existing = prev.find((l) => l.name === item.name && l.unitPrice === item.price);
      if (existing) return prev.map((l) => (l === existing ? { ...l, quantity: l.quantity + 1 } : l));
      return [...prev, { name: item.name, unitPrice: item.price, unitBuyPrice: item.buyPrice, quantity: 1 }];
    });
  }

  function updateFoodCartLine(index: number, patch: Partial<OrderLineItem>) {
    setFoodCart((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  function removeFoodCartLine(index: number) {
    setFoodCart((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSaveFoodOrder() {
    if (!addFoodDialog || foodCart.length === 0) return;
    setBusy(true);
    const created = await createOrder(foodCart, {
      linkedSessionId: addFoodDialog.session.id,
      occurredAt: addFoodDialog.session.startedAt,
    });
    setBusy(false);
    if (created) {
      setFoodCart([]);
      void refreshFoodOrders();
      // Stay open (don't close) — "I don't see anything there which makes
      // me confusing saying is it added or not": the now-visible linked
      // orders list below is the confirmation that it saved.
    } else {
      setStatus("Couldn't save that food order — try again.");
    }
  }

  // Permanently removes a session row regardless of its state (still
  // active, paused/unpaid, or already paid) — per Shreyas: "give me a
  // option to delete the session... when it's already billed also when
  // it's paused also." Reachable from the checkout dialog (per entry) and
  // from Booking History (any past session).
  async function handleDeleteSession() {
    if (!deleteConfirmSession) return;
    const id = deleteConfirmSession.id;
    setBusy(true);
    const ok = await deleteSession(id);
    setBusy(false);
    setDeleteConfirmSession(null);
    if (!ok) {
      setStatus("Couldn't delete that session — try again.");
      return;
    }
    setSessionsByResource((prev) => {
      const next = { ...prev };
      for (const [resourceId, s] of Object.entries(next)) {
        if (s.id === id) delete next[resourceId];
      }
      return next;
    });
    setEndDialog((prev) => {
      if (!prev) return prev;
      const next = prev.filter((e) => e.session.id !== id);
      return next.length > 0 ? next : null;
    });
    void refresh();
    void refreshPending();
  }

  async function handleConfirmEnd() {
    if (!endDialog || endDialog.length === 0) return;
    setStatus(null);

    const activeRows = redemptions
      .map((r, i) => ({ ...r, amountNum: Number(r.amount) || 0, index: i }))
      .filter((r) => r.wallet && r.wallet !== "not_found" && r.amountNum > 0);

    if (totalRedeemed > combinedSubtotal) {
      setStatus("Total redeemed can't be more than the bill.");
      return;
    }
    for (const r of activeRows) {
      const w = r.wallet as Wallet;
      if (r.amountNum > w.creditBalance) {
        setStatus(`${w.phone}: that's more than their remaining balance.`);
        return;
      }
    }

    setBusy(true);
    const label = endDialog.map((e) => e.resource.label).join(" + ");
    for (const r of activeRows) {
      const w = r.wallet as Wallet;
      const result = await redeemCredit(w.phone, r.amountNum, `Session discount — ${label}`);
      if (!result.ok) {
        setBusy(false);
        setStatus(
          `Couldn't redeem ₹${r.amountNum} from ${w.phone} — stopped there. Any redemptions above this row already went through and were NOT reversed.`,
        );
        return;
      }
    }
    setBusy(false);

    const discountAmount = activeRows.reduce((sum, r) => sum + r.amountNum, 0);
    const discountReason =
      activeRows.length > 0 ? `Wallet redemption — ${activeRows.map((r) => `${(r.wallet as Wallet).phone} ₹${r.amountNum}`).join(", ")}` : null;
    const redeemedPhone = activeRows.length === 1 ? normalizePhone((activeRows[0].wallet as Wallet).phone) : null;

    await closeOutDialog(discountAmount, discountReason, redeemedPhone, true);
  }

  if (!isAdmin) {
    return (
      <Box sx={{ minHeight: "100vh", bgcolor: "background.default", pb: 8 }}>
        <Container maxWidth="md" sx={{ pt: { xs: 4, md: 6 } }}>
          <PageHeader subtitle="Start and end pool table / PS5 sessions, with Happy Hour billing and wallet redemption at checkout." />
          <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Managing bookings requires admin mode (tap the logo 5 times, or unlock at /team) — this ends in a real
              money write, same as Wallet Admin.
            </Typography>
          </Paper>
        </Container>
      </Box>
    );
  }

  const poolResources = RESOURCES.filter((r) => r.type === "pool");
  const ps5Resources = RESOURCES.filter((r) => r.type === "ps5");

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", pb: 8 }}>
      <Container maxWidth="md" sx={{ pt: { xs: 4, md: 6 } }}>
        <PageHeader subtitle="Start and end pool table / PS5 sessions, with Happy Hour billing and wallet redemption at checkout." />

        {pageError && (
          <Paper elevation={0} sx={{ p: 2, borderRadius: 3, mb: 3, border: "1px solid rgba(255,107,107,0.3)" }}>
            <Typography variant="body2" sx={{ color: "#FF6B6B" }}>
              {pageError}
            </Typography>
          </Paper>
        )}

        <Stack spacing={4}>
          <ResourceGroup
            title="Pool Tables"
            resources={poolResources}
            sessionsByResource={sessionsByResource}
            now={now}
            onClick={handleResourceClick}
            onToggleClock={handleToggleClock}
          />
          <ResourceGroup
            title="PS5 Stations"
            resources={ps5Resources}
            sessionsByResource={sessionsByResource}
            now={now}
            onClick={handleResourceClick}
            onToggleClock={handleToggleClock}
          />

          {pendingGroups.size > 0 && (
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
                Pending Payment
              </Typography>
              <Stack spacing={1.5}>
                {[...pendingGroups.entries()].map(([groupId, members]) => {
                  // Group/pay-later-paused members use their already-locked-in
                  // amount (set when paused, including any Happy Hour override
                  // chosen then) — only a still-active member recomputes
                  // live, freezing at pausedAt (and excluding pausedMs) if
                  // it's currently clock-paused too.
                  const subtotal = members.reduce(
                    (sum, m) =>
                      sum +
                      (m.session.endedAt !== null
                        ? (m.session.amount ?? 0)
                        : computeSessionCost(
                            m.resource.type,
                            m.session.players,
                            m.session.startedAt,
                            (m.session.pausedAt ? new Date(m.session.pausedAt) : now).toISOString(),
                            false,
                            m.session.pausedMs,
                          )),
                    0,
                  );
                  return (
                    <Paper key={groupId} elevation={0} sx={{ p: 2, borderRadius: 3, border: "1px solid rgba(242,199,68,0.3)" }}>
                      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1, mb: 1 }}>
                        <Typography sx={{ fontWeight: 700 }}>{members.map((m) => m.resource.label).join(" + ")} · ₹{subtotal}</Typography>
                        <Button variant="contained" size="small" sx={{ color: "#04140a" }} onClick={() => openCheckout(members)}>
                          Checkout
                        </Button>
                      </Stack>
                      <Stack spacing={0.75}>
                        {members.map((m) => {
                          const stillRunning = m.session.endedAt === null;
                          const clockPaused = Boolean(m.session.pausedAt);
                          return (
                            <Stack
                              key={m.resource.id}
                              direction="row"
                              onClick={() => stillRunning && openPendingMemberDialog(m)}
                              sx={{
                                justifyContent: "space-between",
                                alignItems: "center",
                                cursor: stillRunning ? "pointer" : "default",
                                borderRadius: 1.5,
                                px: 0.75,
                                py: 0.25,
                                "&:hover": stillRunning ? { bgcolor: "rgba(255,255,255,0.04)" } : undefined,
                              }}
                            >
                              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                                {m.resource.label} ·{" "}
                                {!stillRunning ? "Paused (pending payment)" : clockPaused ? "Clock paused" : "Running"}
                              </Typography>
                              {/* Only a still-running member has a clock to
                                  pause/resume/correct — a group/pay-later-paused
                                  one's bill is already locked in. */}
                              {stillRunning && (
                                <Typography variant="caption" sx={{ color: "#3DB2FF" }}>
                                  Edit
                                </Typography>
                              )}
                            </Stack>
                          );
                        })}
                      </Stack>
                    </Paper>
                  );
                })}
              </Stack>
            </Box>
          )}

          <FoodBillingSection />

          <BookingHistory onDeleteSession={setDeleteConfirmSession} />
        </Stack>
      </Container>

      {/* Start session — PS5 asks player count too; both ask a start time
          (defaults to now, editable for a session that actually started
          earlier and nobody hit "Start" yet). */}
      <Dialog open={Boolean(startDialog)} onClose={() => setStartDialog(null)} fullWidth maxWidth="xs">
        <DialogTitle>Start {startDialog?.label}</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5}>
            {startDialog?.type === "ps5" && (
              <Box>
                <Typography variant="body2" sx={{ color: "text.secondary", mb: 1 }}>
                  How many players?
                </Typography>
                <Stack direction="row" spacing={1}>
                  {[1, 2, 3, 4].map((n) => (
                    <Chip
                      key={n}
                      label={n}
                      clickable
                      onClick={() => setStartPlayers(n)}
                      color={startPlayers === n ? "primary" : "default"}
                      sx={startPlayers === n ? { color: "#04140a" } : undefined}
                    />
                  ))}
                </Stack>
              </Box>
            )}
            <TextField
              type="datetime-local"
              size="small"
              label="Start time"
              value={startAt}
              onChange={(e) => setStartAt(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            {pendingGroups.size > 0 && (
              <Box>
                <Typography variant="body2" sx={{ color: "text.secondary", mb: 1 }}>
                  Bill together with a pending group? (optional — e.g. same customer moving from pool to this)
                </Typography>
                <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
                  {[...pendingGroups.entries()].map(([groupId, members]) => (
                    <Chip
                      key={groupId}
                      label={members.map((m) => m.resource.label).join(" + ")}
                      clickable
                      size="small"
                      variant={joinGroupId === groupId ? "filled" : "outlined"}
                      color={joinGroupId === groupId ? "primary" : "default"}
                      sx={joinGroupId === groupId ? { color: "#04140a" } : undefined}
                      onClick={() => setJoinGroupId(joinGroupId === groupId ? null : groupId)}
                    />
                  ))}
                </Stack>
              </Box>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStartDialog(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={busy}
            sx={{ color: "#04140a" }}
            onClick={() => startDialog && handleStart(startDialog, startDialog.type === "ps5" ? startPlayers : null)}
          >
            Start Session
          </Button>
        </DialogActions>
      </Dialog>

      {/* End session / checkout — can combine several active sessions into
          one bill + one redemption, e.g. someone moves from PS5 to pool
          mid-visit instead of being forced through two separate checkouts. */}
      <Dialog open={Boolean(endDialog)} onClose={() => setEndDialog(null)} fullWidth maxWidth="xs">
        <DialogTitle>{endDialog ? `Checkout: ${endDialog.map((e) => e.resource.label).join(" + ")}` : ""}</DialogTitle>
        <DialogContent>
          {endDialog && (
            <Stack spacing={2}>
              <TextField
                type="datetime-local"
                size="small"
                label="End time"
                value={endAt}
                onChange={(e) => setEndAt(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />

              <Stack spacing={1}>
                {endDialog.map((e, i) => (
                  <Box key={e.resource.id}>
                    <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                      <Box sx={{ flex: 1 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          {e.resource.label}
                          {e.session.players ? ` · ${e.session.players}p` : ""}
                          {e.session.endedAt && (
                            <Typography component="span" variant="caption" sx={{ color: "#F2C744", ml: 0.75 }}>
                              (paused)
                            </Typography>
                          )}
                        </Typography>

                        {/* Start time: read-only by default, only opens into an
                            editable field via the Edit button — not directly
                            editable, so it can't be bumped by an accidental
                            click. Only offered for an entry still being ended
                            right now; an already-paused one's start time (and
                            bill) was locked in when it was paused. */}
                        {editingStartIds.has(e.resource.id) ? (
                          <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 0.5, mb: 0.25 }}>
                            <TextField
                              type="datetime-local"
                              size="small"
                              label="Start time"
                              value={startEdits[e.resource.id] ?? toDatetimeLocal(new Date(e.session.startedAt))}
                              onChange={(ev) => setStartEdits((prev) => ({ ...prev, [e.resource.id]: ev.target.value }))}
                              slotProps={{ inputLabel: { shrink: true } }}
                            />
                            <Button size="small" onClick={() => toggleEditingStart(e.resource.id)} sx={{ minWidth: 0 }}>
                              Done
                            </Button>
                          </Stack>
                        ) : (
                          <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                            <Typography variant="caption" sx={{ color: "text.secondary" }}>
                              Started{" "}
                              {new Date(effectiveStartedAt(e.resource.id, e.session)).toLocaleString("en-IN", {
                                day: "numeric",
                                month: "short",
                                hour: "numeric",
                                minute: "2-digit",
                              })}
                            </Typography>
                            {!e.session.endedAt && (
                              <Button
                                size="small"
                                onClick={() => toggleEditingStart(e.resource.id)}
                                sx={{ color: "#3DB2FF", minWidth: 0, p: 0, fontSize: "0.72rem" }}
                              >
                                Edit
                              </Button>
                            )}
                          </Stack>
                        )}

                        <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                          {formatElapsed(effectiveStartedAt(e.resource.id, e.session), new Date(effectiveEndedAt(e.session)), e.session.pausedMs)} · ₹
                          {endSubtotals[i]}
                        </Typography>
                        {(() => {
                          const linkedFood = allFoodOrders.filter((o) => o.linkedSessionId === e.session.id);
                          if (linkedFood.length === 0) return null;
                          const linkedFoodTotal = linkedFood.reduce((sum, o) => sum + o.total, 0);
                          const itemsSummary = linkedFood
                            .flatMap((o) => o.items)
                            .map((it) => `${it.name}${it.quantity > 1 ? ` ×${it.quantity}` : ""}`)
                            .join(", ");
                          return (
                            <Typography variant="caption" sx={{ color: "#F2C744", display: "block" }}>
                              🍔 Food linked: {itemsSummary} · ₹{linkedFoodTotal} (paid separately)
                            </Typography>
                          );
                        })()}
                      </Box>
                      <Stack direction="row" spacing={0.5}>
                        {endDialog.length > 1 && (
                          <Button size="small" onClick={() => handleRemoveFromCheckout(e.resource.id)} sx={{ color: "text.secondary", minWidth: 0 }}>
                            Remove
                          </Button>
                        )}
                        {/* A group/pay-later-paused entry (ended_at set) can
                            be reactivated instead of finalized — the
                            customer came back to keep playing. */}
                        {e.session.endedAt !== null && (
                          <Button size="small" onClick={() => handleResumeEntry(e.session)} disabled={busy} sx={{ color: "#39FF88", minWidth: 0 }}>
                            Resume
                          </Button>
                        )}
                        {/* Adds a food order linked to this booking without
                            touching this checkout's own total/redemption —
                            the food order still pays for itself separately. */}
                        <Button size="small" onClick={() => openAddFoodDialog(e)} sx={{ color: "#F2C744", minWidth: 0 }}>
                          Add Food
                        </Button>
                        <Button size="small" onClick={() => setDeleteConfirmSession(e.session)} sx={{ color: "#FF6B6B", minWidth: 0 }}>
                          Delete
                        </Button>
                      </Stack>
                    </Stack>
                    {!e.session.endedAt && (
                      <FormControlLabel
                        sx={{ ml: 0, display: "block" }}
                        control={
                          <Checkbox
                            size="small"
                            checked={forceHappyHourIds.has(e.resource.id)}
                            onChange={() => toggleForceHappyHour(e.resource.id)}
                          />
                        }
                        label={<Typography variant="caption">Bill at Happy Hour rate (whole session)</Typography>}
                      />
                    )}
                  </Box>
                ))}
              </Stack>

              {otherActiveEntries.length > 0 && (
                <Box>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    Also checkout together:
                  </Typography>
                  <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1, mt: 0.5 }}>
                    {otherActiveEntries.map((e) => (
                      <Chip
                        key={e.resource.id}
                        label={e.resource.label}
                        clickable
                        size="small"
                        variant="outlined"
                        onClick={() => handleAddToCheckout(e)}
                      />
                    ))}
                  </Stack>
                </Box>
              )}

              <Box>
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  Total
                </Typography>
                <Typography variant="h5" sx={{ fontWeight: 800, mt: 0.5 }}>
                  ₹{combinedSubtotal}
                </Typography>
              </Box>

              <Box>
                <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Redemptions
                  </Typography>
                  <Button size="small" onClick={addRedemptionRow} sx={{ minWidth: 0 }}>
                    + Add redemption
                  </Button>
                </Stack>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mb: 1 }}>
                  Can't be combined with Happy Hour pricing — only redeem against sessions billed at regular rates.
                </Typography>

                {redemptions.length === 0 && (
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    No discount yet — add a redemption if a customer wants to use wallet credit. A clubbed bill can
                    have more than one, e.g. two friends each redeeming from their own wallet.
                  </Typography>
                )}

                <Stack spacing={1.5}>
                  {redemptions.map((row, i) => (
                    <Paper key={i} elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: "rgba(255,255,255,0.03)" }}>
                      <Stack spacing={1}>
                        <Stack direction="row" spacing={1}>
                          <TextField
                            fullWidth
                            size="small"
                            type="tel"
                            placeholder="10-digit mobile number"
                            value={row.phone}
                            onChange={(e) => updateRedemptionRow(i, { phone: e.target.value, wallet: null })}
                          />
                          <Button variant="outlined" size="small" onClick={() => lookupRedemptionRow(i)} disabled={busy}>
                            Look up
                          </Button>
                          <Button size="small" onClick={() => removeRedemptionRow(i)} sx={{ color: "text.secondary", minWidth: 0 }}>
                            ✕
                          </Button>
                        </Stack>

                        {row.wallet === "not_found" && (
                          <Typography variant="body2" sx={{ color: "#FF6B6B" }}>
                            No wallet found for that number.
                          </Typography>
                        )}

                        {row.wallet && row.wallet !== "not_found" && (
                          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                            <Typography variant="body2" sx={{ color: "text.secondary" }}>
                              Balance: ₹{row.wallet.creditBalance}
                            </Typography>
                            <TextField
                              size="small"
                              type="number"
                              label="Amount"
                              value={row.amount}
                              onChange={(e) => updateRedemptionRow(i, { amount: e.target.value })}
                            />
                          </Stack>
                        )}
                      </Stack>
                    </Paper>
                  ))}
                </Stack>

                {totalRedeemed > 0 && (
                  <Typography variant="body2" sx={{ color: "#F2C744", mt: 1 }}>
                    Total redeemed: ₹{totalRedeemed} of ₹{combinedSubtotal}
                  </Typography>
                )}
              </Box>

              {status && (
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  {status}
                </Typography>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEndDialog(null)}>Cancel</Button>
          <Button variant="outlined" disabled={busy} onClick={handlePause}>
            Pause (pay later)
          </Button>
          <Button variant="contained" disabled={busy} sx={{ color: "#04140a" }} onClick={handleConfirmEnd}>
            Confirm & Pay
          </Button>
        </DialogActions>
      </Dialog>

      {/* Pending Payment's per-member popup — edit the start time and/or
          pause/resume the clock, without opening the full checkout dialog. */}
      <Dialog open={Boolean(pendingMemberDialog)} onClose={() => setPendingMemberDialog(null)} fullWidth maxWidth="xs">
        <DialogTitle>{pendingMemberDialog?.resource.label}</DialogTitle>
        <DialogContent>
          {pendingMemberDialog && (
            <Stack spacing={2}>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                {pendingMemberDialog.session.pausedAt ? "Clock paused" : "Running"}
              </Typography>
              <TextField
                type="datetime-local"
                size="small"
                label="Start time"
                value={pendingStartEdit}
                onChange={(e) => setPendingStartEdit(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
              <Button variant="outlined" onClick={handleSavePendingStart} disabled={busy}>
                Save start time
              </Button>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingMemberDialog(null)}>Cancel</Button>
          <Button variant="contained" sx={{ color: "#04140a" }} onClick={handlePendingToggleClock} disabled={busy}>
            {pendingMemberDialog?.session.pausedAt ? "Resume" : "Pause"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Add Food — reachable from the checkout dialog's "Add Food" button.
          Always linked to that session; stays its own order, paid on its
          own, never touches this checkout's total/redemption. */}
      <Dialog open={Boolean(addFoodDialog)} onClose={() => setAddFoodDialog(null)} fullWidth maxWidth="xs">
        <DialogTitle>Add Food — {addFoodDialog?.resource.label}</DialogTitle>
        <DialogContent>
          {addFoodDialog &&
            (() => {
              const linkedFood = allFoodOrders.filter((o) => o.linkedSessionId === addFoodDialog.session.id);
              if (linkedFood.length === 0) return null;
              const linkedFoodTotal = linkedFood.reduce((sum, o) => sum + o.total, 0);
              return (
                <Box sx={{ mb: 2, p: 1.5, borderRadius: 2, bgcolor: "rgba(242,199,68,0.08)" }}>
                  <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
                    Already linked to this booking:
                  </Typography>
                  <Stack spacing={0.5}>
                    {linkedFood.map((o) => (
                      <Typography key={o.id} variant="body2" sx={{ color: "text.secondary" }}>
                        {o.items.map((it) => `${it.name}${it.quantity > 1 ? ` ×${it.quantity}` : ""}`).join(", ")} · ₹{o.total}
                      </Typography>
                    ))}
                  </Stack>
                  <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.5, color: "#F2C744" }}>
                    Total so far: ₹{linkedFoodTotal}
                  </Typography>
                </Box>
              );
            })()}
          {foodMenuItems === null ? (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Loading menu…
            </Typography>
          ) : foodMenuItems.length === 0 ? (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              No menu items yet — add some on the Food Billing page.
            </Typography>
          ) : (
            <Stack spacing={2}>
              <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
                {foodMenuItems.map((item) => (
                  <Chip
                    key={item.id}
                    label={`${item.name} · ₹${item.price}`}
                    clickable
                    onClick={() => addToFoodCart(item)}
                    sx={{ bgcolor: "rgba(242,199,68,0.08)", border: "1px solid rgba(242,199,68,0.25)" }}
                  />
                ))}
              </Stack>

              {foodCart.length === 0 ? (
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  Tap items above to add them to this food order.
                </Typography>
              ) : (
                <Stack spacing={1.5}>
                  {foodCart.map((line, i) => (
                    <Stack key={i} direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <Typography variant="body2" sx={{ flex: 1, fontWeight: 600 }}>
                        {line.name}
                      </Typography>
                      <Button size="small" onClick={() => updateFoodCartLine(i, { quantity: Math.max(1, line.quantity - 1) })} sx={{ minWidth: 0 }}>
                        −
                      </Button>
                      <Typography variant="body2" sx={{ minWidth: 20, textAlign: "center" }}>
                        {line.quantity}
                      </Typography>
                      <Button size="small" onClick={() => updateFoodCartLine(i, { quantity: line.quantity + 1 })} sx={{ minWidth: 0 }}>
                        +
                      </Button>
                      <TextField
                        size="small"
                        type="number"
                        label="Price"
                        value={line.unitPrice}
                        onChange={(e) => updateFoodCartLine(i, { unitPrice: Number(e.target.value) || 0 })}
                        sx={{ width: 90 }}
                      />
                      <Typography variant="body2" sx={{ fontWeight: 700, minWidth: 60, textAlign: "right" }}>
                        ₹{line.unitPrice * line.quantity}
                      </Typography>
                      <Button size="small" onClick={() => removeFoodCartLine(i)} sx={{ color: "#FF6B6B", minWidth: 0 }}>
                        ✕
                      </Button>
                    </Stack>
                  ))}
                  <Typography sx={{ fontWeight: 800 }}>
                    Total: ₹{foodCart.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0)}
                  </Typography>
                </Stack>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAddFoodDialog(null)}>Cancel</Button>
          <Button variant="contained" sx={{ color: "#04140a" }} onClick={handleSaveFoodOrder} disabled={busy || foodCart.length === 0}>
            Save Food Order
          </Button>
        </DialogActions>
      </Dialog>

      {/* Shared delete confirmation — reachable from the checkout dialog
          (per entry, any state) and from Booking History (any past,
          already-paid session). Permanent; does not reverse a redemption. */}
      <Dialog open={Boolean(deleteConfirmSession)} onClose={() => setDeleteConfirmSession(null)} fullWidth maxWidth="xs">
        <DialogTitle>Delete this session?</DialogTitle>
        <DialogContent>
          {deleteConfirmSession && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {resourceLabel(deleteConfirmSession.resourceId)}
              {deleteConfirmSession.players ? ` · ${deleteConfirmSession.players}p` : ""} ·{" "}
              {new Date(deleteConfirmSession.startedAt).toLocaleString("en-IN")}
              {deleteConfirmSession.amount != null ? ` · ₹${deleteConfirmSession.amount}` : ""}
              <br />
              <br />
              This permanently removes the session record. It does not reverse any wallet redemption already applied
              to it.
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteConfirmSession(null)}>Cancel</Button>
          <Button variant="contained" color="error" disabled={busy} onClick={handleDeleteSession}>
            Delete permanently
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function ResourceGroup({
  title,
  resources,
  sessionsByResource,
  now,
  onClick,
  onToggleClock,
}: {
  title: string;
  resources: Resource[];
  sessionsByResource: Record<string, Session>;
  now: Date;
  onClick: (resource: Resource) => void;
  onToggleClock: (session: Session) => void;
}) {
  return (
    <Box>
      <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
        {title}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "1fr 1fr 1fr 1fr" }, gap: 1.5 }}>
        {resources.map((resource) => {
          const active = sessionsByResource[resource.id];
          // Clock-paused: frozen at the moment it was paused, not ticking
          // with `now` — same idea as a paused video, not ended, just not
          // accruing cost right now.
          const isClockPaused = Boolean(active?.pausedAt);
          const displayEnd = isClockPaused ? new Date(active!.pausedAt as string) : now;
          return (
            <Paper
              key={resource.id}
              elevation={0}
              onClick={() => onClick(resource)}
              sx={{
                p: 2,
                borderRadius: 3,
                cursor: "pointer",
                border: active
                  ? isClockPaused
                    ? "1px solid rgba(242,199,68,0.5)"
                    : "1px solid rgba(57,255,136,0.5)"
                  : "1px solid rgba(255,255,255,0.08)",
                bgcolor: active ? (isClockPaused ? "rgba(242,199,68,0.08)" : "rgba(57,255,136,0.08)") : "background.paper",
              }}
            >
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                {resource.label}
              </Typography>
              {active ? (
                <>
                  <Chip
                    label={isClockPaused ? "Clock paused" : "In session"}
                    size="small"
                    sx={{
                      mt: 1,
                      mb: 1,
                      fontWeight: 700,
                      bgcolor: isClockPaused ? "#F2C744" : "primary.main",
                      color: "#04140a",
                    }}
                  />
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    {formatElapsed(active.startedAt, displayEnd, active.pausedMs)}
                    {active.players ? ` · ${active.players}p` : ""}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, mb: 1 }}>
                    ₹{computeSessionCost(resource.type, active.players, active.startedAt, displayEnd.toISOString(), false, active.pausedMs)}
                  </Typography>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleClock(active);
                    }}
                    sx={{ minWidth: 0, fontSize: "0.72rem", borderColor: "rgba(255,255,255,0.2)" }}
                  >
                    {isClockPaused ? "Resume" : "Pause"}
                  </Button>
                </>
              ) : (
                <Typography variant="body2" sx={{ color: "text.secondary", mt: 1 }}>
                  Free — tap to start
                </Typography>
              )}
            </Paper>
          );
        })}
      </Box>
    </Box>
  );
}

// "where can I see the booking history from the admin side" — completed
// sessions (`endedAt` set), newest first, plus a few today-scoped totals.
// Active sessions aren't in this list — they're the resource grid above.
function BookingHistory({ onDeleteSession }: { onDeleteSession: (session: Session) => void }) {
  const [range, setRange] = useState<ChartRange>({ kind: "days", days: 1 });
  const [customMode, setCustomMode] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  // "how much sales has happened with the full bill food billing and
  // without the food billing" per Shreyas — off by default (sessions-only,
  // unchanged), checking it adds a second card showing sessions + food
  // combined so both numbers are visible together.
  const [includeFood, setIncludeFood] = useState(false);
  // Queried directly for whatever the selected range actually covers — NOT
  // a flat "most recent N" sessions/orders filtered client-side. That used
  // to silently drop older entries from a longer range (e.g. "Last 30
  // Days") once the tables grew past the old fixed limit. See
  // loadSessionsBetween/loadOrdersBetween in their respective lib files.
  const [sessionsInRange, setSessionsInRange] = useState<Session[]>([]);
  const [foodOrdersInRange, setFoodOrdersInRange] = useState<FoodOrder[]>([]);

  useEffect(() => {
    let cancelled = false;
    const { from, to } = rangeBounds(range);
    async function load() {
      const [sessions, orders] = await Promise.all([loadSessionsBetween(from, to), loadOrdersBetween(from, to)]);
      if (cancelled) return;
      if (sessions) setSessionsInRange(sessions);
      if (orders) setFoodOrdersInRange(orders);
    }
    void load();
    const pollId = setInterval(() => void load(), 20000);
    return () => {
      cancelled = true;
      clearInterval(pollId);
    };
    // Re-fetch when the range SELECTION changes, not on every render — a
    // fresh Date object out of rangeBounds() would otherwise retrigger
    // this every time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(range)]);

  // paidAt, not just endedAt — a paused (clock stopped, payment deferred)
  // session has endedAt set too, and shouldn't show as revenue until its
  // group actually checks out and it's marked paid. Already range-scoped
  // by the query itself, no further date filtering needed here.
  const inRange = sessionsInRange.filter((s) => s.paidAt);
  const rangeRevenue = inRange.reduce((sum, s) => sum + (s.amount ?? 0), 0);
  const rangeDiscounts = inRange.reduce((sum, s) => sum + s.discountAmount, 0);
  const foodRevenue = foodOrdersInRange.reduce((sum, o) => sum + o.total, 0);

  const revenueChartData = bucketValues(
    inRange.map((s) => ({ timestamp: s.startedAt, value: s.amount ?? 0 })),
    range,
  );

  const selectedPresetLabel = !customMode ? HISTORY_PRESETS.find((p) => JSON.stringify(p.range) === JSON.stringify(range))?.label : undefined;

  return (
    <Box>
      <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
        Booking History
      </Typography>

      <ToggleButtonGroup
        exclusive
        size="small"
        value={customMode ? "custom" : selectedPresetLabel}
        onChange={(_, value) => {
          if (!value) return;
          if (value === "custom") {
            setCustomMode(true);
            return;
          }
          const preset = HISTORY_PRESETS.find((p) => p.label === value);
          if (preset) {
            setCustomMode(false);
            setRange(preset.range);
          }
        }}
        sx={{
          mb: 1.5,
          flexWrap: "wrap",
          "& .MuiToggleButton-root": { textTransform: "none", fontWeight: 600 },
          "& .Mui-selected": { color: "#04140a !important", bgcolor: "#39FF88 !important" },
        }}
      >
        {HISTORY_PRESETS.map((p) => (
          <ToggleButton key={p.label} value={p.label}>
            {p.label}
          </ToggleButton>
        ))}
        <ToggleButton value="custom">Custom</ToggleButton>
      </ToggleButtonGroup>

      {customMode && (
        <Stack direction="row" spacing={1.5} sx={{ mb: 1.5 }}>
          <TextField
            type="date"
            size="small"
            label="From"
            value={customFrom}
            onChange={(e) => {
              setCustomFrom(e.target.value);
              if (e.target.value && customTo) setRange({ kind: "custom", from: e.target.value, to: customTo });
            }}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            type="date"
            size="small"
            label="To"
            value={customTo}
            onChange={(e) => {
              setCustomTo(e.target.value);
              if (customFrom && e.target.value) setRange({ kind: "custom", from: customFrom, to: e.target.value });
            }}
            slotProps={{ inputLabel: { shrink: true } }}
          />
        </Stack>
      )}

      <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
        Showing: <strong style={{ color: "#F2C744" }}>{formatPeriodLabel(range)}</strong>
      </Typography>

      <FormControlLabel
        sx={{ mb: 1.5 }}
        control={<Checkbox size="small" checked={includeFood} onChange={(e) => setIncludeFood(e.target.checked)} />}
        label={<Typography variant="body2">Include food billing in totals</Typography>}
      />

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr 1fr", sm: includeFood ? "repeat(4, 1fr)" : "repeat(3, 1fr)" },
          gap: 2,
          mb: 2.5,
        }}
      >
        <MetricCard label="Sessions" value={String(inRange.length)} />
        <MetricCard label="Revenue (sessions only)" value={`₹${rangeRevenue}`} accent="#39FF88" size={includeFood ? "md" : "lg"} />
        {includeFood && (
          <MetricCard label="Revenue (sessions + food)" value={`₹${rangeRevenue + foodRevenue}`} accent="#39FF88" size="lg" />
        )}
        <MetricCard label="Discounts given" value={`₹${rangeDiscounts}`} accent="#F2C744" />
      </Box>

      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
        Revenue by {range.kind === "hours" ? "hour" : "day"}
      </Typography>
      <Box sx={{ width: "100%", height: 220, mb: 2.5 }}>
        <BarChart
          height={220}
          series={[{ data: revenueChartData.map((d) => d.count), label: "Revenue (₹)", color: "#39FF88" }]}
          xAxis={[{ data: revenueChartData.map((d) => d.label), scaleType: "band" }]}
          grid={{ horizontal: true }}
          sx={{
            "& .MuiChartsAxis-tickLabel": { fill: "#9AA4B2" },
            "& .MuiChartsAxis-label": { fill: "#9AA4B2" },
            "& .MuiChartsAxis-line, & .MuiChartsAxis-tick": { stroke: "rgba(255,255,255,0.15)" },
          }}
        />
      </Box>

      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
        Sessions in this period
      </Typography>
      {inRange.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          No completed sessions in this range.
        </Typography>
      ) : (
        <Stack spacing={1}>
          {inRange.map((s) => (
            <Paper
              key={s.id}
              elevation={0}
              onClick={() => onDeleteSession(s)}
              sx={{ p: 1.5, borderRadius: 2.5, cursor: "pointer", "&:hover": { bgcolor: "rgba(255,107,107,0.06)" } }}
            >
              <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", gap: 2 }}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {resourceLabel(s.resourceId)}
                    {s.players ? ` · ${s.players}p` : ""}
                  </Typography>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {new Date(s.startedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    {" · "}
                    {s.endedAt ? formatElapsed(s.startedAt, new Date(s.endedAt), s.pausedMs) : ""}
                    {s.phone ? ` · ${maskPhone(s.phone)}` : ""}
                  </Typography>
                </Box>
                <Box sx={{ textAlign: "right", flexShrink: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    ₹{s.amount ?? 0}
                  </Typography>
                  {s.discountAmount > 0 && (
                    <Typography variant="caption" sx={{ color: "#F2C744" }}>
                      -₹{s.discountAmount} {s.discountReason}
                    </Typography>
                  )}
                </Box>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
    </Box>
  );
}
