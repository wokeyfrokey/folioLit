import type {
  BeatNode,
  ChoiceHubNode,
  ChoiceOptionModel,
  ConditionBranch,
  ConditionNode,
  DialogueLineNode,
  NarrativeProjectAST,
  ScriptFileAST,
  TitleSectionNode,
} from "@core/ast/narrative-ast";
import { createSyntheticSpan, markSpanDirty } from "@core/ast/source-span";
import { driverRegistry } from "@core/registry/driver-registry";
import { deriveDialogueIdentity, findExpressionTag, sectionUidForBeat } from "./canvas-graph";

/**
 * Pure, index-safe CST mutations used by the whiteboard's `+` affordances.
 *
 * Every helper returns a new `ScriptFileAST` so React state stays immutable,
 * derived edges stay in sync, and the lossless emitter can re-derive the
 * `.dialogue` text immediately (live local draft sync before anything is
 * published to GitHub).
 */

function syntheticSpan(file: ScriptFileAST) {
  return createSyntheticSpan(file.indentUnit, file.lineEnding);
}

function commit(
  file: ScriptFileAST,
  sections: TitleSectionNode[],
  preamble?: BeatNode[]
): ScriptFileAST {
  const next: ScriptFileAST = {
    ...file,
    sections,
    ...(preamble ? { preamble } : {}),
    dirty: true,
  };
  const rebuild = driverRegistry.getActiveDialect().rebuildEdges;
  return { ...next, edges: rebuild ? rebuild(next) : next.edges };
}

/** Looks a beat up anywhere in the file, including nested option/branch bodies. */
export function findBeatInFile(
  file: ScriptFileAST,
  beatUid: string
): BeatNode | null {
  if (beatUid.startsWith("title_")) {
    return null;
  }
  let found: BeatNode | null = null;
  const walk = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      if (found) {
        return;
      }
      if (node.uid === beatUid) {
        found = node;
        return;
      }
      if (node.kind === "choice_hub") {
        for (const option of node.options) walk(option.body);
      } else if (node.kind === "condition") {
        for (const branch of node.branches) walk(branch.body);
      }
    }
  };
  walk(file.preamble);
  for (const section of file.sections) {
    walk(section.body);
    if (found) {
      return found;
    }
  }
  return found;
}

/** Immutably rewrites the beat subtree of one section. */
function mapBeatTree(
  section: TitleSectionNode,
  targetUid: string,
  replace: (node: BeatNode) => BeatNode
): TitleSectionNode {
  const walk = (nodes: readonly BeatNode[]): BeatNode[] =>
    nodes.map((node) => {
      if (node.uid === targetUid) {
        return replace(node);
      }
      if (node.kind === "choice_hub") {
        return {
          ...node,
          options: node.options.map((option) => ({
            ...option,
            body: walk(option.body),
          })),
        };
      }
      if (node.kind === "condition") {
        return {
          ...node,
          branches: node.branches.map((branch) => ({
            ...branch,
            body: walk(branch.body),
          })),
        };
      }
      return node;
    });

  return { ...section, body: walk(section.body) };
}

function mapAllSections(
  file: ScriptFileAST,
  mutate: (section: TitleSectionNode) => TitleSectionNode
): TitleSectionNode[] {
  return file.sections.map(mutate);
}

/**
 * Inserts `beat` directly after `sourceUid`. Works for nested option/branch
 * beats and for `title_<sectionUid>` anchors (insert at section start), so a
 * `+` click never silently targets the first match in the file.
 */
export function insertBeatAfter(
  file: ScriptFileAST,
  sourceUid: string,
  beat: BeatNode,
  where: "before" | "after" = "after"
): ScriptFileAST {
  let changed = false;
  const walk = (nodes: readonly BeatNode[]): BeatNode[] => {
    const next: BeatNode[] = [];
    for (const node of nodes) {
      if (node.uid === sourceUid) {
        next.push(...(where === "before" ? [beat, node] : [node, beat]));
        changed = true;
        continue;
      }
      if (node.kind === "choice_hub") {
        next.push({
          ...node,
          options: node.options.map((option) => ({
            ...option,
            body: walk(option.body),
          })),
        });
        continue;
      }
      if (node.kind === "condition") {
        next.push({
          ...node,
          branches: node.branches.map((branch) => ({
            ...branch,
            body: walk(branch.body),
          })),
        });
        continue;
      }
      next.push(node);
    }
    return next;
  };

  const titleMatch = /^title_(.+)$/.exec(sourceUid);
  if (titleMatch) {
    const sectionUid = titleMatch[1] ?? "";
    const sections = file.sections.map((section) =>
      section.uid === sectionUid ? { ...section, body: [beat, ...section.body] } : section
    );
    if (sections.some((section, index) => section !== file.sections[index])) {
      return commit(file, sections);
    }
    return file;
  }

  const sections = mapAllSections(file, (section) => {
    const body = walk(section.body);
    return changed ? { ...section, body } : section;
  });

  return changed ? commit(file, sections) : file;
}

