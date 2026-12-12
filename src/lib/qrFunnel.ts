import { supabase, isSupabaseConfigured } from "./supabaseClient";

// Admin-side reads/writes against the funnel data a customer generates on
// the SEPARATE customer-facing site (gorilla8-site, gorilla8.app) — this
// repo no longer has the claim/send flow itself (claimWelcomeCredit,
// getWalletByToken, sendWalletWhatsApp, logQrAction all moved there as of
// 2026-12-03; see that repo's src/lib/qrFunnel.ts for the trimmed
// customer-side version). What's left here is read-only analytics
// (loadQrActions, loadLeads) plus the admin-only writes against an
// EXISTING wallet (redeemCredit, addCredit, loadWalletTransactions) — both
// repos share the same Supabase project/tables, just split by which side
// is allowed to do what.
//
// credit_balance is a running total, not a one-shot thing that only
// depletes — Shreyas plans ongoing promotions that top it back up over
// time. Every change to it (a grant OR a redemption) is logged as a signed
// row in wallet_transactions, one unified ledger rather than separate
// add/redeem tables.

export function normalizePhone(input: string): string | null {
  let digits = input.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (/^[6-9]\d{9}$/.test(digits)) return digits;
  return null;
}

export interface Wallet {
  phone: string;
  bannerId: string | null;
  walletToken: string;
  creditBalance: number;
  createdAt: string;
}

function toWallet(r: Record<string, unknown>): Wallet {
  return {
    phone: typeof r.phone === "string" ? r.phone : "",
    bannerId: typeof r.banner_id === "string" ? r.banner_id : null,
    walletToken: typeof r.wallet_token === "string" ? r.wallet_token : "",
    creditBalance: Number(r.credit_balance) || 0,
    createdAt: typeof r.created_at === "string" ? r.created_at : new Date(0).toISOString(),
  };
}

export async function getWalletByPhone(rawPhone: string): Promise<Wallet | null> {
  const phone = normalizePhone(rawPhone);
  if (!phone || !isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase.from("leads").select("*").eq("phone", phone).maybeSingle();
    if (error || !data) return null;
    return toWallet(data);
  } catch {
    return null;
  }
}

export type WalletWriteResult = { ok: true; newBalance: number } | { ok: false; reason: "not_found" | "insufficient" | "error" };

// Called from WalletAdminPage.tsx (admin-only). Re-reads the current
// balance right before writing rather than trusting a value the caller
// already has in state, so two redemptions in quick succession can't both
// succeed against a stale balance.
export async function redeemCredit(rawPhone: string, amount: number, reason = "Redeemed at counter"): Promise<WalletWriteResult> {
  const phone = normalizePhone(rawPhone);
  if (!phone || !isSupabaseConfigured || !supabase) return { ok: false, reason: "error" };
  if (!(amount > 0)) return { ok: false, reason: "error" };

  try {
    const { data: current, error: fetchError } = await supabase
      .from("leads")
      .select("credit_balance")
      .eq("phone", phone)
      .maybeSingle();
    if (fetchError || !current) return { ok: false, reason: "not_found" };

    const balance = Number(current.credit_balance) || 0;
    if (amount > balance) return { ok: false, reason: "insufficient" };

    const newBalance = balance - amount;
    const { error: updateError } = await supabase.from("leads").update({ credit_balance: newBalance }).eq("phone", phone);
    if (updateError) return { ok: false, reason: "error" };

    await supabase.from("wallet_transactions").insert({ phone, amount: -amount, reason });
    return { ok: true, newBalance };
  } catch {
    return { ok: false, reason: "error" };
  }
}

// Tops up an EXISTING wallet — for future promotions ("we'll be doing more
// and more promotions... cash might get added more and more," per
// Shreyas). Requires the phone to already have a wallet (from the normal
// claim flow); a brand-new number should claim the welcome credit first
// rather than being granted one out of band here. Same re-read-before-write
// pattern as redeemCredit, for the same race-safety reason.
export async function addCredit(rawPhone: string, amount: number, reason: string): Promise<WalletWriteResult> {
  const phone = normalizePhone(rawPhone);
  if (!phone || !isSupabaseConfigured || !supabase) return { ok: false, reason: "error" };
  if (!(amount > 0) || !reason.trim()) return { ok: false, reason: "error" };

  try {
    const { data: current, error: fetchError } = await supabase
      .from("leads")
      .select("credit_balance")
      .eq("phone", phone)
      .maybeSingle();
    if (fetchError || !current) return { ok: false, reason: "not_found" };

    const newBalance = (Number(current.credit_balance) || 0) + amount;
    const { error: updateError } = await supabase.from("leads").update({ credit_balance: newBalance }).eq("phone", phone);
    if (updateError) return { ok: false, reason: "error" };

    await supabase.from("wallet_transactions").insert({ phone, amount, reason: reason.trim() });
    return { ok: true, newBalance };
  } catch {
    return { ok: false, reason: "error" };
  }
}

export interface WalletTransaction {
  amount: number;
  reason: string;
  createdAt: string;
}

export async function loadWalletTransactions(rawPhone: string): Promise<WalletTransaction[]> {
  const phone = normalizePhone(rawPhone);
  if (!phone || !isSupabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from("wallet_transactions")
      .select("amount, reason, created_at")
      .eq("phone", phone)
      .order("created_at", { ascending: false });
    if (error) return [];
    return (data ?? []).map((r) => ({
      amount: Number(r.amount) || 0,
      reason: typeof r.reason === "string" ? r.reason : "",
      createdAt: typeof r.created_at === "string" ? r.created_at : new Date(0).toISOString(),
    }));
  } catch {
    return [];
  }
}

