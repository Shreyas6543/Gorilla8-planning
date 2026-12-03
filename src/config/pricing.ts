// Mirror of gorilla8-site's src/config/pricing.ts — this repo needs the same
// rates for session billing (BookingsPage.tsx / lib/sessions.ts), same
// duplication rationale as qrFunnel.ts: two repos, one shared source of
// truth that has to be kept in sync by hand. If a rate changes, update BOTH
// copies.

export const OPEN_TIME = "12 PM";
export const CLOSE_TIME = "12 AM";

export const POOL_TABLE_COUNT = 3;
export const POOL_RATE_PER_HOUR = 200;

export const PS5_STATION_COUNT = 4;
export const PS5_RATES_BY_PLAYERS: { players: number; rate: number }[] = [
  { players: 1, rate: 150 },
  { players: 2, rate: 200 },
  { players: 3, rate: 250 },
  { players: 4, rate: 300 },
];

export const HAPPY_HOUR_DAYS = "Mon – Fri";
export const HAPPY_HOUR_WINDOW = "12 PM – 6 PM";
export const HAPPY_HOUR_DISCOUNT_PCT = 30;

export const WEEKEND_SURCHARGE_PCT = 20; // kept as private reference only, not displayed

export function discounted(rate: number, pct: number): number {
  return Math.round(rate * (1 - pct / 100));
}