/** Appends a fresh `- Option` row with its own deterministic `option-<n>` handle. */
export function appendChoiceOption(
  file: ScriptFileAST,
  hubUid: string,
  text = "New Option"
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, hubUid, (node) => {
      if (node.kind !== "choice_hub") {
        return node;
      }
      changed = true;
      const index = node.options.length;
      const option: ChoiceOptionModel = {
        uid: `${node.uid}::option::${index}`,
        text: `${text} ${index + 1}`,
        tags: [],
        guardExpr: "",
        inlineJumpTarget: null,
        body: [],
        span: syntheticSpan(file),
      };
      return { ...node, options: [...node.options, option] };
    })
  );
  return changed ? commit(file, sections) : file;
}

/**
 * Appends an `elif` / `else` branch to a condition gate. New `elif` branches are
 * inserted before an existing `else` so the fallthrough stays last, and every
 * branch keeps its own index-stable `branch-<n>` handle.
 */
export function appendConditionBranch(
  file: ScriptFileAST,
  conditionUid: string,
  keyword: Exclude<ConditionBranch["branchKind"], "random_weight"> = "elif",
  conditionExpr = 'StoryState.has_flag("new_flag")'
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, conditionUid, (node) => {
      if (node.kind !== "condition") {
        return node;
      }
      const elseIndex = node.branches.findIndex(
        (entry) => entry.branchKind === "else"
      );
      // A condition gate only ever has one `else` fallthrough.
      if (keyword === "else" && elseIndex !== -1 && node.mode !== "random_weight") {
        return node;
      }
      changed = true;
      const branchKind: ConditionBranch["branchKind"] =
        node.mode === "random_weight" ? "random_weight" : keyword;
      const branch: ConditionBranch = {
        branchKind,
        conditionExpr: branchKind === "else" ? "" : conditionExpr,
        ...(branchKind === "random_weight" ? { weight: 1 } : {}),
        body: [],
        span: syntheticSpan(file),
      };
      const branches = [...node.branches];
      if (branchKind === "else" || elseIndex === -1) {
        branches.push(branch);
      } else {
        branches.splice(elseIndex, 0, branch);
      }
      return { ...node, branches };
    })
  );
  return changed ? commit(file, sections) : file;
}

/** Wires a choice option row onto a jump target (section, file or `END`). */
export function setOptionTarget(
  file: ScriptFileAST,
  hubUid: string,
  optionIndex: number,
  targetRaw: string | null
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, hubUid, (node) => {
      if (node.kind !== "choice_hub") {
        return node;
      }
      const option = node.options[optionIndex];
      if (!option) {
        return node;
      }
      if (option.inlineJumpTarget === targetRaw && option.span.dirty) {
        return node;
      }
      changed = true;
      const options = node.options.map((entry, index) =>
        index === optionIndex
          ? { ...entry, inlineJumpTarget: targetRaw, span: markSpanDirty(entry.span) }
          : entry
      );
      return { ...node, options };
    })
  );
  return changed ? commit(file, sections) : file;
}

/** Clears the dirty flag on one beat (any depth) so the verbatim span returns. */
export function revertBeat(file: ScriptFileAST, beatUid: string): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, beatUid, (node) => {
      changed = true;
      return { ...node, span: { ...node.span, dirty: false } };
    })
  );
  return changed ? { ...file, sections } : file;
}

/** Updates dialogue prose and flags only that span dirty (surgical emit). */
export function updateBeatText(
  file: ScriptFileAST,
  beatUid: string,
  newText: string
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, beatUid, (node) => {
      if (node.kind !== "dialogue_line") {
        return node;
      }
      // Re-committing identical prose onto an already-dirty beat (e.g. the
      // blur flush that follows an Enter commit) is invisible: skip it so it
      // never consumes a history slot or forces a canvas re-render.
      if (node.text === newText && node.span.dirty) {
        return node;
      }
      changed = true;
      return { ...node, text: newText, span: markSpanDirty(node.span) };
    })
  );
  return changed ? { ...file, sections, dirty: true } : file;
}

/** Updates a beat's expression/condition text without touching sibling nodes. */
export function updateBranchCondition(
  file: ScriptFileAST,
  conditionUid: string,
  branchIndex: number,
  conditionExpr: string
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, conditionUid, (node) => {
      if (node.kind !== "condition") {
        return node;
      }
      const branch = node.branches[branchIndex];
      if (!branch || branch.branchKind === "else") {
        return node;
      }
      // Same expression on an already-dirty branch (blur after live typing)
      // is a no-op — never snapshot it into undo history.
      if (branch.conditionExpr === conditionExpr && branch.span.dirty) {
        return node;
      }
      changed = true;
      const branches = node.branches.map((entry, index) =>
        index === branchIndex
          ? { ...entry, conditionExpr, span: markSpanDirty(entry.span) }
          : entry
      );
      return { ...node, branches };
    })
  );
  return changed ? commit(file, sections) : file;
}

