import { describe, expect, it } from "vitest";
import {
  pickNearestSlot,
  slotDistance,
  type SlotCandidate,
} from "@studio/whiteboard/drop-magnet";

const cardA: SlotCandidate[] = [
  { nodeId: "a", position: "before", slotY: 100, left: 200, right: 500 },
  { nodeId: "a", position: "after", slotY: 180, left: 200, right: 500 },
];
const cardB: SlotCandidate[] = [
  { nodeId: "b", position: "before", slotY: 240, left: 200, right: 500 },
  { nodeId: "b", position: "after", slotY: 320, left: 200, right: 500 },
];
const ALL = [...cardA, ...cardB];

describe("slotDistance reach", () => {
  it("is zero-cost inside the card span on the slot line", () => {
    expect(slotDistance(cardA[1]!, 350, 180)).toBe(0);
  });
  it("refuses points beyond the perpendicular reach", () => {
    expect(slotDistance(cardA[1]!, 350, 180 + 97)).toBe(Infinity);
  });
  it("refuses points far past the card's horizontal extent", () => {
    expect(slotDistance(cardA[1]!, 100, 180)).toBe(Infinity);
  });
  it("forgivingly accepts mid-gap points", () => {
    // 30px into the gap between a.after (180) and b.before (240).
    expect(slotDistance(cardA[1]!, 350, 210)).toBeLessThan(Infinity);
    expect(slotDistance(cardB[0]!, 350, 210)).toBeLessThan(Infinity);
  });
});

describe("pickNearestSlot", () => {
  it("picks the nearest slot above/below the mid-gap", () => {
    expect(pickNearestSlot(ALL, 350, 200)?.nodeId).toBe("a");
    expect(pickNearestSlot(ALL, 350, 200)?.position).toBe("after");
    expect(pickNearestSlot(ALL, 350, 228)?.nodeId).toBe("b");
    expect(pickNearestSlot(ALL, 350, 228)?.position).toBe("before");
  });
  it("returns null when nothing is in reach", () => {
    expect(pickNearestSlot(ALL, 350, 600)).toBeNull();
    expect(pickNearestSlot([], 350, 200)).toBeNull();
  });
  it("hysteresis keeps the held slot when the cursor nudges across the boundary", () => {
    // 4px past the geometric boundary (210): closest is b.before by 2px of
    // score, but the held a.after stays lit → no strobing.
    const held = { nodeId: "a", position: "after" as const };
    expect(pickNearestSlot(ALL, 350, 214, held)?.nodeId).toBe("a");
  });
  it("hysteresis releases once the cursor commits to the other slot", () => {
    const held = { nodeId: "a", position: "after" as const };
    expect(pickNearestSlot(ALL, 350, 238, held)?.nodeId).toBe("b");
  });
  it("drops the held slot when it leaves reach entirely", () => {
    const held = { nodeId: "a", position: "after" as const };
    // Way below b: a.after is out of reach, b.after wins cleanly.
    expect(pickNearestSlot(ALL, 350, 318, held)?.nodeId).toBe("b");
  });
  it("lateral overhang still snaps inside the forgiving band", () => {
    // 40px to the LEFT of the cards, on a's bottom edge line.
    const slot = pickNearestSlot(ALL, 160, 180);
    expect(slot?.nodeId).toBe("a");
    expect(slot?.position).toBe("after");
  });
});
