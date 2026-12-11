import { supabase, isSupabaseConfigured } from "./supabaseClient";

// QR banner scan log — read side. Writes happen server-side, in
// api/qr/[banner].ts (a Vercel serverless function, not part of this Vite
// app), on every scan. This file only ever reads qr_scans; it never writes
// to it, unlike the singleton-jsonb tables elsewhere in this app (ledger,
// expenses, etc.) where the dashboard itself is the writer.

export interface QrScan {
  id: number;
  bannerId: string;
  scannedAt: string; // ISO timestamp
  city: string | null;
  region: string | null;
  country: string | null;
  userAgent: string | null;
  referrer: string | null;
}

// Cap how much history one page load pulls back — this is a live scan log,
// not a huge table, but no reason to fetch unbounded rows as it grows.
const MAX_ROWS = 2000;

function normalize(raw: unknown): QrScan[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      id: Number(r.id),
      bannerId: typeof r.banner_id === "string" ? r.banner_id : "unknown",
      scannedAt: typeof r.scanned_at === "string" ? r.scanned_at : new Date(0).toISOString(),
      city: typeof r.city === "string" ? r.city : null,
      region: typeof r.region === "string" ? r.region : null,
      country: typeof r.country === "string" ? r.country : null,
      userAgent: typeof r.user_agent === "string" ? r.user_agent : null,
      referrer: typeof r.referrer === "string" ? r.referrer : null,
    }));
}

// Returns `null` (not []) when the table doesn't exist yet or Supabase isn't
// reachable, so the page can show "run the SQL" instead of a false "0 scans".
export async function loadQrScans(): Promise<QrScan[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from("qr_scans")
      .select("id, banner_id, scanned_at, city, region, country, user_agent, referrer")
      .order("scanned_at", { ascending: false })
      .limit(MAX_ROWS);
    if (error) return null;
    return normalize(data);
  } catch {
    return null;
  }
}

export interface BannerCount {
  bannerId: string;
  count: number;
}

export function countsByBanner(scans: QrScan[]): BannerCount[] {
  const counts = new Map<string, number>();
  for (const scan of scans) {
    counts.set(scan.bannerId, (counts.get(scan.bannerId) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([bannerId, count]) => ({ bannerId, count }))
    .sort((a, b) => b.count - a.count);
}

// Simple device bucket from the user-agent string, just enough to answer
// "mobile or desktop" — not full device detection.
export function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return "Unknown";
  const ua = userAgent.toLowerCase();
  if (ua.includes("iphone")) return "iPhone";
  if (ua.includes("ipad")) return "iPad";
  if (ua.includes("android")) return "Android";
  if (ua.includes("mobile")) return "Mobile";
  return "Desktop";
}

export function locationLabel(scan: QrScan): string {
  const parts = [scan.city, scan.region].filter(Boolean);
  if (parts.length) return parts.join(", ");
  return scan.country || "Unknown";
}

// Generalized day/hour bucketing for the chart — QrScansPage.tsx used to be
// hardcoded to "last 14 days." Per Shreyas: "I want to do it in a way like
// dynamically where I can select the range... 24 hours, 6 hours, 1 day, 2
// day, 3 day or like the date range." Hour-level ranges bucket by hour
// (fine enough to see a same-day Instagram-push spike); day-level ranges
// bucket by day; a custom from/to range auto-picks hourly buckets for a
// short span (<=2 days) and daily buckets for a longer one, so a 1-day
// custom range isn't flattened into one single bar.
export type ChartRange =
  | { kind: "hours"; hours: number }
  | { kind: "days"; days: number }
  | { kind: "custom"; from: string; to: string }; // from/to as YYYY-MM-DD, inclusive

export interface ChartBucket {
  label: string;
  count: number;
}

function startOfHour(d: Date): Date {
  const r = new Date(d);
  r.setMinutes(0, 0, 0);
  return r;
}

function startOfDay(d: Date): Date {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  return r;
}

// Local-time components, NOT d.toISOString() — this was the bug behind
// "claims started Dec 6 but the chart only shows Dec 7/8": toISOString()
// always renders UTC, so a LOCAL midnight bucket boundary (IST is
// UTC+5:30) converts to 18:30 the PREVIOUS UTC day, shifting every
// day-bucket's lookup key back by one calendar day relative to its visible
// label. Building the key from getFullYear/getMonth/getDate (and getHours
// for the hourly version) instead keeps bucket generation and the actual
// scan timestamps on the same (local) clock throughout.
function hourKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const h = String(d.getHours()).padStart(2, "0");
  return `${y}-${m}-${day}T${h}`;
}

function dayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function hourLabel(d: Date): string {
  return d.toLocaleTimeString("en-IN", { hour: "numeric", hour12: true });
}