/**
 * Removes one branch from a condition gate.
 *
 * The branch's own body is dropped with it (those beats would otherwise be
 * orphaned), and a gate must keep at least one branch, so the last remaining
 * branch is left untouched. Because handles are index-derived (`branch-<n>`), the
 * surviving branches renumber and `rebuildEdges` reattaches their wires.
 */
export function removeConditionBranch(
  file: ScriptFileAST,
  conditionUid: string,
  branchIndex: number
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, conditionUid, (node) => {
      if (node.kind !== "condition") {
        return node;
      }
      if (node.branches.length <= 1 || !node.branches[branchIndex]) {
        return node;
      }
      changed = true;
      const branches = node.branches.filter((_, index) => index !== branchIndex);
      return { ...node, branches, span: markSpanDirty(node.span) };
    })
  );
  return changed ? commit(file, sections) : file;
}

/**
 * Rewrites an existing `do Owner.func(...)` mutation in place — used when the
 * writer re-opens the typed parameter configurator on a function card. Only the
 * targeted beat changes; its span is marked dirty so the emitter recompiles it.
 */
export function updateFunctionCall(
  file: ScriptFileAST,
  beatUid: string,
  callee: string,
  args: readonly string[]
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, beatUid, (node) => {
      if (node.kind !== "function_call") {
        return node;
      }
      changed = true;
      // Keep whatever DM3 keyword the line already used (`set` would change the
      // statement's meaning, so only call-style keywords are preserved).
      const keyword = /^(do|call|wait|speed)\b/.exec(node.rawExpression)?.[1] ?? "do";
      const rawExpression = `${keyword} ${callee}(${args.join(", ")})`;
      return {
        ...node,
        callee,
        args: [...args],
        rawExpression,
        span: { ...node.span, rawText: rawExpression, dirty: true },
      };
    })
  );
  return changed ? commit(file, sections) : file;
}

/**
 * Inline dialogue-block editing (whiteboard-first authoring).
 *
 * `updateBeatText` already rewrites prose, but a writer editing a card needs the
 * *whole* beat: who speaks, which expression/tag, which option label. Every
 * helper here marks the beat's span dirty so the lossless emitter re-compiles
 * just that line, keeping untouched lines byte-for-byte identical, and returns a
 * new `ScriptFileAST` so Split View, Debug Diff and the Script Sheet drawer all
 * re-derive the local `.dialogue` draft immediately — still nothing to GitHub.
 */

/** `Jas [#Smirk]: hi` parses as an empty speaker with the name stuck in the prose. */
function adoptDerivedSpeaker(
  node: DialogueLineNode,
  patch: { speaker?: string; text?: string }
): { speaker: string; text: string } {
  const identity = deriveDialogueIdentity(node);
  return {
    speaker: patch.speaker !== undefined ? patch.speaker : identity.speaker,
    text: patch.text !== undefined ? collapseProse(patch.text) : identity.text,
  };
}

/** Prose lives on one physical line, so soft breaks become single spaces. */
function collapseProse(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * Writes a derived `Jas [#Smirk]: line` speaker back into the AST fields.
 *
 * The parser leaves such a line speaker-less (the name sits inside the prose, in
 * front of the tag), and the lossless emitter rebuilds a dirty line from
 * `speaker` + `text`. Materialising the identity first is what stops an
 * expression or tag edit from silently dropping the speaker when the line is
 * re-emitted; untouched lines keep their original bytes either way.
 */
function resolveIdentity(node: DialogueLineNode): DialogueLineNode {
  const identity = deriveDialogueIdentity(node);
  if (!identity.derived) {
    return node;
  }
  return { ...node, speaker: identity.speaker, text: identity.text };
}

/**
 * Patches a dialogue line's speaker and/or prose in one commit. An empty speaker
 * is meaningful: it renders as narration (`Just prose.`), not a missing value.
 */
export function editDialogueBeat(
  file: ScriptFileAST,
  beatUid: string,
  patch: { speaker?: string; text?: string }
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, beatUid, (node) => {
      if (node.kind !== "dialogue_line") {
        return node;
      }
      const next = adoptDerivedSpeaker(node, patch);
      const speaker = next.speaker.trim();
      if (speaker === node.speaker && next.text === node.text) {
        return node;
      }
      changed = true;
      return {
        ...node,
        speaker,
        text: next.text,
        // A derived `Name : prose` line becomes a real speaker field, so the
        // prose no longer carries the name it was read out of.
        span: markSpanDirty(node.span),
      };
    })
  );
  return changed ? commit(file, sections) : file;
}

/**
 * Writes the expression tag (`[#Smirk]`) of a dialogue line, creating, replacing
 * or removing whichever valueless tag the canvas presents as the expression.
 */
