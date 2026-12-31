/**
 * Zero-dependency IndexedDB adapter for local workspace drafts. Native API
 * only (no npm deps). Every entry point is failure-tolerant: a blocked,
 * quota-exhausted, or absent IndexedDB degrades to `{ ok: false }`/`null`
 * results so the studio keeps working exactly as before.
 */
import { validateWorkspaceDraft, type WorkspaceDraftRecord } from "@core/workspace-draft";

const DB_NAME = "foliolit_workspace_drafts";
const DB_VERSION = 1;
const STORE = "drafts";
const BACKUP_PREFIX = "foliolit_workspace_draft_backup::";

function readDraftBackup(scopeKey: string): WorkspaceDraftRecord | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(`${BACKUP_PREFIX}${scopeKey}`);
    if (!raw) return null;
    const parsed = validateWorkspaceDraft(JSON.parse(raw));
    if (!parsed) localStorage.removeItem(`${BACKUP_PREFIX}${scopeKey}`);
    return parsed;
  } catch {
    return null;
  }
}

function clearDraftBackup(scopeKey: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(`${BACKUP_PREFIX}${scopeKey}`);
  } catch {
    /* best effort */
  }
}

function clearDraftBackupIfOlder(scopeKey: string, savedAt: number): void {
  const backup = readDraftBackup(scopeKey);
  if (backup && backup.savedAt <= savedAt) clearDraftBackup(scopeKey);
}

export function isDraftStorageAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;
let openDbInstance: IDBDatabase | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "scopeKey" });
        }
      };
      request.onsuccess = () => {
        openDbInstance = request.result;
        openDbInstance.onversionchange = () => {
          openDbInstance?.close();
          openDbInstance = null;
        };
        resolve(request.result);
      };
      request.onerror = () =>
        reject(request.error ?? new Error("IndexedDB open failed"));
      request.onblocked = () =>
        reject(new Error("IndexedDB open blocked by another tab"));
    });
    // A failed open must not poison later attempts (e.g. transient block).
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

function errorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "QuotaExceededError") {
    return "Browser storage quota exhausted";
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Best-effort store warm-up so the IndexedDB connection is already open when
 * `pagehide`/`visibilitychange` fires and a last-instant flush must start a
 * transaction without awaiting first-time open latency.
 */
export function warmWorkspaceDraftStore(): void {
  if (!isDraftStorageAvailable()) return;
  void openDb().catch(() => {
    /* Degrades to the normal save path; never throw from warm-up. */
  });
}

/**
 * Synchronous unload-safe shadow copy. Navigation can abort an IndexedDB
 * transaction started in `pagehide`, so we also persist the pending record to
 * localStorage synchronously (best-effort; quota errors degrade cleanly). The
 * next load prefers the newer of IndexedDB / this shadow and the normal
 * autosave clears it once the IndexedDB write succeeds.
 */
export function saveWorkspaceDraftBackup(
  record: WorkspaceDraftRecord
): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(
      `${BACKUP_PREFIX}${record.scopeKey}`,
      JSON.stringify(record)
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Starts a write synchronously against an already-open connection. Used by
 * `pagehide`/`visibilitychange` flushes so the transaction exists before the
 * page starts unloading (an `await openDb()` microtask can be too late on a
 * hard reload). Returns false when no connection is warm yet.
 */
export function saveWorkspaceDraftImmediately(
  record: WorkspaceDraftRecord
): boolean {
  if (!openDbInstance) return false;
  try {
    const tx = openDbInstance.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(record);
    tx.onerror = () => {
      /* Best-effort unload flush; normal autosave retries. */
    };
    tx.onabort = () => {
      /* Best-effort unload flush; normal autosave retries. */
    };
    return true;
  } catch {
    return false;
  }
}

export async function saveWorkspaceDraft(
  record: WorkspaceDraftRecord
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!isDraftStorageAvailable()) {
    return { ok: false, reason: "IndexedDB is unavailable in this browser" };
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Draft write failed"));
      tx.onabort = () => reject(tx.error ?? new Error("Draft write aborted"));
    });
    clearDraftBackupIfOlder(record.scopeKey, record.savedAt);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: errorMessage(error) };
  }
}

export async function loadWorkspaceDraft(
  scopeKey: string
): Promise<WorkspaceDraftRecord | null> {
  let stored: WorkspaceDraftRecord | null = null;
  if (isDraftStorageAvailable()) {
    try {
      const db = await openDb();
      const raw = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const request = tx.objectStore(STORE).get(scopeKey);
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () =>
          reject(request.error ?? new Error("Draft read failed"));
      });
      stored = validateWorkspaceDraft(raw);
    } catch {
      stored = null;
    }
  }
  const backup = readDraftBackup(scopeKey);
  if (backup && (!stored || backup.savedAt >= stored.savedAt)) {
    return backup;
  }
  if (backup) clearDraftBackup(scopeKey);
  return stored;
}

export async function deleteWorkspaceDraft(scopeKey: string): Promise<void> {
  clearDraftBackup(scopeKey);
  if (!isDraftStorageAvailable()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(scopeKey);
      tx.oncomplete = () => resolve();
      // A missing store/key aborts — deleting a draft that isn't there is fine.
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Best-effort removal; autosave retries idempotently.
  }
}
