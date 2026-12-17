import * as XLSX from "xlsx";
import { supabase, isSupabaseConfigured } from "./supabaseClient";

// Every table this app writes to, across all the features — see each
// lib file's own `.from("...")` calls. Kept as one flat list here
// instead of importing each feature's constant, since this file's whole
// job is to see the database as Shreyas would from the Supabase table
// list, not through any one feature's lens. If a new table is added
// anywhere in the app, add it here too or it silently won't be backed up.
export const BACKUP_TABLES = [
  "sessions",
  "menu_items",
  "food_orders",
  "leads",
  "wallet_transactions",
  "qr_actions",
  "qr_scans",
  "expense_data",
  "expense_categories",
  "expense_items",
  "ledger_entries",
  "monthly_finance",
  "furniture_layout",
  "furniture_catalog",
  "marketing_posts",
] as const;

export interface TableDump {
  table: string;
  rows: Record<string, unknown>[] | null; // null = query failed (table missing, network, etc.)
}

export async function fetchAllTables(): Promise<TableDump[]> {
  const client = supabase;
  if (!isSupabaseConfigured || !client) {
    return BACKUP_TABLES.map((table) => ({ table, rows: null }));
  }
  return Promise.all(
    BACKUP_TABLES.map(async (table) => {
      try {
        const { data, error } = await client.from(table).select("*");
        return { table, rows: error ? null : (data ?? []) };
      } catch {
        return { table, rows: null };
      }
    }),
  );
}

// Excel cells can't hold nested objects/arrays (the jsonb columns like
// sessions.items or expense_data.data) — stringify anything that isn't a
// primitive so the raw data still round-trips as text instead of silently
// becoming "[object Object]". This is a RAW backup, not a report: fidelity
// for disaster recovery matters more than a pretty sheet.
function flattenRow(row: Record<string, unknown>): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    flat[key] = value !== null && typeof value === "object" ? JSON.stringify(value) : value;
  }
  return flat;
}

// Sheet names are capped at 31 chars and can't contain []:*?/\ — none of
// our table names hit that, but guard it anyway since this is exactly the
// kind of thing that silently throws deep inside a library call.
function sheetName(table: string): string {
  return table.replace(/[[\]:*?/\\]/g, "_").slice(0, 31);
}

export function buildWorkbook(dumps: TableDump[]): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  for (const { table, rows } of dumps) {
    const sheetRows = rows === null ? [{ error: "could not read this table — see console/status for details" }] : rows.map(flattenRow);
    const ws = XLSX.utils.json_to_sheet(sheetRows.length > 0 ? sheetRows : [{ note: "(empty table)" }]);
    XLSX.utils.book_append_sheet(wb, ws, sheetName(table));
  }
  return wb;
}

export function workbookToArrayBuffer(wb: XLSX.WorkBook): ArrayBuffer {
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

export function backupFileName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `gorilla8-backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.xlsx`;
}