export function setBeatExpression(
  file: ScriptFileAST,
  beatUid: string,
  expression: string
): ScriptFileAST {
  const wanted = expression.replace(/^[#\[\]]+|[#\[\]]+$/g, "").trim();
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, beatUid, (node) => {
      if (node.kind !== "dialogue_line") {
        return node;
      }
      const current = findExpressionTag(node.tags);
      const currentName = current
        ? current.value.length > 0
          ? current.value
          : current.key
        : "";
      if (currentName === wanted) {
        return node;
      }
      changed = true;
      const base = resolveIdentity(node);
      if (wanted.length === 0) {
        return {
          ...base,
          tags: current ? base.tags.filter((tag) => tag !== current) : base.tags,
          span: markSpanDirty(base.span),
        };
      }
      if (current) {
        return {
          ...base,
          tags: base.tags.map((tag) =>
            tag === current ? { key: wanted, value: "", raw: "" } : tag
          ),
          span: markSpanDirty(base.span),
        };
      }
      return {
        ...base,
        tags: [{ key: wanted, value: "", raw: "" }, ...base.tags],
        span: markSpanDirty(base.span),
      };
    })
  );
  return changed ? commit(file, sections) : file;
}

/** Appends a `[#key:value]` tag to a dialogue line (`+ Tag` on the card). */
export function addBeatTag(
  file: ScriptFileAST,
  beatUid: string,
  key: string,
  value = ""
): ScriptFileAST {
  const tagKey = key.replace(/^[#\[\]:]+|[#\[\]]+$/g, "").trim();
  if (tagKey.length === 0) {
    return file;
  }
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, beatUid, (node) => {
      if (node.kind !== "dialogue_line") {
        return node;
      }
      if (node.tags.some((tag) => tag.key === tagKey)) {
        return node;
      }
      changed = true;
      const base = resolveIdentity(node);
      return {
        ...base,
        tags: [...base.tags, { key: tagKey, value: value.trim(), raw: "" }],
        span: markSpanDirty(base.span),
      };
    })
  );
  return changed ? commit(file, sections) : file;
}

/** Drops one tag from a dialogue line by key. */
export function removeBeatTag(
  file: ScriptFileAST,
  beatUid: string,
  key: string
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, beatUid, (node) => {
      if (node.kind !== "dialogue_line") {
        return node;
      }
      const kept = node.tags.filter((tag) => tag.key !== key);
      if (kept.length === node.tags.length) {
        return node;
      }
      changed = true;
      const base = resolveIdentity(node);
      return { ...base, tags: kept, span: markSpanDirty(base.span) };
    })
  );
  return changed ? commit(file, sections) : file;
}

/** Renames a choice option's player-facing label, addressed by option uid. */
export function editChoiceOptionText(
  file: ScriptFileAST,
  hubUid: string,
  optionUid: string,
  text: string
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, hubUid, (node) => {
      if (node.kind !== "choice_hub") {
        return node;
      }
      const index = node.options.findIndex((option) => option.uid === optionUid);
      if (index < 0) {
        return node;
      }
      const option = node.options[index]!;
      const nextText = collapseProse(text);
      if (option.text === nextText) {
        return node;
      }
      changed = true;
      const options = node.options.map((entry, entryIndex) =>
        entryIndex === index
          ? { ...entry, text: nextText, span: markSpanDirty(entry.span) }
          : entry
      );
      return { ...node, options, span: markSpanDirty(node.span) };
    })
  );
  return changed ? commit(file, sections) : file;
}

/** Retargets a `=> section` / `=> file/section` portal beat and rewires it. */
export function editPortalTarget(
  file: ScriptFileAST,
  beatUid: string,
  targetRaw: string
): ScriptFileAST {
  // Writers paste the whole arrow, with stray spaces: normalise before compare so
  // re-typing the current target stays a no-op instead of marking the file dirty.
  const target = targetRaw.trim().replace(/^=>+\s*/, "").trim();
  if (target.length === 0) {
    return file;
  }
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, beatUid, (node) => {
      if (node.kind !== "portal_jump") {
        return node;
      }
      if (node.targetRaw === target) {
        return node;
      }
      changed = true;
      const slash = target.indexOf("/");
      const title = slash >= 0 ? target.slice(slash + 1) : target;
      return {
        ...node,
        targetRaw: target,
        ...(slash >= 0 ? { targetFile: target.slice(0, slash) } : {}),
        ...(title.length > 0 ? { targetTitle: title } : {}),
        span: markSpanDirty(node.span),
      };
    })
  );
  return changed ? commit(file, sections) : file;
}

/** Edits a `# comment` beat's text. */
export function editCommentText(
  file: ScriptFileAST,
  beatUid: string,
  text: string
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, beatUid, (node) => {
      if (node.kind !== "comment_trivia" || node.isBlankLine) {
        return node;
      }
      const stripped = collapseProse(text).replace(/^#+\s*/, "").trim();
      // The AST keeps a comment's text verbatim after the `#` and the emitter
      // writes `#${text}`, so the space the dialect parsed is part of the value.
      const next = stripped.length > 0 ? ` ${stripped}` : "";
      if (next === node.text) {
        return node;
      }
      changed = true;
      return { ...node, text: next, span: markSpanDirty(node.span) };
    })
  );
  return changed ? commit(file, sections) : file;
}

