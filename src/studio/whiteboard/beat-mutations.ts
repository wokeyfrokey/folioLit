import type {
  BeatNode,
  ChoiceHubNode,
  ChoiceOptionModel,
  ConditionBranch,
  ConditionNode,
  NarrativeProjectAST,
  ScriptFileAST,
  TitleSectionNode,
} from "@core/ast/narrative-ast";
import { createSyntheticSpan, markSpanDirty } from "@core/ast/source-span";
import { driverRegistry } from "@core/registry/driver-registry";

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

function commit(file: ScriptFileAST, sections: TitleSectionNode[]): ScriptFileAST {
  const next: ScriptFileAST = { ...file, sections, dirty: true };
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
