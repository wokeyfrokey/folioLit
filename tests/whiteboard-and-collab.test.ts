import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { createYjsPartykitDriver } from "@drivers/realtime/yjs-partykit/index";
import { createLocalSoloDriver } from "@drivers/realtime/local-solo/index";

describe("Yjs Multiplayer & Local-Solo Collab (T-CRDT-01..05)", () => {
  it("T-CRDT-01: two Yjs peers converge on deterministic Y.Map keys without duplication", async () => {
    const peerA = createYjsPartykitDriver();
    const peerB = createYjsPartykitDriver();

    expect(peerA.hydrateOnce("commit_1", { __default__: "{}" }, { f1: "v1" })).toBe(true);
    // Second hydration with same commitSha is idempotent
    expect(peerA.hydrateOnce("commit_1", { __default__: "{}" }, { f1: "v1" })).toBe(false);

    const updateA = Y.encodeStateAsUpdate(peerA.doc);
    Y.applyUpdate(peerB.doc, updateA);

    expect(peerB.getHydratedCommitSha()).toBe("commit_1");
    expect(peerB.doc.getMap("files").get("f1")).toBe("v1");

    await peerA.leaveRoom();
    await peerB.leaveRoom();
  });

  it("T-CRDT-02: Y.UndoManager tracks only LOCAL_ORIGIN so peer A undo never reverts peer B edits", async () => {
    const peerA = createYjsPartykitDriver();
    const peerB = createYjsPartykitDriver();

    peerA.mutateFile("fA", "local_A_v1", "A.dialogue");
    peerB.mutateFile("fB", "remote_B_v1", "B.dialogue");

    // Sync B -> A
    Y.applyUpdate(peerA.doc, Y.encodeStateAsUpdate(peerB.doc));
    expect(peerA.doc.getMap("files").get("fB")).toBe("remote_B_v1");

    // Peer A undoes its own local edit; B's edit remains untouched
    peerA.undo();
    expect(peerA.doc.getMap("files").get("fA")).toBeUndefined();
    expect(peerA.doc.getMap("files").get("fB")).toBe("remote_B_v1");

    await peerA.leaveRoom();
    await peerB.leaveRoom();
  });

  it("T-CRDT-03..04: acquirePushLock mutex blocks concurrent publishers and broadcastBaseRevision updates hydratedCommitSha", async () => {
    const driver = createYjsPartykitDriver();
    const lock1 = await driver.acquirePushLock("user_1", "Writer A");
    expect(lock1.acquired).toBe(true);

    const lock2 = await driver.acquirePushLock("user_2", "Writer B");
    expect(lock2.holderId).toBe("user_1");

    await driver.releasePushLock("user_1");
    const lock3 = await driver.acquirePushLock("user_2", "Writer B");
    expect(lock3.holderId).toBe("user_2");

    driver.broadcastBaseRevision("commit_2");
    expect(driver.getHydratedCommitSha()).toBe("commit_2");

    await driver.leaveRoom();
  });

  it("T-CRDT-05: LocalSoloDriver acquires pushLock cleanly for Offline Sandbox", async () => {
    const solo = createLocalSoloDriver();
    await solo.joinRoom({
      roomId: "sandbox",
      repoSlug: "local/sandbox",
      branch: "main",
      clientId: "solo",
      clientName: "Writer",
      clientColor: "#4F46E5",
    });
    const lock = await solo.acquirePushLock("solo", "Writer");
    expect(lock.acquired).toBe(true);
    await solo.leaveRoom();
  });
});
