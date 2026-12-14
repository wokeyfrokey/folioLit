import type {
  AstMutationEvent,
  CollaboratorPresence,
  PushLockResult,
  RealtimeDriver,
  RealtimeRoomConfig,
} from "@core/ports/realtime-driver.port";
import { DriverRegistry, driverRegistry } from "@core/registry/driver-registry";

export const LOCAL_SOLO_DRIVER_ID = "local-solo" as const;

export function createLocalSoloDriver(): RealtimeDriver {
  const listeners = new Set<(event: AstMutationEvent) => void>();

  return {
    id: LOCAL_SOLO_DRIVER_ID,
    displayName: "Local Solo (Offline Sandbox)",

    async joinRoom(_config: RealtimeRoomConfig): Promise<void> {
      // No-op in local solo mode
    },

    onAstMutated(listener: (event: AstMutationEvent) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    updatePresence(_presence: CollaboratorPresence): void {
      // Single-user mode
    },

    async acquirePushLock(
      holderId: string,
      holderName: string
    ): Promise<PushLockResult> {
      return {
        acquired: true,
        holderId,
        holderName,
        expiresAtMs: Date.now() + 30_000,
      };
    },

    async releasePushLock(_holderId: string): Promise<void> {
      // No-op
    },

    broadcastBaseRevision(_newCommitSha: string): void {
      // No-op
    },

    async leaveRoom(): Promise<void> {
      listeners.clear();
    },
  };
}

export function registerLocalSoloDriver(
  registry: DriverRegistry = driverRegistry,
  setActive = false
): RealtimeDriver {
  const driver = createLocalSoloDriver();
  registry.registerRealtime(driver, setActive);
  return driver;
}