/** Deterministic uid for studio-authored beats (never index- or time-based collisions). */
export function makeSyntheticBeatUid(
  parentUid: string,
  kind: string,
  index: number
): string {
  return `${parentUid}::${kind}::${index}`;
}

/** Convenience for callers that only know the project, not the file object. */
export function replaceFileInProject(
  project: NarrativeProjectAST,
  fileId: string,
  file: ScriptFileAST
): NarrativeProjectAST {
  return { ...project, files: { ...project.files, [fileId]: file } };
}

export function isChoiceHub(node: BeatNode): node is ChoiceHubNode {
  return node.kind === "choice_hub";
}

export function isConditionNode(node: BeatNode): node is ConditionNode {
  return node.kind === "condition";
}

/**
 * Deletes one beat anywhere in the file: preamble, section body, or nested
 * option/branch body. Every sibling beat and their spans stay byte-identical,
 * and `commit()` re-derives the edge list so wires, TOC and the emitted
 * `.dialogue` draft all shrink with the removed line (a line the writer added
 * in-studio simply disappears; a parsed line falls back to the baseline).
 */
export function removeBeat(file: ScriptFileAST, beatUid: string): ScriptFileAST {
  const removeFrom = (
    nodes: readonly BeatNode[]
  ): { nodes: BeatNode[]; changed: boolean } => {
    let changed = false;
    const out: BeatNode[] = [];
    for (const node of nodes) {
      if (node.uid === beatUid) {
        changed = true;
        continue;
      }
      if (node.kind === "choice_hub") {
        out.push({
          ...node,
          options: node.options.map((option) => {
            const inner = removeFrom(option.body);
            changed = changed || inner.changed;
            return inner.changed ? { ...option, body: inner.nodes } : option;
          }),
        });
        continue;
      }
      if (node.kind === "condition") {
        out.push({
          ...node,
          branches: node.branches.map((branch) => {
            const inner = removeFrom(branch.body);
            changed = changed || inner.changed;
            return inner.changed ? { ...branch, body: inner.nodes } : branch;
          }),
        });
        continue;
      }
      out.push(node);
    }
    return { nodes: out, changed };
  };

  const preamble = removeFrom(file.preamble);
  const sections = file.sections.map((section) => {
    const body = removeFrom(section.body);
    return body.changed ? { ...section, body: body.nodes } : section;
  });
  const sectionsChanged = sections.some(
    (section, index) => section !== file.sections[index]
  );
  if (!preamble.changed && !sectionsChanged) {
    return file;
  }

  const withPreamble = preamble.changed
    ? { ...file, preamble: preamble.nodes }
    : file;
  return commit(withPreamble, sections);
}

/* ------------------------------------------------------------------ */
/*  Blender-style socket rewiring (CST-driven, single outgoing slot)   */
/* ------------------------------------------------------------------ */

/**
 * A socket drop expressed entirely in canvas ids. The canvas translates
 * grouped dialogue cards to their LAST row uid before calling in, so the
 * engine always addresses a real beat; `option-<n>` / `branch-<n>` handles
 * keep their fork identity untouched.
 */
export interface SocketConnection {
  /** Canvas node id of the wire origin: beat uid or `title_<sectionUid>`. */
  sourceNodeId: string;
  /** Fork handle (`option-0`, `branch-1`, …) or null for beat outputs. */
  sourceHandle?: string | null;
  /** Canvas node id of the drop target: title header, beat card or END. */
  targetNodeId: string;
}

/** Where a released socket lands: a section jump or the hard terminal. */
type SocketTarget =
  | { kind: "section"; raw: string; sectionUid: string }
  | { kind: "end" };

function countBeatsOf(file: ScriptFileAST, kind: BeatNode["kind"]): number {
  let total = 0;
  const walk = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      if (node.kind === kind) {
        total += 1;
      } else if (node.kind === "choice_hub") {
        for (const option of node.options) walk(option.body);
      } else if (node.kind === "condition") {
        for (const branch of node.branches) walk(branch.body);
      }
    }
  };
  walk(file.preamble);
  for (const section of file.sections) walk(section.body);
  return total;
}

function jumpSpan(file: ScriptFileAST, rawText: string) {
  return { ...syntheticSpan(file), rawText };
}

/** A fresh `=> title` portal beat (uid convention mirrors the parser). */
function portalBeat(file: ScriptFileAST, raw: string, keepUid?: string): BeatNode {
  return {
    uid:
      keepUid ?? `${file.fileId}::portal_jump::${countBeatsOf(file, "portal_jump")}`,
    kind: "portal_jump",
    targetRaw: raw,
    targetTitle: raw,
    span: jumpSpan(file, `=> ${raw}`),
  };
}

/** A fresh `=> END` terminal beat; `keepUid` swaps a portal in place. */
function endBeat(file: ScriptFileAST, keepUid?: string): BeatNode {
  return {
    uid:
      keepUid ??
      `${file.fileId}::end_terminal::${countBeatsOf(file, "end_terminal")}`,
    kind: "end_terminal",
    hardStop: false,
    span: jumpSpan(file, "=> END"),
  };
}

