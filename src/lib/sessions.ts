import { supabase, isSupabaseConfigured } from "./supabaseClient";
import { POOL_TABLE_COUNT, POOL_RATE_PER_HOUR, PS5_STATION_COUNT, PS5_RATES_BY_PLAYERS, HAPPY_HOUR_DISCOUNT_PCT, discounted } from "../config/pricing";

// Backs BookingsPage.tsx — "start a session on a table/station, end it
// whenever, bill it to the minute" per Shreyas. One `sessions` row per
// occupancy; `endedAt === null` means currently occupied (see the partial
// index in supabase_new_tables.sql).

export type ResourceType = "pool" | "ps5";

export interface Resource {
  id: string; // 'pool-1', 'ps5-3'
  type: ResourceType;
  label: string;
}

export const RESOURCES: Resource[] = [
  ...Array.from({ length: POOL_TABLE_COUNT }, (_, i) => ({
    id: `pool-${i + 1}`,
    type: "pool" as const,
    label: `Pool Table ${i + 1}`,
  })),
  ...Array.from({ length: PS5_STATION_COUNT }, (_, i) => ({
    id: `ps5-${i + 1}`,
    type: "ps5" as const,
    label: `PS5 Station ${i + 1}`,
  })),
];

export interface Session {
  id: number;
  resourceId: string;
  resourceType: ResourceType;
  players: number | null;
  startedAt: string;
  endedAt: string | null;
  amount: number | null;
  discountReason: string | null;
  discountAmount: number;
  phone: string | null;
  // `groupId` links sessions billed together across time — e.g. pool ends
  // (clock paused, payment deferred) then the same customer starts PS5
  // later, tagged to pool's own id as the group. `paidAt` is the real
  // "settled" marker: `endedAt` set but `paidAt` null means the clock has
  // stopped but payment hasn't happened yet (a "paused" session, still
  // waiting to be combined with something else at checkout).
  groupId: number | null;
  paidAt: string | null;
  // A literal clock pause on a RUNNING session — "pause the particular
  // session and resume it later," distinct from the group/paid pause above
  // (that one ends the clock and frees the resource for a deferred
  // combined bill; this one keeps the resource reserved and just stops
  // billing time from accruing). `pausedAt` set = paused right now;
  // `pausedMs` is the cumulative total across every pause/resume cycle,
  // fed into computeSessionCost to exclude paused time from the bill.
  pausedAt: string | null;
  pausedMs: number;
}

function toSession(r: Record<string, unknown>): Session {
  return {
    id: Number(r.id),
    resourceId: typeof r.resource_id === "string" ? r.resource_id : "",
    resourceType: r.resource_type === "ps5" ? "ps5" : "pool",
    players: r.players == null ? null : Number(r.players),
    startedAt: typeof r.started_at === "string" ? r.started_at : new Date(0).toISOString(),
    endedAt: typeof r.ended_at === "string" ? r.ended_at : null,
    amount: r.amount == null ? null : Number(r.amount),
    discountReason: typeof r.discount_reason === "string" ? r.discount_reason : null,
    discountAmount: Number(r.discount_amount) || 0,
    phone: typeof r.phone === "string" ? r.phone : null,
    groupId: r.group_id == null ? null : Number(r.group_id),
    paidAt: typeof r.paid_at === "string" ? r.paid_at : null,
    pausedAt: typeof r.paused_at === "string" ? r.paused_at : null,
    pausedMs: Number(r.paused_ms) || 0,
  };
}

export async function loadActiveSessions(): Promise<Session[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase.from("sessions").select("*").is("ended_at", null);
    if (error) return null;
    return (data ?? []).map(toSession);
  } catch {
    return null;
  }
}

export async function loadRecentSessions(limit = 50): Promise<Session[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from("sessions")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(limit);
    if (error) return null;
    return (data ?? []).map(toSession);
  } catch {
    return null;
  }
}

// Queried directly by date bounds, NOT a flat "most recent N" filtered
// client-side afterward — Booking History's chart/metric cards used to
// source from loadRecentSessions(50), which silently dropped older
// sessions from a longer range (e.g. "Last 30 Days") once the table grew
// past 50 rows total. This always returns everything that actually falls
// in the requested window, regardless of how much history exists overall.
export async function loadSessionsBetween(from: Date, to: Date): Promise<Session[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from("sessions")
      .select("*")
      .gte("started_at", from.toISOString())
      .lte("started_at", to.toISOString())
      .order("started_at", { ascending: false });
    if (error) return null;
    return (data ?? []).map(toSession);
  } catch {
    return null;
  }
}

// Every session that's part of a not-yet-paid group — a paused session
// (ended_at set, paid_at null) waiting for a companion session to join it,
// AND any already-active session someone tagged onto that same group (e.g.
// PS5 started with "add to Pool Table 1's pending bill"). BookingsPage.tsx
// groups these client-side by groupId to render the "Pending Payment"
// list and to seed the combined-checkout dialog.
export async function loadPendingGroupSessions(): Promise<Session[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase.from("sessions").select("*").not("group_id", "is", null).is("paid_at", null);
    if (error) return null;
    return (data ?? []).map(toSession);
  } catch {
    return null;
  }
}

