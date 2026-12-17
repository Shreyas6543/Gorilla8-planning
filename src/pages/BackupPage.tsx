import { useEffect, useState } from "react";
import { Box, Button, Container, Paper, Stack, Typography } from "@mui/material";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import CloudDoneIcon from "@mui/icons-material/CloudDone";
import DownloadIcon from "@mui/icons-material/Download";
import { PageHeader } from "../components/PageHeader";
import { useAdmin } from "../state/adminAuth";
import { fetchAllTables, buildWorkbook, workbookToArrayBuffer, backupFileName } from "../lib/backupExport";
import {
  isFileSystemAccessSupported,
  peekStoredBackupFolder,
  pickBackupFolder,
  getStoredBackupFolder,
  clearStoredBackupFolder,
  writeFileToFolder,
} from "../lib/backupFolder";

// One-click backup of every table in the database to a local .xlsx —
// Shreyas is on Supabase's free tier (no point-in-time recovery) and
// wanted a safety net that doesn't cost anything, after specifically
// worrying about losing data if the database AND his laptop both went
// away at once: "if I use a laptop... what if the laptop gets corrupt...
// if the database is also gone then I lose everything." That's why this
// writes into a folder HE picks rather than just a plain download — the
// idea is he points it at a folder Google Drive for Desktop (or Dropbox/
// OneDrive) already syncs, so every export also lands in the cloud with
// no extra step. No Google API integration, no OAuth, no server — this
// is the browser's File System Access API talking straight to a local
// folder, which only Chromium browsers support (Chrome/Edge, not
// Firefox/Safari) — LOCALFS_SUPPORTED below gates that path, and a plain
// <a download> is always the fallback.
export function BackupPage() {
  const { isAdmin } = useAdmin();
  const [folderName, setFolderName] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const supported = isFileSystemAccessSupported();

  useEffect(() => {
    peekStoredBackupFolder().then((handle) => setFolderName(handle?.name ?? null));
    setLastBackup(localStorage.getItem("gorilla8-last-backup"));
  }, []);

  async function handleChooseFolder() {
    setStatus(null);
    const handle = await pickBackupFolder();
    if (handle) {
      setFolderName(handle.name);
    } else {
      setStatus("No folder was chosen — Export will just download the file instead.");
    }
  }

  async function handleForgetFolder() {
    await clearStoredBackupFolder();
    setFolderName(null);
    setStatus(null);
  }

  function downloadDirectly(buffer: ArrayBuffer, filename: string) {
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleExport() {
    setBusy(true);
    setStatus(null);
    try {
      const dumps = await fetchAllTables();
      const failedTables = dumps.filter((d) => d.rows === null).map((d) => d.table);
      const wb = buildWorkbook(dumps);
      const buffer = workbookToArrayBuffer(wb);
      const filename = backupFileName();

      const folder = supported ? await getStoredBackupFolder() : null;
      if (folder) {
        await writeFileToFolder(folder, filename, buffer);
        setStatus(
          `Saved "${filename}" to "${folder.name}".` +
            (failedTables.length > 0 ? ` Couldn't read: ${failedTables.join(", ")}.` : ""),
        );
      } else {
        downloadDirectly(buffer, filename);
        setStatus(
          `Downloaded "${filename}" to your browser's downloads folder.` +
            (supported ? " (No backup folder chosen yet — pick one above to skip this step next time.)" : "") +
            (failedTables.length > 0 ? ` Couldn't read: ${failedTables.join(", ")}.` : ""),
        );
      }

      const now = new Date().toLocaleString("en-IN");
      localStorage.setItem("gorilla8-last-backup", now);
      setLastBackup(now);
    } catch {
      setStatus("Something went wrong building the backup — try again.");
    }
    setBusy(false);
  }

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", pb: 8 }}>
      <Container maxWidth="sm" sx={{ pt: { xs: 4, md: 6 } }}>
        <PageHeader subtitle="Export every table to a spreadsheet — your own safety net outside Supabase." />

        {!isAdmin ? (
          <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Backups require admin mode (tap the logo 5 times, or unlock at /team with the admin passcode).
            </Typography>
          </Paper>
        ) : (
          <Stack spacing={2.5}>
            <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4 }}>
              <Typography variant="h6" sx={{ fontWeight: 800, mb: 1 }}>
                Backup folder
              </Typography>
              {!supported ? (
                <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
                  This browser doesn't support saving straight to a folder (that's a Chrome/Edge-only feature) — Export
                  will just download the file normally, and you can move it into Google Drive yourself.
                </Typography>
              ) : (
                <>
                  <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
                    Pick a folder once — ideally one Google Drive for Desktop (or Dropbox/OneDrive) is already syncing
                    — and every Export writes straight into it, no download dialog, no manual upload.
                  </Typography>
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
                    <Button variant="outlined" startIcon={<FolderOpenIcon />} onClick={handleChooseFolder}>
                      {folderName ? "Change folder" : "Choose folder"}
                    </Button>
                    {folderName && (
                      <>
                        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                          <CloudDoneIcon fontSize="small" sx={{ color: "#39FF88" }} />
                          <Typography variant="body2" sx={{ fontWeight: 700 }}>
                            {folderName}
                          </Typography>
                        </Stack>
                        <Button size="small" onClick={handleForgetFolder} sx={{ color: "text.secondary" }}>
                          Forget
                        </Button>
                      </>
                    )}
                  </Stack>
                </>
              )}
            </Paper>

            <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4 }}>
              <Typography variant="h6" sx={{ fontWeight: 800, mb: 1 }}>
                Export now
              </Typography>
              <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
                Pulls every table (bookings, food orders, wallets, leads, expenses, ledger, finance, furniture layout)
                into one .xlsx — one sheet per table, raw rows, nothing summarized or filtered out.
              </Typography>
              <Button
                variant="contained"
                startIcon={<DownloadIcon />}
                onClick={handleExport}
                disabled={busy}
                sx={{ color: "#1A1300", fontWeight: 800 }}
              >
                {busy ? "Exporting…" : "Export All Data"}
              </Button>
              {lastBackup && (
                <Typography variant="caption" sx={{ display: "block", color: "text.secondary", mt: 1.5 }}>
                  Last backup: {lastBackup}
                </Typography>
              )}
              {status && (
                <Typography variant="body2" sx={{ mt: 1.5, color: status.startsWith("Something") ? "#FF6B6B" : "text.secondary" }}>
                  {status}
                </Typography>
              )}
            </Paper>
          </Stack>
        )}
      </Container>
    </Box>
  );
}