function dayLabel(d: Date): string {
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

function countByKey(timestamps: string[], keyFn: (d: Date) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const ts of timestamps) {
    const key = keyFn(new Date(ts));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

// Same "hourly for a short span, daily for a longer one" decision, used by
// every bucketing function below so they all agree on granularity for a
// given range (custom spans <=2 days get hourly buckets).
function keyFnFor(range: ChartRange): (d: Date) => string {
  if (range.kind === "hours") return hourKey;
  if (range.kind === "days") return dayKey;
  const from = startOfDay(new Date(range.from));
  const to = startOfDay(new Date(range.to));
  const spanDays = Math.max(0, Math.round((to.getTime() - from.getTime()) / 86400000));
  return spanDays <= 2 ? hourKey : dayKey;
}

// The ordered list of {key, label} slots a range produces — shared by
// bucketTimestamps (counts) and bucketValues (sums) below, so adding a new
// kind of chart over the same ranges never has to re-derive this.
function generateBuckets(range: ChartRange): { key: string; label: string }[] {
  if (range.kind === "hours") {
    const result: { key: string; label: string }[] = [];
    const nowHour = startOfHour(new Date());
    for (let i = range.hours - 1; i >= 0; i--) {
      const d = new Date(nowHour);
      d.setHours(d.getHours() - i);
      result.push({ key: hourKey(d), label: hourLabel(d) });
    }
    return result;
  }

  if (range.kind === "days") {
    const result: { key: string; label: string }[] = [];
    const today = startOfDay(new Date());
    for (let i = range.days - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      result.push({ key: dayKey(d), label: dayLabel(d) });
    }
    return result;
  }

  const from = startOfDay(new Date(range.from));
  const to = startOfDay(new Date(range.to));
  const spanDays = Math.max(0, Math.round((to.getTime() - from.getTime()) / 86400000));

  if (spanDays <= 2) {
    const toHour = new Date(to);
    toHour.setHours(23, 0, 0, 0);
    const result: { key: string; label: string }[] = [];
    for (let d = new Date(from); d.getTime() <= toHour.getTime(); d.setHours(d.getHours() + 1)) {
      result.push({ key: hourKey(d), label: hourLabel(d) });
    }
    return result;
  }

  const result: { key: string; label: string }[] = [];
  for (let d = new Date(from); d.getTime() <= to.getTime(); d.setDate(d.getDate() + 1)) {
    result.push({ key: dayKey(d), label: dayLabel(d) });
  }
  return result;
}

// Generic bucketer over any list of ISO timestamps (counts occurrences) —
// scans, claims (leads.createdAt), and redemptions
// (wallet_transactions.createdAt) all use this, so series sharing one
// chart stay bucketed identically and line up on the same x-axis.
// scansByRange() below is a thin wrapper kept for the one spot that still
// deals in QrScan objects.
export function bucketTimestamps(timestamps: string[], range: ChartRange): ChartBucket[] {
  const buckets = generateBuckets(range);
  const counts = countByKey(timestamps, keyFnFor(range));
  return buckets.map((b) => ({ label: b.label, count: counts.get(b.key) ?? 0 }));
}

export interface ValueEntry {
  timestamp: string;
  value: number;
}

// Same idea as bucketTimestamps, but SUMS a value per bucket instead of
// counting rows — BookingsPage.tsx's revenue-over-time chart needs "how
// much money," not "how many sessions."
export function bucketValues(entries: ValueEntry[], range: ChartRange): ChartBucket[] {
  const buckets = generateBuckets(range);
  const keyFn = keyFnFor(range);
  const sums = new Map<string, number>();
  for (const e of entries) {
    const key = keyFn(new Date(e.timestamp));
    sums.set(key, (sums.get(key) ?? 0) + e.value);
  }
  return buckets.map((b) => ({ label: b.label, count: sums.get(b.key) ?? 0 }));
}

// The actual [from, to] instant bounds a range covers — for filtering a raw
// list down to "just this range" (e.g. BookingsPage.tsx's metric cards),
// as opposed to bucketing it for a chart.
export function rangeBounds(range: ChartRange): { from: Date; to: Date } {
  if (range.kind === "hours") {
    const from = startOfHour(new Date());
    from.setHours(from.getHours() - (range.hours - 1));
    return { from, to: new Date() };
  }
  if (range.kind === "days") {
    const from = startOfDay(new Date());
    from.setDate(from.getDate() - (range.days - 1));
    return { from, to: new Date() };
  }
  const from = startOfDay(new Date(range.from));
  const to = startOfDay(new Date(range.to));
  to.setHours(23, 59, 59, 999);
  return { from, to };
}

export function scansByRange(scans: QrScan[], range: ChartRange): ChartBucket[] {
  return bucketTimestamps(
    scans.map((s) => s.scannedAt),
    range,
  );
}
