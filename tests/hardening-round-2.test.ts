/**
 * Round 2 pre-production adversarial hardening — regression lock for the
 * fixes landed on `fix-hardening-round-2`:
 *   1.1 Idempotent `Create ~<name>` quick-fix (concurrent dangling portals).
 *   1.2 Structurally derived indentation on staged promotion (no drift).
 *   1.3 Narration colon/tag re-parse risk predicate (hint source of truth).
 *   2.1 Field-isolated undo coalescing (`speaker:` and `text:` keys).
 *   2.2 Undoable per-file revert (snapshot-then-rebase, not history wipe).
 *   3.1 Unified editable-target guard (INPUT/TEXTAREA/SELECT/contenteditable/
 *       combobox/listbox/dialog-closest) with no false positives.
 *
 * Runs under the `node` vitest environment — no DOM required, because the
 * editable-target check is duck-typed against Element/HTMLElement.
 */
import { describe, expect, it } from "vitest";
import {
  createMissingSection,
  findDanglingPortals,
  insertBeatsAtAnchor,
} from "@core/beat-mutations";
import type {
  BeatNode,
  ChoiceHubNode,
  ConditionNode,
  ScriptFileAST,
} from "@core/ast/narrative-ast";
import { DriverRegistry } from "@core/registry/driver-registry";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import { ScriptHistoryEngine } from "@studio/hooks/useScriptHistory";
import { isEditableTarget } from "@studio/utils/is-editable-target";
import { narrationReparseRisk } from "@studio/utils/narration-safety";
import { dialogueProseRows } from "@studio/whiteboard/canvas-graph";

const registry = new DriverRegistry();
registerGodotNathanHoadDialect(registry, true);

function parse(raw: string, fileName = "Round2.dialogue"): ScriptFileAST {
  return parseDialogueFile({
    fileId: `file-${fileName}`,
    folderId: "__default__",
    folderSlug: "",
    fileName,
    repoPath: `Resources/Dialogue Scripts/${fileName}`,
    baseBlobSha: null,
    rawText: raw,
  });
}

/** Duck-typed fake for isEditableTarget tests — no jsdom dependency. */
function fakeElement(opts: {
  tag?: string;
  editable?: boolean;
  roles?: string[];
}): EventTarget {
  const roleSet = new Set(opts.roles ?? []);
  return {
    tagName: opts.tag,
    isContentEditable: opts.editable === true,
    closest: (selector: string) => {
      const match = /^\[role="([^"]+)"\]$/.exec(selector);
      if (match && match[1] && roleSet.has(match[1])) {
        return { marker: true } as unknown as Element;
      }
      return null;
    },
  } as unknown as EventTarget;
}

describe("1.1 — Idempotent `Create ~<name>` quick-fix", () => {
  it("collapses rapid double-clicks and two dangling portals to a single header", () => {
    const raw = [
      "~ start",
      "\tNarrator: Go.",
      "\t=> secret_ending",
      "~ other",
      "\tNarrator: Also there.",
      "\t=> secret_ending",
      "",
    ].join("\n");
    const file = parse(raw);
    expect(findDanglingPortals(file).map((d) => d.targetTitle)).toEqual([
      "secret_ending",
      "secret_ending",
    ]);

    // First click creates it.
    const once = createMissingSection(file, "secret_ending");
    // Rapid second click on the SAME portal: no-op.
    const twice = createMissingSection(once, "secret_ending");
    // Third click coming from the OTHER portal, still same target: no-op.
    // The quick-fix passes the raw pill label (`~ secret_ending`), so the
    // leading-tilde form must also short-circuit.
    const pillForm = createMissingSection(twice, "  ~ secret_ending ");

    const headers = pillForm.sections.filter(
      (s) => s.title.trim() === "secret_ending"
    );
    expect(headers).toHaveLength(1);
    const emittedLines = emitDialogueFile(pillForm)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l === "~ secret_ending");
    expect(emittedLines).toHaveLength(1);
    expect(findDanglingPortals(pillForm)).toHaveLength(0);
  });

  it("leaves the AST identical when the section already exists (byte-equal emit)", () => {
    const raw = ["~ start", "\tNarrator: Go.", "\t=> existing", "", "~ existing", "\tNarrator: Done.", ""].join("\n");
    const file = parse(raw);
    const refixed = createMissingSection(file, "existing");
    expect(emitDialogueFile(refixed)).toBe(emitDialogueFile(file));
  });
});

