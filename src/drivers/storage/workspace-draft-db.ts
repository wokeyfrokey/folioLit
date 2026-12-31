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

export function isDraftStorageAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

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
      request.onsuccess = () => resolve(request.result);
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
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: errorMessage(error) };
  }
}

export async function loadWorkspaceDraft(
  scopeKey: string
): Promise<WorkspaceDraftRecord | null> {
  if (!isDraftStorageAvailable()) return null;
  try {
    const db = await openDb();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(scopeKey);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () =>
        reject(request.error ?? new Error("Draft read failed"));
    });
    return validateWorkspaceDraft(raw);
  } catch {
    return null;
  }
}

export async function deleteWorkspaceDraft(scopeKey: string): Promise<void> {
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
