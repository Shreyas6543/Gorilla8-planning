#!/usr/bin/env node
// Fails the build if any Supabase table queried anywhere in src/ or api/
// isn't also listed in BACKUP_TABLES (src/lib/backupExport.ts). Added per
// Shreyas, after the /backup feature shipped: "any changes on the db
// level should make sure the export will get the changes" — a code
// comment saying "remember to update this list" is easy to forget;
// this turns forgetting into a build failure instead, which can't be
// forgotten.
//
// Only checks one direction on purpose: a table listed in BACKUP_TABLES
// but not found in code (e.g. a table that genuinely doesn't exist in
// Supabase yet, like expense_categories/marketing_posts as of
// 2026-12-17 — see CLAUDE.md's Backup section) is NOT an error. That's
// fine, harmless, and sometimes deliberate (pre-registering a table
// before its feature ships). The only real risk is the other direction:
// code querying a table the backup doesn't know about.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const ROOTS = ["src", "api"];
const TABLE_CALL = /\.from\(\s*["']([a-z_]+)["']\s*\)/g;
const BACKUP_FILE = "src/lib/backupExport.ts";

function collectFiles(dir) {
  let files = [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return files; // e.g. no api/ dir in this repo
  }
  for (const entry of entries) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      files = files.concat(collectFiles(full));
    } else if ([".ts", ".tsx"].includes(extname(full))) {
      files.push(full);
    }
  }
  return files;
}

function findQueriedTables() {
  const tables = new Set();
  for (const root of ROOTS) {
    for (const file of collectFiles(root)) {
      if (file === BACKUP_FILE) continue; // its own comments mention table names too
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(TABLE_CALL)) {
        tables.add(match[1]);
      }
    }
  }
  return tables;
}

function readBackupTables() {
  const content = readFileSync(BACKUP_FILE, "utf8");
  const arrayMatch = content.match(/BACKUP_TABLES\s*=\s*\[([\s\S]*?)\]/);
  if (!arrayMatch) {
    console.error(`check-backup-coverage: couldn't find BACKUP_TABLES in ${BACKUP_FILE} — did it get renamed/restructured?`);
    process.exit(1);
  }
  const tables = new Set();
  for (const match of arrayMatch[1].matchAll(/["']([a-z_]+)["']/g)) {
    tables.add(match[1]);
  }
  return tables;
}

const queried = findQueriedTables();
const backedUp = readBackupTables();
const missing = [...queried].filter((t) => !backedUp.has(t));

if (missing.length > 0) {
  console.error("\ncheck-backup-coverage failed\n");
  console.error("These Supabase tables are queried in the code but missing from BACKUP_TABLES in " + BACKUP_FILE + ":\n");
  for (const t of missing) console.error(`  - ${t}`);
  console.error("\nAdd them to BACKUP_TABLES so /backup actually exports this data, then rerun the build.\n");
  process.exit(1);
}

console.log(`check-backup-coverage: all ${queried.size} queried table(s) are covered by BACKUP_TABLES.`);