function optionIndexOfHandle(handle?: string | null): number | null {
  const match = handle ? /^option-(\d+)$/.exec(handle) : null;
  return match ? Number(match[1]) : null;
}

function branchIndexOfHandle(handle?: string | null): number | null {
  const match = handle ? /^branch-(\d+)$/.exec(handle) : null;
  return match ? Number(match[1]) : null;
}

/**
 * Translates a canvas target id into the jump the AST can express:
 *  - `title_<uid>` header  -> `=> <section title>` (or END section never happens),
 *  - an `end_terminal` beat -> the hard terminal,
 *  - a `portal_jump` beat   -> reuse that portal's own target raw,
 *  - any other beat         -> a jump to its owning section.
 * Cross-file portals resolve through the workspace linter, not here.
 */
export function resolveSocketTarget(
  file: ScriptFileAST,
  targetNodeId: string
): SocketTarget | null {
  const titleMatch = /^title_(.+)$/.exec(targetNodeId);
  if (titleMatch) {
    const section = file.sections.find((s) => s.uid === titleMatch[1]);
    return section
      ? { kind: "section", raw: section.title, sectionUid: section.uid }
      : null;
  }
  const beat = findBeatInFile(file, targetNodeId);
  if (!beat) {
    return null;
  }
  if (beat.kind === "end_terminal") {
    return { kind: "end" };
  }
  if (beat.kind === "portal_jump") {
    // Reuse the portal's own target; cross-file portals carry no in-file
    // section, so the self-loop guard simply never fires for them.
    const dest = file.sections.find(
      (s) => s.title.toLowerCase() === beat.targetRaw.trim().toLowerCase()
    );
    return {
      kind: "section",
      raw: beat.targetRaw,
      sectionUid: dest?.uid ?? "",
    };
  }
  const ownerUid = sectionUidForBeat(file, targetNodeId);
  const owner = file.sections.find((s) => s.uid === ownerUid);
  return owner
    ? { kind: "section", raw: owner.title, sectionUid: owner.uid }
    : null;
}

/** Rewrites a body list so its TAIL flows into `target` (replace or append). */
function rewriteBodyTail(
  file: ScriptFileAST,
  body: readonly BeatNode[],
  target: SocketTarget
): BeatNode[] | null {
  const last = body[body.length - 1];
  if (target.kind === "end") {
    if (!last || last.kind === "end_terminal") {
      return last ? null : [...body, endBeat(file)];
    }
    if (last.kind === "portal_jump") {
      return [...body.slice(0, -1), endBeat(file, last.uid)];
    }
    return [...body, endBeat(file)];
  }
  if (last && last.kind === "portal_jump") {
    if (last.targetRaw === target.raw) {
      return null;
    }
    return [...body.slice(0, -1), portalBeat(file, target.raw, last.uid)];
  }
  if (last && last.kind === "end_terminal") {
    return [...body.slice(0, -1), portalBeat(file, target.raw, last.uid)];
  }
  return [...body, portalBeat(file, target.raw)];
}

/** Drops exactly one trailing `=> jump` / `=> END` beat from a body list. */
function dropTailJump(body: readonly BeatNode[]): BeatNode[] | null {
  const last = body[body.length - 1];
  if (last && (last.kind === "portal_jump" || last.kind === "end_terminal")) {
    return body.slice(0, -1);
  }
  return null;
}

/**
 * Runs `onList` over EVERY beat list in the file (preamble, section bodies,
 * option and branch bodies), rebuilding only the ancestors of a changed list.
 * Children are mapped first, so a mutation may depend on nested edits.
 */
function rewriteBeatLists(
  file: ScriptFileAST,
  onList: (list: readonly BeatNode[]) => readonly BeatNode[] | null
): { preamble: BeatNode[]; sections: TitleSectionNode[]; changed: boolean } {
  let changed = false;
  const walk = (nodes: readonly BeatNode[]): BeatNode[] => {
    const mapped = nodes.map((node) => {
      if (node.kind === "choice_hub") {
        return {
          ...node,
          options: node.options.map((option) => ({
            ...option,
            body: walk(option.body),
          })),
        };
      }
      if (node.kind === "condition") {
        return {
          ...node,
          branches: node.branches.map((branch) => ({
            ...branch,
            body: walk(branch.body),
          })),
        };
      }
      return node;
    });
    const next = onList(mapped);
    if (next === null) {
      return mapped;
    }
    changed = true;
    return [...next];
  };
  return {
    preamble: walk(file.preamble),
    sections: file.sections.map((section) => ({
      ...section,
      body: walk(section.body),
    })),
    changed,
  };
}

/**
 * Retargets the jump that lives DIRECTLY AFTER `anchorUid` in its own list:
 * replaces an existing trailing portal/terminal in place (uid kept, so TOC
 * teleports and in-flight wires stay stable) or inserts a fresh jump beat —
 * never deleting or reflowing the dialogue beats around the anchor.
 */
