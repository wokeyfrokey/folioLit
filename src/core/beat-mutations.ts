import type {
  BeatNode,
  ChoiceOptionModel,
  ConditionBranch,
  ScriptFileAST,
  TitleSectionNode,
} from "./ast/narrative-ast";
import { markSpanDirty } from "./ast/source-span";
import { driverRegistry } from "./registry/driver-registry";

export const TITLE_UID_PREFIX = "title_";

export interface DanglingPortalInfo {
  beatUid: string;
  targetRaw: string;
  targetTitle: string;
  sectionUid: string | null;
}

export interface DeleteTargetResult {
  file: ScriptFileAST;
  deleted: boolean;
  protectedStart: boolean;
  deletedKind:
    | "none"
    | "dialogue_line"
    | "function_call"
    | "comment_trivia"
    | "raw_block"
    | "choice_hub"
    | "condition"
    | "portal_jump"
    | "end_terminal"
    | "section"
    | "choice_option"
    | "condition_branch";
  nestedBeatsDeleted: number;
}

function stripTitlePrefix(uid: string): string {
  return uid.startsWith(TITLE_UID_PREFIX) ? uid.slice(TITLE_UID_PREFIX.length) : uid;
}

/**
 * Hard invariant: the `~ start` entry section can NEVER be deleted.
 * Matches either `section.uid` or `title_<section.uid>` when `title` is `start`.
 */
export function isProtectedStartBeat(
  file: ScriptFileAST,
  targetUid: string
): boolean {
  const cleanUid = stripTitlePrefix(targetUid);
  return file.sections.some(
    (section) =>
      section.title.trim().toLowerCase() === "start" &&
      (section.uid === cleanUid || `${TITLE_UID_PREFIX}${section.uid}` === targetUid)
  );
}

/** Counts all non-blank nested beats owned by a ChoiceHub or Condition container. */
export function countNestedBeats(beat: BeatNode): number {
  const countList = (nodes: readonly BeatNode[]): number => {
    let total = 0;
    for (const node of nodes) {
      if (node.kind === "comment_trivia" && node.isBlankLine) {
        continue;
      }
      total += 1;
      if (node.kind === "choice_hub") {
        for (const option of node.options) {
          total += countList(option.body);
        }
      } else if (node.kind === "condition") {
        for (const branch of node.branches) {
          total += countList(branch.body);
        }
      }
    }
    return total;
  };

  if (beat.kind === "choice_hub") {
    return beat.options.reduce((sum, opt) => sum + countList(opt.body), 0);
  }
  if (beat.kind === "condition") {
    return beat.branches.reduce((sum, br) => sum + countList(br.body), 0);
  }
  return 0;
}

function countSectionBeats(section: TitleSectionNode): number {
  let total = 0;
  const walk = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      if (node.kind === "comment_trivia" && node.isBlankLine) continue;
      total += 1;
      if (node.kind === "choice_hub") {
        for (const opt of node.options) walk(opt.body);
      } else if (node.kind === "condition") {
        for (const br of node.branches) walk(br.body);
      }
    }
  };
  walk(section.body);
  return total;
}