describe("1.2 — Structural indentation on staged promotion (never drifts)", () => {
  it("promotes a nested ChoiceHub into a deep condition branch and re-emits at tree depth", () => {
    const target = parse(
      [
        "~ start",
        "\tif has_key",
        "\t\tNarrator: Locked.",
        "\telse",
        "\t\tNarrator: Open.",
        "",
      ].join("\n"),
      "Target.dialogue"
    );
    const cond = target.sections[0]?.body.find(
      (b): b is ConditionNode => b.kind === "condition"
    );
    expect(cond).toBeDefined();

    // Staged fragment: a hub with two options, each containing its own dialogue
    // line. Cloning + insertion must place every descendant one level deeper
    // than its parent — no stale source indentation retained.
    const staged = parse(
      [
        "~ start",
        "Nate: Pick one.",
        "\t- go left",
        "\t\tNarrator: Left.",
        "\t- go right",
        "\t\tNarrator: Right.",
        "",
      ].join("\n"),
      "Staged.dialogue"
    );
    const hub = staged.sections[0]?.body.find(
      (b): b is ChoiceHubNode => b.kind === "choice_hub"
    );
    expect(hub).toBeDefined();
    expect(hub?.options[0]?.body.length).toBe(1); // nested dialogue exists

    const promoted = insertBeatsAtAnchor(target, {
      sourceBeatUid: cond?.uid ?? "",
      sourceHandle: "branch-0",
      beats: [hub as BeatNode],
    });
    const emitted = emitDialogueFile(promoted);
    const lines = emitted.split(/\r?\n/);

    // In `~ start` (depth 1), `if has_key` at 1 tab, its branch body at 2 tabs.
    // The promoted hub sits at 2 tabs (same level as its branch-body siblings);
    // each option line stays at that same depth, and the option's NESTED
    // dialogue must be one level deeper at 3 tabs. The staged source file used
    // only 1 tab for `- go left` and 2 for its body — those deltas must not
    // leak through.
    const findLine = (needle: string): { text: string; tabs: number } | null => {
      for (const l of lines) {
        if (l.includes(needle)) {
          const m = /^\t*/.exec(l);
          return { text: l, tabs: m ? m[0].length : 0 };
        }
      }
      return null;
    };
    const ifLine = findLine("if has_key");
    const lockedLine = findLine("Narrator: Locked.");
    const hubOptionLeft = findLine("- go left");
    const nestedLeft = findLine("Narrator: Left.");

    expect(ifLine?.tabs).toBe(1);
    expect(lockedLine?.tabs).toBe(2);
    expect(hubOptionLeft?.tabs).toBe(2); // promoted sibling of `Narrator: Locked.`
    expect(nestedLeft?.tabs).toBe(3); // one deeper than the option line
    expect(hubOptionLeft?.tabs).toBeLessThan(nestedLeft?.tabs ?? Infinity);

    // Re-parse: structure survives, indentation is stable, and the nested
    // dialogue remains inside the option body (not a sibling at 2 tabs).
    const reparse = parse(emitted, "Target.dialogue");
    const reparsedCond = reparse.sections[0]?.body.find(
      (b): b is ConditionNode => b.kind === "condition"
    );
    const reparsedBranch = reparsedCond?.branches[0];
    const reparsedHub = reparsedBranch?.body.find(
      (b): b is ChoiceHubNode => b.kind === "choice_hub"
    );
    expect(reparsedHub?.options[0]?.body.some((b) => b.kind === "dialogue_line" && b.text.includes("Left."))).toBe(true);
  });
});