// `startedAt` lets the admin backdate/schedule a session (e.g. a table
// actually started 20 minutes ago and nobody hit "Start" yet) instead of
// always defaulting to the moment the button is clicked — omit it to fall
// back to the table's `now()` default. `groupId` ties this NEW session to
// an existing pending (paused, unpaid) one — "player finishes pool, comes
// back and says I'll do PS5" — so they get billed and redeemed together
// once the whole group checks out, even though they didn't start at the
// same time.
export async function startSession(
  resourceId: string,
  resourceType: ResourceType,
  players: number | null,
  startedAt?: string,
  groupId?: number | null,
): Promise<Session | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from("sessions")
      .insert({
        resource_id: resourceId,
        resource_type: resourceType,
        players,
        ...(startedAt ? { started_at: startedAt } : {}),
        ...(groupId ? { group_id: groupId } : {}),
      })
      .select("*")
      .single();
    if (error || !data) return null;
    return toSession(data);
  } catch {
    return null;
  }
}

// Stops the clock on a RUNNING session without ending it — the resource
// stays reserved, billing just stops accruing until resumeClock(). Only
// meaningful while the session is still active (endedAt null); the UI
// gates this (only offers Pause when !pausedAt && !endedAt).
export async function pauseClock(sessionId: number): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const { error } = await supabase.from("sessions").update({ paused_at: new Date().toISOString() }).eq("id", sessionId);
    return !error;
  } catch {
    return false;
  }
}

// Re-reads the current paused_at rather than trusting a value the caller
// already has, same race-safety reasoning as redeemCredit() in
// qrFunnel.ts — adds the elapsed pause duration onto the cumulative total
// and clears paused_at.
export async function resumeClock(sessionId: number): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const { data: current, error: fetchError } = await supabase
      .from("sessions")
      .select("paused_at, paused_ms")
      .eq("id", sessionId)
      .maybeSingle();
    if (fetchError || !current || typeof current.paused_at !== "string") return false;
    const addedMs = Math.max(0, Date.now() - new Date(current.paused_at).getTime());
    const newPausedMs = (Number(current.paused_ms) || 0) + addedMs;
    const { error } = await supabase.from("sessions").update({ paused_at: null, paused_ms: newPausedMs }).eq("id", sessionId);
    return !error;
  } catch {
    return false;
  }
}

// Reactivates a session that was ended via "Pause (pay later)" (ended_at
// set, paid_at still null — group-paused, waiting for a companion session
// or just sitting in Pending Payment) back into a live, running session —
// "I want an option to pause the particular session and then resume it
// later" per Shreyas, covering the case where the customer comes back to
// continue the SAME booking rather than start a new one. The time it sat
// paused-for-payment is credited into paused_ms, same mechanism as the
// literal clock pause, so the eventual bill still excludes that gap.
export async function resumeSession(sessionId: number): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const { data: current, error: fetchError } = await supabase
      .from("sessions")
      .select("ended_at, paused_ms")
      .eq("id", sessionId)
      .maybeSingle();
    if (fetchError || !current || typeof current.ended_at !== "string") return false;
    const gapMs = Math.max(0, Date.now() - new Date(current.ended_at).getTime());
    const newPausedMs = (Number(current.paused_ms) || 0) + gapMs;
    const { error } = await supabase
      .from("sessions")
      .update({ ended_at: null, amount: null, discount_amount: 0, discount_reason: null, phone: null, paused_ms: newPausedMs })
      .eq("id", sessionId);
    return !error;
  } catch {
    return false;
  }
}

// Corrects a session's start time in isolation — doesn't touch anything
// else (unlike endSession's startedAt override, which only applies when
// closing out the session). Used by the Pending Payment popup's edit-time
// field.
export async function updateSessionStart(sessionId: number, startedAt: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const { error } = await supabase.from("sessions").update({ started_at: startedAt }).eq("id", sessionId);
    return !error;
  } catch {
    return false;
  }
}

function baseRatePerHour(resourceType: ResourceType, players: number | null): number {
  if (resourceType === "pool") return POOL_RATE_PER_HOUR;
  const match = PS5_RATES_BY_PLAYERS.find((r) => r.players === players);
  return match?.rate ?? PS5_RATES_BY_PLAYERS[0].rate;
}

