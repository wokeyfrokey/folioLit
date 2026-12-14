import * as Y from "yjs";
import type {
  AstMutationEvent,
  CollaboratorPresence,
  PushLockResult,
  RealtimeDriver,
  RealtimeRoomConfig,
} from "@core/ports/realtime-driver.port";
import { DriverRegistry, driverRegistry } from "@core/registry/driver-registry";

export const YJS_PARTYKIT_DRIVER_ID = "yjs-partykit" as const;
export const LOCAL_ORIGIN = Symbol("mss:local");
export const SYSTEM_HYDRATE_ORIGIN = "system:hydrate" as const;

export interface YjsRealtimeDriverHandle extends RealtimeDriver {
  readonly doc: Y.Doc;
  readonly undoManager: Y.UndoManager;
  undo(): void;
  redo(): void;
  mutateFolder(folderId: string, payloadJson: string): void;
  mutateFile(fileId: string, payloadJson: string, filePath: string): void;
  mutateStickyNote(noteId: string, payloadJson: string): void;
  hydrateOnce(
    commitSha: string,
    folders: Record<string, string>,
    files: Record<string, string>
  ): boolean;
  getHydratedCommitSha(): string | null;
}

export function createYjsPartykitDriver(): YjsRealtimeDriverHandle {
  const doc = new Y.Doc();
  const metaMap = doc.getMap<string>("meta");
  const foldersMap = doc.getMap<string>("folders");
  const filesMap = doc.getMap<string>("files");
  const stickyMap = doc.getMap<string>("stickyNotes");
  const presenceMap = doc.getMap<CollaboratorPresence>("presence");
  const lockMap = doc.getMap<PushLockResult>("pushLock");

  const undoManager = new Y.UndoManager([foldersMap, filesMap, stickyMap], {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
  });

  const listeners = new Set<(event: AstMutationEvent) => void>();
  let currentConfig: RealtimeRoomConfig | null = null;

  const observer = (
    _events: Y.YEvent<Y.AbstractType<unknown>>[],
    tr: Y.Transaction
  ) => {
    const originType: AstMutationEvent["origin"] =
      tr.origin === LOCAL_ORIGIN
        ? "local"
        : tr.origin === SYSTEM_HYDRATE_ORIGIN
          ? "system"
          : "remote";

    const evt: AstMutationEvent = {
      origin: originType,
      affectedFilePaths: Array.from(filesMap.keys()),
      timestampMs: Date.now(),
    };
    for (const listener of listeners) {
      listener(evt);
    }
  };

  foldersMap.observeDeep(observer);
  filesMap.observeDeep(observer);
  stickyMap.observeDeep(observer);

  return {
    id: YJS_PARTYKIT_DRIVER_ID,
    displayName: "Yjs + PartyKit Multiplayer",
    doc,
    undoManager,

    async joinRoom(config: RealtimeRoomConfig): Promise<void> {
      currentConfig = config;
      presenceMap.set(config.clientId, {
        clientId: config.clientId,
        name: config.clientName,
        color: config.clientColor,
        lastSeenMs: Date.now(),
      });
    },

    onAstMutated(listener: (event: AstMutationEvent) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    updatePresence(presence: CollaboratorPresence): void {
      presenceMap.set(presence.clientId, {
        ...presence,
        lastSeenMs: Date.now(),
      });
    },

    async acquirePushLock(
      holderId: string,
      holderName: string
    ): Promise<PushLockResult> {
      const existing = lockMap.get("active");
      const now = Date.now();
      if (existing && existing.acquired && existing.expiresAtMs > now && existing.holderId !== holderId) {
        return existing;
      }
      const next: PushLockResult = {
        acquired: true,
        holderId,
        holderName,
        expiresAtMs: now + 30_000,
      };
      lockMap.set("active", next);
      return next;
    },

    async releasePushLock(holderId: string): Promise<void> {
      const existing = lockMap.get("active");
      if (!existing || existing.holderId === holderId) {
        lockMap.delete("active");
      }
    },

    broadcastBaseRevision(newCommitSha: string): void {
      doc.transact(() => {
        metaMap.set("hydratedCommitSha", newCommitSha);
      }, SYSTEM_HYDRATE_ORIGIN);
    },

    async leaveRoom(): Promise<void> {
      if (currentConfig) {
        presenceMap.delete(currentConfig.clientId);
      }
      foldersMap.unobserveDeep(observer);
      filesMap.unobserveDeep(observer);
      stickyMap.unobserveDeep(observer);
      undoManager.destroy();
    },

    undo(): void {
      undoManager.undo();
    },

    redo(): void {
      undoManager.redo();
    },

    mutateFolder(folderId: string, payloadJson: string): void {
      doc.transact(() => {
        foldersMap.set(folderId, payloadJson);
      }, LOCAL_ORIGIN);
    },

    mutateFile(fileId: string, payloadJson: string, _filePath: string): void {
      doc.transact(() => {
        filesMap.set(fileId, payloadJson);
      }, LOCAL_ORIGIN);
    },

    mutateStickyNote(noteId: string, payloadJson: string): void {
      doc.transact(() => {
        stickyMap.set(noteId, payloadJson);
      }, LOCAL_ORIGIN);
    },

    hydrateOnce(
      commitSha: string,
      folders: Record<string, string>,
      files: Record<string, string>
    ): boolean {
      if (metaMap.get("hydratedCommitSha") === commitSha) {
        return false;
      }
      doc.transact(() => {
        metaMap.set("hydratedCommitSha", commitSha);
        for (const [id, json] of Object.entries(folders)) {
          if (!foldersMap.has(id)) {
            foldersMap.set(id, json);
          }
        }
        for (const [id, json] of Object.entries(files)) {
          if (!filesMap.has(id)) {
            filesMap.set(id, json);
          }
        }
      }, SYSTEM_HYDRATE_ORIGIN);
      return true;
    },

    getHydratedCommitSha(): string | null {
      return metaMap.get("hydratedCommitSha") ?? null;
    },
  };
}

export function registerYjsPartykitDriver(
  registry: DriverRegistry = driverRegistry,
  setActive = false
): YjsRealtimeDriverHandle {
  const driver = createYjsPartykitDriver();
  registry.registerRealtime(driver, setActive);
  return driver;
}