// Every customer's phone who has redeemed at least once (amount < 0 — see
// redeemCredit() above) — unlike loadWalletTransactions(), not scoped to
// one phone. wallet_transactions has no banner_id column of its own (a
// redemption happens at the counter, not tied to any banner), so the
// caller (QrScansPage.tsx) joins this back to leads.phone -> leads.bannerId
// to answer "how many people from banner X actually redeemed" — the next
// funnel stage past "claimed," per Shreyas: "we also have the information
// of that tagged with the mobile number."
export async function loadRedeemedPhones(): Promise<Set<string> | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase.from("wallet_transactions").select("phone, amount").lt("amount", 0);
    if (error) return null;
    return new Set((data ?? []).map((r) => r.phone as string).filter(Boolean));
  } catch {
    return null;
  }
}

// Phone -> the ORIGINAL welcome-credit amount they were granted at claim
// time (the one-off "Welcome credit" row claimWelcomeCredit() writes) —
// NOT leads.credit_balance, which is a running total that moves with
// redemptions/top-ups. This is how QrScansPage.tsx tells "claimed when it
// was ₹100" apart from "claimed when it was ₹50" apart from whatever
// amount a future offer tier grants, without hardcoding either number —
// the set of tiers is just whatever distinct amounts show up here.
export async function loadWelcomeCreditAmounts(): Promise<Record<string, number> | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase.from("wallet_transactions").select("phone, amount").eq("reason", "Welcome credit");
    if (error) return null;
    const result: Record<string, number> = {};
    for (const r of data ?? []) {
      if (typeof r.phone === "string") result[r.phone] = Number(r.amount) || 0;
    }
    return result;
  } catch {
    return null;
  }
}

export interface Redemption {
  phone: string;
  amount: number; // positive magnitude, even though the underlying row is negative
  reason: string;
  createdAt: string;
}

// Every individual redemption event (not just which phones redeemed at
// least once, unlike loadRedeemedPhones() above) — QrScansPage.tsx's
// "Recent redemptions" list and its redemptions-over-time chart series
// both need actual timestamps/amounts, not just a Set.
export async function loadRedemptions(): Promise<Redemption[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from("wallet_transactions")
      .select("phone, amount, reason, created_at")
      .lt("amount", 0)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) return null;
    return (data ?? []).map((r) => ({
      phone: typeof r.phone === "string" ? r.phone : "",
      amount: Math.abs(Number(r.amount) || 0),
      reason: typeof r.reason === "string" ? r.reason : "",
      createdAt: typeof r.created_at === "string" ? r.created_at : new Date(0).toISOString(),
    }));
  } catch {
    return null;
  }
}

export interface QrAction {
  bannerId: string;
  action: string;
  createdAt: string;
}

// Same null-vs-[] convention as qrScans.loadQrScans: null means "table
// missing or unreachable", not "zero rows".
export async function loadQrActions(): Promise<QrAction[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from("qr_actions")
      .select("banner_id, action, created_at")
      .order("created_at", { ascending: false })
      .limit(2000);
    if (error) return null;
    return (data ?? []).map((r) => ({
      bannerId: typeof r.banner_id === "string" ? r.banner_id : "unknown",
      action: typeof r.action === "string" ? r.action : "unknown",
      createdAt: typeof r.created_at === "string" ? r.created_at : new Date(0).toISOString(),
    }));
  } catch {
    return null;
  }
}

// Manual per-customer cleanup (e.g. a test number, or someone asking to be
// forgotten) — WalletAdminPage.tsx's "Delete this user" button. Deletes
// everywhere a phone number actually appears: `wallet_transactions` and
// `sessions` (only set there if a booking's checkout redeemed their
// wallet) first, then the `leads` row itself. Deliberately does NOT touch
// `qr_scans`/`qr_actions` — those tables have no phone column at all
// (scans are intentionally anonymous until someone claims a wallet), so
// there's no "their scan data" to reach from a phone number.
export type DeleteCustomerResult = { ok: true } | { ok: false; reason: "not_found" | "error" };

export async function deleteCustomerData(rawPhone: string): Promise<DeleteCustomerResult> {
  const phone = normalizePhone(rawPhone);
  if (!phone || !isSupabaseConfigured || !supabase) return { ok: false, reason: "error" };
  try {
    const existing = await supabase.from("leads").select("phone").eq("phone", phone).maybeSingle();
    if (!existing.data) return { ok: false, reason: "not_found" };

    await supabase.from("wallet_transactions").delete().eq("phone", phone);
    await supabase.from("sessions").delete().eq("phone", phone);
    const { error } = await supabase.from("leads").delete().eq("phone", phone);
    if (error) return { ok: false, reason: "error" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "error" };
  }
}

export interface Lead extends Wallet {
  id: number;
}

export async function loadLeads(): Promise<Lead[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase.from("leads").select("*").order("created_at", { ascending: false }).limit(2000);
    if (error) return null;
    return (data ?? []).map((r) => ({ id: Number(r.id), ...toWallet(r) }));
  } catch {
    return null;
  }
}
