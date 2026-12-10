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

// `startedAt` lets the admin backdate/schedule a session (e.g. a table
// actually started 20 minutes ago and nobody hit "Start" yet) instead of
// always defaulting to the moment the button is clicked — omit it to fall
// back to the table's `now()` default.
export async function startSession(
  resourceId: string,
  resourceType: ResourceType,
  players: number | null,
  startedAt?: string,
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
      })
      .select("*")
      .single();
    if (error || !data) return null;
    return toSession(data);
  } catch {
    return null;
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
export function computeSessionCost(resourceType: ResourceType, players: number | null, startedAt: string, endedAt: string): number {
  const start = new Date(startedAt);
  const end = new Date(endedAt);
  const rate = baseRatePerHour(resourceType, players);
  const happyRate = discounted(rate, HAPPY_HOUR_DISCOUNT_PCT);
  const { happyMinutes, regularMinutes } = splitMinutesByHappyHour(start, end);
  const subtotal = (regularMinutes / 60) * rate + (happyMinutes / 60) * happyRate;
  return Math.max(0, Math.round(subtotal));
}

export interface EndSessionInput {
  sessionId: number;
  subtotal: number;
  discountAmount: number;
  discountReason: string | null;
  phone: string | null;
  endedAt: string;
}

export async function endSession(input: EndSessionInput): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const finalAmount = Math.max(0, input.subtotal - input.discountAmount);
  try {
    const { error } = await supabase
      .from("sessions")
      .update({
        ended_at: input.endedAt,
        amount: finalAmount,
        discount_amount: input.discountAmount,
        discount_reason: input.discountReason,
        phone: input.phone,
      })
      .eq("id", input.sessionId);
    return !error;
  } catch {
    return false;
  }
}