function spliceJumpAfter(
  file: ScriptFileAST,
  anchorUid: string,
  target: SocketTarget
): ScriptFileAST {
  const out = rewriteBeatLists(file, (list) => {
    const index = list.findIndex((beat) => beat.uid === anchorUid);
    if (index < 0) {
      return null;
    }
    const following = list[index + 1];
    if (target.kind === "end") {
      if (following && following.kind === "end_terminal") {
        return null;
      }
      if (following && following.kind === "portal_jump") {
        return [
          ...list.slice(0, index + 1),
          endBeat(file, following.uid),
          ...list.slice(index + 2),
        ];
      }
      return [
        ...list.slice(0, index + 1),
        endBeat(file),
        ...list.slice(index + 1),
      ];
    }
    if (following && following.kind === "portal_jump") {
      if (following.targetRaw === target.raw) {
        return null;
      }
      return [
        ...list.slice(0, index + 1),
        portalBeat(file, target.raw, following.uid),
        ...list.slice(index + 2),
      ];
    }
    if (following && following.kind === "end_terminal") {
      return [
        ...list.slice(0, index + 1),
        portalBeat(file, target.raw, following.uid),
        ...list.slice(index + 2),
      ];
    }
    return [
      ...list.slice(0, index + 1),
      portalBeat(file, target.raw),
      ...list.slice(index + 1),
    ];
  });
  return out.changed ? commit(file, out.sections, out.preamble) : file;
}

/** Rewires one `option-<n>` fork: inline target when empty, tail beat when not. */
function rewireOptionSlot(
  file: ScriptFileAST,
  hubUid: string,
  index: number,
  target: SocketTarget
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, hubUid, (node) => {
      if (node.kind !== "choice_hub") {
        return node;
      }
      const option = node.options[index];
      if (!option) {
        return node;
      }
      // Exactly one exit expression per option: an inline `- text => target`
      // while the body is empty, trailing jump beats as soon as it has any.
      const expressInline =
        option.body.length === 0 && target.kind === "section";
      const body = expressInline ? null : rewriteBodyTail(file, option.body, target);
      const inlineChanged = expressInline
        ? option.inlineJumpTarget !== target.raw
        : option.inlineJumpTarget !== null;
      if (body === null && !inlineChanged) {
        return node;
      }
      changed = true;
      return {
        ...node,
        options: node.options.map((entry, i) =>
          i === index
            ? {
                ...entry,
                ...(body ? { body } : {}),
                inlineJumpTarget: expressInline ? target.raw : null,
                ...(inlineChanged ? { span: markSpanDirty(entry.span) } : {}),
              }
            : entry
        ),
      };
    })
  );
  return changed ? commit(file, sections) : file;
}

/** Rewires one `branch-<n>` fork: branches are body-only, so the tail beats. */
function rewireBranchSlot(
  file: ScriptFileAST,
  conditionUid: string,
  index: number,
  target: SocketTarget
): ScriptFileAST {
  let changed = false;
  const sections = mapAllSections(file, (section) =>
    mapBeatTree(section, conditionUid, (node) => {
      if (node.kind !== "condition") {
        return node;
      }
      const branch = node.branches[index];
      if (!branch) {
        return node;
      }
      const body = rewriteBodyTail(file, branch.body, target);
      if (body === null) {
        return node;
      }
      changed = true;
      return {
        ...node,
        branches: node.branches.map((entry, i) =>
          i === index ? { ...entry, body } : entry
        ),
      };
    })
  );
  return changed ? commit(file, sections) : file;
}

/**
 * Blender-style socket drop: re-points the SINGLE outgoing slot of the
 * originator (choice option, condition branch, beat, or whole section via its
 * title header) at whatever the user released on. Occupied slots are taken
 * over in the same atomic update — the displaced `=> jump` / `=> END` beat or
 * inline target is replaced, never duplicated, and every dialogue line, `do`
 * call and sibling fork inside the originator stays byte-identical.
 */