function commitCoreMutation(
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

/**
 * Detects intra-file `=> target` portals whose target `~ section` no longer
 * exists in `file.sections` (e.g. after a non-`start` section is deleted).
 */
export function findDanglingPortals(file: ScriptFileAST): DanglingPortalInfo[] {
  const validTitles = new Set(file.sections.map((s) => s.title.trim()));
  const dangling: DanglingPortalInfo[] = [];

  const scan = (nodes: readonly BeatNode[], sectionUid: string | null): void => {
    for (const node of nodes) {
      if (node.kind === "portal_jump") {
        if (!node.targetFile) {
          const targetTitle = (node.targetTitle ?? node.targetRaw)
            .replace(/^=?>\s*/, "")
            .trim();
          const upper = targetTitle.toUpperCase();
          if (
            targetTitle.length > 0 &&
            upper !== "END" &&
            upper !== "END!" &&
            !targetTitle.includes("/") &&
            !validTitles.has(targetTitle)
          ) {
            dangling.push({
              beatUid: node.uid,
              targetRaw: node.targetRaw,
              targetTitle,
              sectionUid,
            });
          }
        }
      } else if (node.kind === "choice_hub") {
        for (const opt of node.options) scan(opt.body, sectionUid);
      } else if (node.kind === "condition") {
        for (const br of node.branches) scan(br.body, sectionUid);
      }
    }
  };

  scan(file.preamble, null);
  for (const section of file.sections) {
    scan(section.body, section.uid);
  }
  return dangling;
}

/**
 * Scope-aware CST deletion:
 * - `~ start` is NEVER deleted (returns untouched `file`, `dirty: false`).
 * - Non-`start` section headers (`title_<uid>` or `section.uid`) delete the
 *   entire section block (header + owned body) in one atomic pass.
 * - Sequential beats (`dialogue_line`, `function_call`, `comment_trivia`, `raw_block`)
 *   and portals (`portal_jump`, `end_terminal`) splice out only that beat (`A -> C`).
 * - Branch containers (`choice_hub`, `condition`) cascade-delete the container and
 *   all nested branch bodies, splicing `A -> C` and reporting `nestedBeatsDeleted`.
 * - Deleting the sole beat inside a branch leaves the parent option/branch intact.
 */
export function deleteNodeSafely(
  file: ScriptFileAST,
  targetUid: string
): DeleteTargetResult {
  if (isProtectedStartBeat(file, targetUid)) {
    return {
      file,
      deleted: false,
      protectedStart: true,
      deletedKind: "none",
      nestedBeatsDeleted: 0,
    };
  }

  // Whole-section deletion for non-start sections (`title_<uid>` or `section.uid`).
  const cleanSectionUid = stripTitlePrefix(targetUid);
  const sectionIdx = file.sections.findIndex(
    (s) => s.uid === cleanSectionUid || `${TITLE_UID_PREFIX}${s.uid}` === targetUid
  );
  if (sectionIdx >= 0) {
    const targetSection = file.sections[sectionIdx]!;
    const nestedBeatsDeleted = countSectionBeats(targetSection);
    const nextSections = file.sections.filter((_, idx) => idx !== sectionIdx);
    return {
      file: commitCoreMutation(file, nextSections),
      deleted: true,
      protectedStart: false,
      deletedKind: "section",
      nestedBeatsDeleted,
    };
  }

  let deletedKind: DeleteTargetResult["deletedKind"] = "none";
  let nestedBeatsDeleted = 0;

  const removeFrom = (
    nodes: readonly BeatNode[]
  ): { nodes: BeatNode[]; changed: boolean } => {
    let changed = false;
    const out: BeatNode[] = [];
    for (const node of nodes) {
      if (node.uid === targetUid) {
        changed = true;
        deletedKind = node.kind;
        if (node.kind === "choice_hub" || node.kind === "condition") {
          nestedBeatsDeleted = countNestedBeats(node);
        }
        continue;
      }
      if (node.kind === "choice_hub") {
        let hubChanged = false;
        const nextOptions: ChoiceOptionModel[] = node.options.map((option) => {
          const inner = removeFrom(option.body);
          if (inner.changed) {
            hubChanged = true;
            return { ...option, body: inner.nodes };
          }
          return option;
        });
        if (hubChanged) {
          changed = true;
          out.push({ ...node, options: nextOptions });
          continue;
        }
      }
      if (node.kind === "condition") {
        let condChanged = false;
        const nextBranches: ConditionBranch[] = node.branches.map((branch) => {
          const inner = removeFrom(branch.body);
          if (inner.changed) {
            condChanged = true;
            return { ...branch, body: inner.nodes };
          }
          return branch;
        });
        if (condChanged) {
          changed = true;
          out.push({ ...node, branches: nextBranches });
          continue;
        }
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
    return {
      file,
      deleted: false,
      protectedStart: false,
      deletedKind: "none",
      nestedBeatsDeleted: 0,
    };
  }

  const withPreamble = preamble.changed
    ? { ...file, preamble: preamble.nodes }
    : file;
  return {
    file: commitCoreMutation(withPreamble, sections),
    deleted: true,
    protectedStart: false,
    deletedKind,
    nestedBeatsDeleted,
  };
}

/**
 * Deletes a single `- Option` from a `ChoiceHubNode` while keeping sibling
 * options and their nested bodies byte-identical (`dirty: false`).
 */
export function deleteChoiceOptionSafely(
  file: ScriptFileAST,
  hubUid: string,
  optionUidOrIndex: string | number
): DeleteTargetResult {
  let deleted = false;
  let nestedBeatsDeleted = 0;

  const countBody = (nodes: readonly BeatNode[]): number =>
    nodes.reduce((sum, b) => {
      if (b.kind === "comment_trivia" && b.isBlankLine) return sum;
      return sum + 1 + countNestedBeats(b);
    }, 0);

  const walk = (nodes: readonly BeatNode[]): BeatNode[] =>
    nodes.map((node) => {
      if (node.uid === hubUid && node.kind === "choice_hub") {
        if (node.options.length <= 1) {
          return node;
        }
        const idx =
          typeof optionUidOrIndex === "number"
            ? optionUidOrIndex
            : node.options.findIndex((o) => o.uid === optionUidOrIndex);
        if (idx < 0 || idx >= node.options.length) {
          return node;
        }
        const removed = node.options[idx]!;
        nestedBeatsDeleted = countBody(removed.body);
        deleted = true;
        return {
          ...node,
          options: node.options.filter((_, i) => i !== idx),
        };
      }
      if (node.kind === "choice_hub") {
        return {
          ...node,
          options: node.options.map((opt) => ({
            ...opt,
            body: walk(opt.body),
          })),
        };
      }
      if (node.kind === "condition") {
        return {
          ...node,
          branches: node.branches.map((br) => ({
            ...br,
            body: walk(br.body),
          })),
        };
      }
      return node;
    });

  const sections = file.sections.map((section) => ({
    ...section,
    body: walk(section.body),
  }));

  if (!deleted) {
    return {
      file,
      deleted: false,
      protectedStart: false,
      deletedKind: "none",
      nestedBeatsDeleted: 0,
    };
  }

  return {
    file: commitCoreMutation(file, sections),
    deleted: true,
    protectedStart: false,
    deletedKind: "choice_option",
    nestedBeatsDeleted,
  };
}

/**
 * Deletes a single `if`/`elif`/`else` branch from a `ConditionNode` while
 * keeping sibling branches and their nested bodies byte-identical (`dirty: false`).
 */
export function deleteConditionBranchSafely(
  file: ScriptFileAST,
  conditionUid: string,
  branchIndex: number
): DeleteTargetResult {
  let deleted = false;
  let nestedBeatsDeleted = 0;

  const countBody = (nodes: readonly BeatNode[]): number =>
    nodes.reduce((sum, b) => {
      if (b.kind === "comment_trivia" && b.isBlankLine) return sum;
      return sum + 1 + countNestedBeats(b);
    }, 0);

  const walk = (nodes: readonly BeatNode[]): BeatNode[] =>
    nodes.map((node) => {
      if (node.uid === conditionUid && node.kind === "condition") {
        if (node.branches.length <= 1 || !node.branches[branchIndex]) {
          return node;
        }
        const removed = node.branches[branchIndex]!;
        nestedBeatsDeleted = countBody(removed.body);
        deleted = true;
        const remaining = node.branches.filter((_, i) => i !== branchIndex);
        const normalized = remaining.map((br, idx) => {
          if (idx === 0 && br.branchKind === "elif") {
            return {
              ...br,
              branchKind: "if" as const,
              span: markSpanDirty(br.span),
            };
          }
          return br;
        });
        return { ...node, branches: normalized };
      }
      if (node.kind === "choice_hub") {
        return {
          ...node,
          options: node.options.map((opt) => ({
            ...opt,
            body: walk(opt.body),
          })),
        };
      }
      if (node.kind === "condition") {
        return {
          ...node,
          branches: node.branches.map((br) => ({
            ...br,
            body: walk(br.body),
          })),
        };
      }
      return node;
    });

  const sections = file.sections.map((section) => ({
    ...section,
    body: walk(section.body),
  }));

  if (!deleted) {
    return {
      file,
      deleted: false,
      protectedStart: false,
      deletedKind: "none",
      nestedBeatsDeleted: 0,
    };
  }

  return {
    file: commitCoreMutation(file, sections),
    deleted: true,
    protectedStart: false,
    deletedKind: "condition_branch",
    nestedBeatsDeleted,
  };
}