describe("1.3 — Narration colon / tag re-parse risk predicate", () => {
  it("flags a `Word: rest` narration first-line and a leading `#`", () => {
    expect(narrationReparseRisk("Wait: did you see #that?")).toBe(true);
    expect(narrationReparseRisk("Parent: look!")).toBe(true);
    expect(narrationReparseRisk("Nate: hi")).toBe(true); // classic trap
    expect(narrationReparseRisk("# a stray comment")).toBe(true);
    // Leading whitespace before the risk marker still triggers (parser
    // trimStart()s line.content before pattern tests).
    expect(narrationReparseRisk("   Nate: hi")).toBe(true);
    expect(narrationReparseRisk("\u00a0Nate: hi")).toBe(true); // nbsp-normalized
    // `7:30 PM!` is a genuine hazard too: SPEAKER_PATTERN's char class is
    // `[A-Za-z0-9_ ]`, so a leading digit run before a colon also re-reads as a
    // speaker (`speaker="7"`). The hint should fire.
    expect(narrationReparseRisk("7:30 PM!")).toBe(true);
  });

  it("does NOT flag safe narration (no colon in leading token / no leading #)", () => {
    expect(narrationReparseRisk("The door creaks open.")).toBe(false);
    expect(narrationReparseRisk("")).toBe(false);
    expect(narrationReparseRisk("   ")).toBe(false);
    expect(narrationReparseRisk("Trailing colon only:")).toBe(true); // `Word:` matches SPEAKER_PATTERN even without body
    expect(narrationReparseRisk("=> end")).toBe(false); // structural arrows are not speaker-shaped
    // Multi-line draft: only the FIRST line matters for the leading colon check.
    expect(narrationReparseRisk("Hello there.\nNarrator: ignored.")).toBe(false);
  });

  it("confirms the round-trip hazard the hint protects against (narration with leading `Name:`)", () => {
    // With an explicit speaker, prose colons are safe: parser splits on the
    // FIRST colon, which belongs to the speaker.
    const safe = parse(["~ start", "Nate: Wait: did you see #that?", ""].join("\n"));
    const safeLine = safe.sections[0]?.body[0];
    expect(safeLine?.kind).toBe("dialogue_line");
    if (safeLine?.kind === "dialogue_line") {
      expect(safeLine.speaker).toBe("Nate");
      expect(safeLine.text).toContain("Wait:");
    }
    // Emit + re-parse is byte-identical (structural round-trip preserved).
    expect(emitDialogueFile(safe)).toBe(
      emitDialogueFile(parse(emitDialogueFile(safe)))
    );

    // Without a speaker (narration), the same text re-reads as a speaker line.
    const narr = parse(["~ start", "Wait: did you see #that?", ""].join("\n"));
    const narrLine = narr.sections[0]?.body[0];
    expect(narrLine?.kind).toBe("dialogue_line");
    if (narrLine?.kind === "dialogue_line") {
      // Round-2 hazard reproduced: writer typed narration, parser gave them a
      // `speaker="Wait"` line — silent mutation. This is exactly what the
      // inline hint (`narrationColonRisk` in DialogueLineNode) warns about.
      expect(narrLine.speaker).toBe("Wait");
      expect(narrationReparseRisk("Wait: did you see #that?")).toBe(true);
    }
  });
});

describe("2.1 — Field-isolated undo coalescing", () => {
  it("speaker: and text: keys on the SAME beat do NOT coalesce across the 600ms window", () => {
    const h = new ScriptHistoryEngine();
    // First push (text field).
    expect(
      h.recordSnapshot("f", { ast: { t: "text-1" } as never, stagedNodes: [] }, {
        coalesceKey: "text:b1",
        now: 1_000,
      })
    ).toBe("pushed");
    // Same-field second push inside the window: coalesces.
    expect(
      h.recordSnapshot("f", { ast: { t: "text-2" } as never, stagedNodes: [] }, {
        coalesceKey: "text:b1",
        now: 1_100,
      })
    ).toBe("coalesced");
    // Cross-field push on the SAME beat within the window: MUST push (this is
    // exactly the Round 2 fix — pre-patch it collapsed into one undo step).
    expect(
      h.recordSnapshot("f", { ast: { t: "speaker-1" } as never, stagedNodes: [] }, {
        coalesceKey: "speaker:b1",
        now: 1_150,
      })
    ).toBe("pushed");
    // Then back to text on the same beat: pushes again (last key switched).
    expect(
      h.recordSnapshot("f", { ast: { t: "text-3" } as never, stagedNodes: [] }, {
        coalesceKey: "text:b1",
        now: 1_200,
      })
    ).toBe("pushed");
    // 4 record calls → 3 retained steps (the 2nd coalesced into the 1st).
    expect(h.depth("f").past).toBe(3);
  });

  it("isolates rapid edits across different beats even with the same field", () => {
    const h = new ScriptHistoryEngine();
    h.recordSnapshot("f", { ast: { t: "a" } as never, stagedNodes: [] }, { coalesceKey: "text:b1", now: 1_000 });
    h.recordSnapshot("f", { ast: { t: "b" } as never, stagedNodes: [] }, { coalesceKey: "text:b2", now: 1_010 });
    h.recordSnapshot("f", { ast: { t: "c" } as never, stagedNodes: [] }, { coalesceKey: "text:b3", now: 1_020 });
    expect(h.depth("f").past).toBe(3);
  });
});