export function rewireConnection(
  file: ScriptFileAST,
  { sourceNodeId, sourceHandle, targetNodeId }: SocketConnection
): ScriptFileAST {
  const target = resolveSocketTarget(file, targetNodeId);
  if (!target || sourceNodeId.length === 0 || sourceNodeId === targetNodeId) {
    return file;
  }

  const optionIndex = optionIndexOfHandle(sourceHandle);
  if (optionIndex !== null) {
    return rewireOptionSlot(file, sourceNodeId, optionIndex, target);
  }
  const branchIndex = branchIndexOfHandle(sourceHandle);
  if (branchIndex !== null) {
    return rewireBranchSlot(file, sourceNodeId, branchIndex, target);
  }

  const titleMatch = /^title_(.+)$/.exec(sourceNodeId);
  if (titleMatch) {
    // Dragging from a section header wires the whole section: the jump lands
    // at the end of its body. Releasing onto its own header is a no-op loop.
    const section = file.sections.find((s) => s.uid === titleMatch[1]);
    if (!section || (target.kind === "section" && target.sectionUid === section.uid)) {
      return file;
    }
    const body = rewriteBodyTail(file, section.body, target);
    if (body === null) {
      return file;
    }
    return commit(
      file,
      file.sections.map((s) => (s.uid === section.uid ? { ...s, body } : s))
    );
  }

  const anchor = findBeatInFile(file, sourceNodeId);
  if (!anchor) {
    return file;
  }
  if (anchor.kind === "portal_jump") {
    if (target.kind === "end") {
      // Portal dropped on END: the beat itself swaps to a terminal, uid kept.
      const out = rewriteBeatLists(file, (list) => {
        const i = list.findIndex((beat) => beat.uid === anchor.uid);
        if (i < 0) {
          return null;
        }
        if (list[i]!.kind === "end_terminal") {
          return null;
        }
        return [...list.slice(0, i), endBeat(file, anchor.uid), ...list.slice(i + 1)];
      });
      return out.changed ? commit(file, out.sections, out.preamble) : file;
    }
    return editPortalTarget(file, anchor.uid, target.raw);
  }
  // Hubs/condition gates fork through their indexed handles; END never
  // originates. Those (and any beat already wired) fall through untouched.
  if (
    anchor.kind === "choice_hub" ||
    anchor.kind === "condition" ||
    anchor.kind === "end_terminal"
  ) {
    return file;
  }
  if (target.kind === "section" && target.sectionUid === "" && target.raw === "") {
    return file;
  }
  return spliceJumpAfter(file, anchor.uid, target);
}

/**
 * Removes ONLY the jump/terminal link of one socket slot: an option's inline
 * `=> target` (or its trailing jump beat), a branch's trailing jump beat, or
 * the portal/terminal beat an edge represents. Dialogue prose, `do` calls and
 * every sibling body are structurally unreachable from this path.
 */
export function disconnectConnection(
  file: ScriptFileAST,
  { sourceNodeId, sourceHandle }: SocketConnection
): ScriptFileAST {
  const optionIndex = optionIndexOfHandle(sourceHandle);
  if (optionIndex !== null) {
    let changed = false;
    const sections = mapAllSections(file, (section) =>
      mapBeatTree(section, sourceNodeId, (node) => {
        if (node.kind !== "choice_hub") {
          return node;
        }
        const option = node.options[optionIndex];
        if (!option) {
          return node;
        }
        if (option.body.length === 0) {
          if (option.inlineJumpTarget === null) {
            return node;
          }
          changed = true;
          return {
            ...node,
            options: node.options.map((entry, i) =>
              i === optionIndex
                ? {
                    ...entry,
                    inlineJumpTarget: null,
                    span: markSpanDirty(entry.span),
                  }
                : entry
            ),
          };
        }
        const body = dropTailJump(option.body);
        if (body === null) {
          return node;
        }
        changed = true;
        return {
          ...node,
          options: node.options.map((entry, i) =>
            i === optionIndex ? { ...entry, body } : entry
          ),
        };
      })
    );
    return changed ? commit(file, sections) : file;
  }

  const branchIndex = branchIndexOfHandle(sourceHandle);
  if (branchIndex !== null) {
    let changed = false;
    const sections = mapAllSections(file, (section) =>
      mapBeatTree(section, sourceNodeId, (node) => {
        if (node.kind !== "condition") {
          return node;
        }
        const branch = node.branches[branchIndex];
        if (!branch) {
          return node;
        }
        const body = dropTailJump(branch.body);
        if (body === null) {
          return node;
        }
        changed = true;
        return {
          ...node,
          branches: node.branches.map((entry, i) =>
            i === branchIndex ? { ...entry, body } : entry
          ),
        };
      })
    );
    return changed ? commit(file, sections) : file;
  }

  const titleMatch = /^title_(.+)$/.exec(sourceNodeId);
  if (titleMatch) {
    const section = file.sections.find((s) => s.uid === titleMatch[1]);
    if (!section) {
      return file;
    }
    const body = dropTailJump(section.body);
    return body === null
      ? file
      : commit(
          file,
          file.sections.map((s) => (s.uid === section.uid ? { ...s, body } : s))
        );
  }

  const anchor = findBeatInFile(file, sourceNodeId);
  if (!anchor) {
    return file;
  }
  if (anchor.kind === "portal_jump" || anchor.kind === "end_terminal") {
    // The beat itself IS the link the wire visualised: drop it whole.
    return removeBeat(file, anchor.uid);
  }
  // Plain beat: unlink only the jump beat sitting directly after it.
  const out = rewriteBeatLists(file, (list) => {
    const index = list.findIndex((beat) => beat.uid === sourceNodeId);
    if (index < 0) {
      return null;
    }
    const following = list[index + 1];
    if (!following || (following.kind !== "portal_jump" && following.kind !== "end_terminal")) {
      return null;
    }
    return [...list.slice(0, index + 1), ...list.slice(index + 2)];
  });
  return out.changed ? commit(file, out.sections, out.preamble) : file;
}
