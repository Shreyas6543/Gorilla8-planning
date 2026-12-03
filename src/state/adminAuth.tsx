import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { checkPasscode } from "../lib/editAccess";

// Site-wide admin mode — same passcode/security model as the old Expenses-only
// gate (see editAccess.ts: not real security, just stops casual edits).
// Unlocked via the 5-tap gesture on the header icon, or at /team, then every
// gated feature (Expenses editing, Design page publishing, Gate.tsx itself)
// just checks isAdmin — no re-prompting per page.
//
// CHANGED 2026-12-04: used to be deliberately in-memory only (a refresh
// always required the passcode again) — reasonable back when "logged out"
// just meant seeing a same-app read-only page. Now that Gate.tsx's
// logged-out redirect is a hard cross-domain jump to gorilla8.app (see
// Gate.tsx), that same behavior meant a plain page refresh would bounce
// Shreyas clean off his own admin dashboard onto the customer site — bad
// UX he flagged directly. isAdmin now persists to localStorage
// (gorilla8-admin-v1), same pattern as isViewer in viewerAuth.tsx. If this
// ever needs to go back to session-only (e.g. a shared/public device
// concern), that's a deliberate tradeoff to revisit explicitly, not a
// default to silently restore.
const STORAGE_KEY = "gorilla8-admin-v1";

interface AdminContextValue {
  isAdmin: boolean;
  unlock: (passcode: string) => boolean;
  lock: () => void;
}

const AdminContext = createContext<AdminContextValue | null>(null);

function loadStoredAdmin(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function AdminProvider({ children }: { children: ReactNode }) {
  const [isAdmin, setIsAdmin] = useState(loadStoredAdmin);

  const unlock = useCallback((passcode: string) => {
    const ok = checkPasscode(passcode);
    if (ok) {
      setIsAdmin(true);
      try {
        window.localStorage.setItem(STORAGE_KEY, "true");
      } catch {
        // localStorage unavailable (private browsing, etc.) — the unlock
        // still works for the rest of this tab's session via state above
      }
    }
    return ok;
  }, []);

  const lock = useCallback(() => {
    setIsAdmin(false);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const value = useMemo(() => ({ isAdmin, unlock, lock }), [isAdmin, unlock, lock]);

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}

export function useAdmin() {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin must be used inside AdminProvider");
  return ctx;
}