// Happy Hour is Mon–Fri, 12 PM–6 PM — a session can start before it, end
// after it, or sit entirely inside/outside it, so this walks day-by-day
// between start and end and intersects each day's noon-6pm window against
// the session, rather than assuming the whole session is on one side of
// the boundary.
function splitMinutesByHappyHour(start: Date, end: Date): { happyMinutes: number; regularMinutes: number } {
  const totalMs = Math.max(0, end.getTime() - start.getTime());
  let happyMs = 0;

  const dayCursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  while (dayCursor.getTime() <= end.getTime()) {
    const dow = dayCursor.getDay(); // 0 = Sun, 6 = Sat
    if (dow >= 1 && dow <= 5) {
      const hhStart = new Date(dayCursor);
      hhStart.setHours(12, 0, 0, 0);
      const hhEnd = new Date(dayCursor);
      hhEnd.setHours(18, 0, 0, 0);

      const overlapStart = Math.max(start.getTime(), hhStart.getTime());
      const overlapEnd = Math.min(end.getTime(), hhEnd.getTime());
      if (overlapEnd > overlapStart) happyMs += overlapEnd - overlapStart;
    }
    dayCursor.setDate(dayCursor.getDate() + 1);
  }

  const happyMinutes = happyMs / 60000;
  const regularMinutes = totalMs / 60000 - happyMinutes;
  return { happyMinutes, regularMinutes };
}

// Billed to the minute, not rounded to the hour — "if it's like one hour 20
// minutes or like 22 minutes automatically it has to calculate" per
// Shreyas. Returns a subtotal in rupees, BEFORE any discount.
// `forceHappyHour` — added 2026-12-11 per Shreyas: a manual override at
// checkout ("a check option... only for the wanted customers... the bill
// will be for happy hour") that bills the WHOLE duration at the Happy Hour
// rate regardless of actual time-of-day, instead of the automatic
// window-based split below. Admin discretion for a specific customer, not
// a replacement for the automatic calculation — which stays the default.
// `pausedMs` — added 2026-12-14/15 for the literal pause/resume feature:
// proportionally scales the subtotal down by whatever fraction of the
// (start, end) span was paused, rather than subtracting a flat rupee
// amount — since we don't track exactly WHEN within the span the pause(s)
// happened, there's no way to know which rate (happy vs regular) those
// minutes would've fallen under, so a proportional discount across the
// whole bill is the fairest simple approximation.
export function computeSessionCost(
  resourceType: ResourceType,
  players: number | null,
  startedAt: string,
  endedAt: string,
  forceHappyHour = false,
  pausedMs = 0,
): number {
  const start = new Date(startedAt);
  const end = new Date(endedAt);
  const rate = baseRatePerHour(resourceType, players);
  const happyRate = discounted(rate, HAPPY_HOUR_DISCOUNT_PCT);

  let subtotal: number;
  if (forceHappyHour) {
    const totalMinutes = Math.max(0, (end.getTime() - start.getTime()) / 60000);
    subtotal = (totalMinutes / 60) * happyRate;
  } else {
    const { happyMinutes, regularMinutes } = splitMinutesByHappyHour(start, end);
    subtotal = (regularMinutes / 60) * rate + (happyMinutes / 60) * happyRate;
  }

  const totalMs = Math.max(1, end.getTime() - start.getTime());
  const activeFraction = Math.max(0, Math.min(1, 1 - pausedMs / totalMs));
  subtotal *= activeFraction;

  return Math.max(0, Math.round(subtotal));
}

export interface EndSessionInput {
  sessionId: number;
  subtotal: number;
  discountAmount: number;
  discountReason: string | null;
  phone: string | null;
  endedAt: string;
  groupId?: number | null;
  // false = "pause" — stop the clock and record the subtotal, but don't
  // mark it paid yet (paid_at stays null). Used when a customer is moving
  // to another resource and payment will happen once everything's done.
  // Defaults to true (pay now, the original/normal behavior).
  paid?: boolean;
  // Corrects the start time at checkout — "we don't know when the session
  // started... I need that information to be shown there and also edit
  // information there" per Shreyas. Omit to leave it unchanged.
  startedAt?: string;
}

export async function endSession(input: EndSessionInput): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const finalAmount = Math.max(0, input.subtotal - input.discountAmount);
  const paid = input.paid !== false;
  try {
    const { error } = await supabase
      .from("sessions")
      .update({
        ...(input.startedAt ? { started_at: input.startedAt } : {}),
        ended_at: input.endedAt,
        amount: finalAmount,
        discount_amount: input.discountAmount,
        discount_reason: input.discountReason,
        phone: input.phone,
        group_id: input.groupId ?? null,
        paid_at: paid ? new Date().toISOString() : null,
      })
      .eq("id", input.sessionId);
    return !error;
  } catch {
    return false;
  }
}

// Permanently removes a session row — works regardless of state (still
// active, paused/unpaid, or already paid) per Shreyas: "give me a option
// to delete the session... when it's already billed also when it's
// paused also." Note this does NOT reverse a wallet redemption already
// applied to this session — that's a separate, deliberate action (see
// WalletAdminPage.tsx's own delete-customer flow) if that's ever needed.
export async function deleteSession(sessionId: number): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const { error } = await supabase.from("sessions").delete().eq("id", sessionId);
    return !error;
  } catch {
    return false;
  }
}