describe("2.2 — Undoable per-file revert (snapshot before baseline rebase)", () => {
  it("Ctrl/Cmd+Z after a revert restores both the edited AST and staged nodes", () => {
    const h = new ScriptHistoryEngine();
    const editedAst = { tag: "edited" } as unknown as ScriptFileAST;
    const editedStaged = [{ id: "staged:1", beats: [], position: { x: 0, y: 0 } }] as never;
    const baselineAst = { tag: "baseline" } as unknown as ScriptFileAST;

    // Pre-patch behaviour: handleRevertFile called `clear(fileId)` here, wiping
    // the stack. Post-patch behaviour: it pushes a snapshot of the pre-revert
    // state BEFORE rebasing.
    h.recordSnapshot("intro.dialogue", {
      ast: editedAst,
      stagedNodes: editedStaged,
    });

    // Simulated revert applied: file is now at baseline; no staged nodes cleared.
    expect(h.canUndo("intro.dialogue")).toBe(true);
    const restored = h.undoSnapshot("intro.dialogue", {
      ast: baselineAst,
      stagedNodes: [],
    });
    expect(restored?.ast).toBe(editedAst);
    expect(restored?.stagedNodes).toBe(editedStaged);

    // Redo goes back to the baseline the revert produced.
    const forward = h.redoSnapshot("intro.dialogue", {
      ast: editedAst,
      stagedNodes: editedStaged,
    });
    expect(forward?.ast).toBe(baselineAst);
  });
});

describe("3.1 — Unified editable-target guard", () => {
  it("returns true for every widget that owns keystrokes", () => {
    expect(isEditableTarget(fakeElement({ tag: "INPUT" }))).toBe(true);
    expect(isEditableTarget(fakeElement({ tag: "TEXTAREA" }))).toBe(true);
    // SELECT was the real leak in the wire-delete capture listener pre-fix:
    // `instanceof HTMLTextAreaElement` etc. missed it entirely.
    expect(isEditableTarget(fakeElement({ tag: "SELECT" }))).toBe(true);
    expect(isEditableTarget(fakeElement({ editable: true }))).toBe(true);
    expect(isEditableTarget(fakeElement({ roles: ["combobox"] }))).toBe(true);
    expect(isEditableTarget(fakeElement({ roles: ["listbox"] }))).toBe(true);
    expect(isEditableTarget(fakeElement({ roles: ["dialog"] }))).toBe(true);
  });

  it("returns false for canvas-owned surfaces (so V/H/Ctrl+\\ still fire)", () => {
    expect(isEditableTarget(fakeElement({ tag: "DIV" }))).toBe(false);
    expect(isEditableTarget(fakeElement({ tag: "BODY" }))).toBe(false);
    expect(isEditableTarget(fakeElement({ tag: "SPAN" }))).toBe(false);
    // Case-sensitive tagName (matches the DOM spec).
    expect(isEditableTarget(fakeElement({ tag: "input" }))).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
    // Unknown role — an arbitrary div with role="presentation" — must NOT
    // block shortcuts.
    expect(isEditableTarget(fakeElement({ roles: ["presentation"] }))).toBe(false);
  });
});

describe("4 — Auto-grow prose rows stay scoped to the row (regression lock)", () => {
  // The concrete production code path lives in `InlineProse`'s useLayoutEffect,
  // keyed on `[value, rows]` and guarded by a `clientWidth !== lastWidth`
  // ResizeObserver. This test asserts the invariant we depend on: prose row
  // count is a pure function of a single row's own text, so an edit to one
  // dialogue line never recomputes sibling row heights (no scrollHeight storm).
  it("dialogueProseRows is stable per-row (identical text → identical count, no churn)", () => {
    const a = dialogueProseRows("one line");
    const b = dialogueProseRows("one line");
    expect(a).toBe(b); // stable → effect dep on [value, rows] doesn't churn siblings
  });

  it("grows only with the row's own content (sibling edits are irrelevant)", () => {
    const single = dialogueProseRows("one line");
    const triple = dialogueProseRows("first\nsecond\nthird");
    expect(triple).toBeGreaterThan(single);
    const long = dialogueProseRows("a".repeat(500));
    expect(Number.isFinite(long)).toBe(true);
    expect(long).toBeGreaterThanOrEqual(single);
  });
});
