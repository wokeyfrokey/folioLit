import type { SemanticUid } from "../ast/narrative-ast";

export interface RealtimeRoomConfig {
  roomId: string;
  repoSlug: string;
  branch: string;
  clientId: string;
  clientName: string;
  clientColor: string;
}

export interface CollaboratorPresence {
  clientId: string;
  name: string;
  color: string;
  activeFolderId?: string;
  activeFilePath?: string;
  activeNodeUid?: SemanticUid;
  cursor?: { x: number; y: number };
  lastSeenMs: number;
}

export interface AstMutationEvent {
  origin: "local" | "remote" | "system";
  affectedFilePaths: string[];
  timestampMs: number;
}

export interface PushLockResult {
  acquired: boolean;
  holderId: string;
  holderName: string;
  expiresAtMs: number;
}

export interface RealtimeDriver {
  readonly id: string;
  readonly displayName: string;

  joinRoom(config: RealtimeRoomConfig): Promise<void>;

  onAstMutated(listener: (event: AstMutationEvent) => void): () => void;

  updatePresence(presence: CollaboratorPresence): void;

  acquirePushLock(
    holderId: string,
    holderName: string
  ): Promise<PushLockResult>;

  releasePushLock(holderId: string): Promise<void>;

  broadcastBaseRevision(newCommitSha: string): void;

  leaveRoom(): Promise<void>;
}
