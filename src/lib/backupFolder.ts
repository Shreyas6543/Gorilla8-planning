// Lets the Backup page remember which local folder to write exports into,
// so Shreyas only has to pick it once — ideally a folder Google Drive for
// Desktop (or Dropbox/OneDrive) is already syncing, so every export also
// ends up off his laptop automatically. A `FileSystemDirectoryHandle` is
// structured-clone-able (Chrome/Edge support storing it in IndexedDB, see
// https://developer.chrome.com/articles/file-system-access/#storing-file-handles-or-directory-handles-in-indexeddb),
// which is the only place it CAN persist — it can't go in localStorage.
//
// Only Chromium browsers implement the File System Access API at all
// (no Safari/Firefox support as of this writing) — every function here
// returns a clear "unsupported" signal rather than throwing, so the UI can
// fall back to a plain <a download> instead.

const DB_NAME = "gorilla8-backup-v1";
const STORE_NAME = "handles";
const HANDLE_KEY = "backupFolder";

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Must be called directly from a user gesture (a button's onClick) — the
// browser rejects showDirectoryPicker() otherwise.
export async function pickBackupFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!isFileSystemAccessSupported()) return null;
  try {
    const handle = await window.showDirectoryPicker({ mode: "readwrite" });
    await idbSet(HANDLE_KEY, handle);
    return handle;
  } catch {
    return null; // user cancelled the picker
  }
}

// Read-only check for display purposes right after the page mounts — just
// returns whatever handle is stored (for its .name) without touching
// permissions at all, since requestPermission() needs a user gesture and
// this runs on mount, not from a click.
export async function peekStoredBackupFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!isFileSystemAccessSupported()) return null;
  return (await idbGet<FileSystemDirectoryHandle>(HANDLE_KEY)) ?? null;
}

// Re-checks (and if needed, re-requests) write permission on a
// previously-picked folder — the browser can silently downgrade a stored
// handle's permission after enough time/navigations have passed, so a
// handle existing doesn't guarantee it's still usable.
export async function getStoredBackupFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!isFileSystemAccessSupported()) return null;
  const handle = await idbGet<FileSystemDirectoryHandle>(HANDLE_KEY);
  if (!handle) return null;
  const granted = await handle.queryPermission({ mode: "readwrite" });
  if (granted === "granted") return handle;
  // requestPermission() also needs a user gesture — fine here since this
  // is only ever called from the Export button's own click handler.
  const requested = await handle.requestPermission({ mode: "readwrite" });
  return requested === "granted" ? handle : null;
}

export async function clearStoredBackupFolder(): Promise<void> {
  await idbSet(HANDLE_KEY, undefined);
}

export async function writeFileToFolder(folder: FileSystemDirectoryHandle, filename: string, data: ArrayBuffer): Promise<void> {
  const fileHandle = await folder.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(data);
  await writable.close();
}
