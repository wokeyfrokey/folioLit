import {
  buildSemanticUid,
  type BeatNode,
  type ChoiceOptionModel,
  type ConditionBranch,
  type DialogueLineNode as DialogueLineBeat,
  type ScriptFileAST,
  type TagEntry,
  type TitleSectionNode,
} from "./ast/narrative-ast";
import { createSyntheticSpan, markSpanDirty } from "./ast/source-span";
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

/**
 * Info-only diagnostic: returns non-`start` sections that have 0 incoming
 * intra-file `=>` portals. Never blocks publishing and never auto-deletes,
 * because Godot GDScript can invoke any `~ title` directly.
 */
export function findUnreachableSections(file: ScriptFileAST): TitleSectionNode[] {
  const referenced = new Set<string>();

  const recordTarget = (raw: string | undefined | null): void => {
    if (!raw) return;
    const clean = raw.replace(/^=?>\s*/, "").trim();
    if (!clean || clean.includes("/")) return;
    const upper = clean.toUpperCase();
    if (upper === "END" || upper === "END!") return;
    referenced.add(clean);
  };

  const scan = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      if (node.kind === "portal_jump") {
        if (!node.targetFile) {
          recordTarget(node.targetTitle ?? node.targetRaw);
        }
      } else if (node.kind === "choice_hub") {
        for (const opt of node.options) {
          recordTarget(opt.inlineJumpTarget);
          scan(opt.body);
        }
      } else if (node.kind === "condition") {
        for (const br of node.branches) {
          scan(br.body);
        }
      }
    }
  };

  scan(file.preamble);
  for (const section of file.sections) {
    scan(section.body);
  }

  return file.sections.filter((section) => {
    const title = section.title.trim();
    if (title.toLowerCase() === "start") return false;
    return !referenced.has(title);
  });
}

/**
 * 1-click quick-fix for a dangling `=> missing_section` portal: appends a
 * clean `~ <title>` section to the CST so the warning clears immediately.
 */
export function createMissingSection(
  file: ScriptFileAST,
  sectionTitle: string
): ScriptFileAST {
  const cleanTitle = sectionTitle.replace(/^~\s*/, "").trim();
  if (!cleanTitle) return file;
  if (file.sections.some((s) => s.title.trim() === cleanTitle)) {
    return file;
  }

  const uid = buildSemanticUid(
    "",
    file.fileName,
    cleanTitle,
    "title_section",
    file.sections.length
  );
  const newSection: TitleSectionNode = {
    kind: "title_section",
    uid,
    title: cleanTitle,
    body: [],
    span: markSpanDirty(createSyntheticSpan(file.indentUnit, file.lineEnding)),
  };

  return commitCoreMutation(file, [...file.sections, newSection]);
}

let stagedCloneSeq = 0;

/**
 * Inline identity tags (`[#id:...]`) mark a beat for engine lookups; a second
 * copy silently hijacks or collides with that lookup (audit item 44). Valueless
 * flavour tags (`[#Smirk]`) are not identities and always survive.
 */
function isIdentityTag(tag: TagEntry): boolean {
  return tag.key.toLowerCase() === "id";
}

function stripIdentityTags(tags: readonly TagEntry[]): TagEntry[] {
  return tags.some(isIdentityTag) ? tags.filter((tag) => !isIdentityTag(tag)) : [...tags];
}

function cloneBeatForStaging(beat: BeatNode): BeatNode {
  stagedCloneSeq += 1;
  const uid = `staged_beat_${Date.now()}_${stagedCloneSeq}`;
  const dirtySpan = markSpanDirty({ ...beat.span });
  if (beat.kind === "choice_hub") {
    return {
      ...beat,
      uid,
      span: dirtySpan,
      options: beat.options.map((opt, idx) => ({
        ...opt,
        uid: `${uid}::opt_${idx}`,
        span: markSpanDirty({ ...opt.span }),
        tags: stripIdentityTags(opt.tags),
        body: opt.body.map(cloneBeatForStaging),
      })),
    };
  }
  if (beat.kind === "condition") {
    return {
      ...beat,
      uid,
      span: dirtySpan,
      branches: beat.branches.map((br) => ({
        ...br,
        span: markSpanDirty({ ...br.span }),
        body: br.body.map(cloneBeatForStaging),
      })),
    };
  }
  if (beat.kind === "dialogue_line") {
    return { ...beat, uid, span: dirtySpan, tags: stripIdentityTags(beat.tags) };
  }
  return { ...beat, uid, span: dirtySpan };
}

export interface DetachNodeResult {
  file: ScriptFileAST;
  detached: boolean;
  protectedStart: boolean;
  beats: BeatNode[];
  sourceLabel?: string;
}

/**
 * Node-level Detach: splices `targetUid` out of the CST (`A -> C` reconnects)
 * and returns cloned `BeatNode[]` for ephemeral staging. `~ start` is guarded
 * by `isProtectedStartBeat` and never detaches.
 */
export function detachNodeSafely(
  file: ScriptFileAST,
  targetUid: string
): DetachNodeResult {
  if (isProtectedStartBeat(file, targetUid)) {
    return { file, detached: false, protectedStart: true, beats: [] };
  }

  // Locate target beat(s) first before splicing out.
  let foundBeats: BeatNode[] = [];
  let sourceLabel: string | undefined;

  const cleanSectionUid = stripTitlePrefix(targetUid);
  const sec = file.sections.find(
    (s) => s.uid === cleanSectionUid || `${TITLE_UID_PREFIX}${s.uid}` === targetUid
  );
  if (sec) {
    foundBeats = sec.body.map(cloneBeatForStaging);
    sourceLabel = `~ ${sec.title}`;
  } else {
    const search = (nodes: readonly BeatNode[]): void => {
      for (const node of nodes) {
        if (foundBeats.length > 0) return;
        if (node.uid === targetUid) {
          foundBeats = [cloneBeatForStaging(node)];
          sourceLabel =
            node.kind === "dialogue_line"
              ? node.speaker || "Narrator"
              : node.kind;
          return;
        }
        if (node.kind === "choice_hub") {
          for (const opt of node.options) search(opt.body);
        } else if (node.kind === "condition") {
          for (const br of node.branches) search(br.body);
        }
      }
    };
    search(file.preamble);
    if (foundBeats.length === 0) {
      for (const s of file.sections) {
        search(s.body);
        if (foundBeats.length > 0) break;
      }
    }
  }

  if (foundBeats.length === 0 && !sec) {
    return { file, detached: false, protectedStart: false, beats: [] };
  }

  const del = deleteNodeSafely(file, targetUid);
  if (!del.deleted) {
    return {
      file,
      detached: false,
      protectedStart: del.protectedStart,
      beats: [],
    };
  }

  return {
    file: del.file,
    detached: true,
    protectedStart: false,
    beats: foundBeats,
    ...(sourceLabel ? { sourceLabel } : {}),
  };
}

/**
 * One-way promotion: inserts cloned `beats` from an ephemeral staged node into
 * the CST at the specified anchor (`after_beat`, `option-<n>`, `branch-<n>`,
 * or section header), then rebuilds edges.
 */
export function insertBeatsAtAnchor(
  file: ScriptFileAST,
  params: {
    sourceBeatUid: string;
    sourceHandle?: string | null;
    beats: readonly BeatNode[];
  }
): ScriptFileAST {
  if (params.beats.length === 0) return file;
  const freshBeats = params.beats.map(cloneBeatForStaging);

  const optionMatch = params.sourceHandle
    ? /^option-(\d+)$/.exec(params.sourceHandle)
    : null;
  const branchMatch = params.sourceHandle
    ? /^branch-(\d+)$/.exec(params.sourceHandle)
    : null;

  // Section header anchor (`title_<uid>` or `section.uid`) -> prepend to section body.
  const cleanSecUid = stripTitlePrefix(params.sourceBeatUid);
  const secIdx = file.sections.findIndex(
    (s) =>
      s.uid === cleanSecUid ||
      `${TITLE_UID_PREFIX}${s.uid}` === params.sourceBeatUid
  );
  if (secIdx >= 0 && !optionMatch && !branchMatch) {
    const nextSections = file.sections.map((s, idx) =>
      idx === secIdx ? { ...s, body: [...freshBeats, ...s.body] } : s
    );
    return commitCoreMutation(file, nextSections);
  }

  let inserted = false;
  const insertInto = (nodes: readonly BeatNode[]): BeatNode[] => {
    const out: BeatNode[] = [];
    for (const node of nodes) {
      if (node.uid === params.sourceBeatUid) {
        if (optionMatch && node.kind === "choice_hub") {
          const optIdx = Number(optionMatch[1]);
          if (node.options[optIdx]) {
            inserted = true;
            out.push({
              ...node,
              options: node.options.map((opt, idx) =>
                idx === optIdx
                  ? { ...opt, body: [...opt.body, ...freshBeats] }
                  : opt
              ),
            });
            continue;
          }
        }
        if (branchMatch && node.kind === "condition") {
          const brIdx = Number(branchMatch[1]);
          if (node.branches[brIdx]) {
            inserted = true;
            out.push({
              ...node,
              branches: node.branches.map((br, idx) =>
                idx === brIdx ? { ...br, body: [...br.body, ...freshBeats] } : br
              ),
            });
            continue;
          }
        }
        inserted = true;
        out.push(node, ...freshBeats);
        continue;
      }

      if (node.kind === "choice_hub") {
        out.push({
          ...node,
          options: node.options.map((opt) => ({
            ...opt,
            body: insertInto(opt.body),
          })),
        });
        continue;
      }
      if (node.kind === "condition") {
        out.push({
          ...node,
          branches: node.branches.map((br) => ({
            ...br,
            body: insertInto(br.body),
          })),
        });
        continue;
      }
      out.push(node);
    }
    return out;
  };

  const nextPreamble = insertInto(file.preamble);
  const nextSections = file.sections.map((s) => ({
    ...s,
    body: insertInto(s.body),
  }));

  if (!inserted) return file;
  return commitCoreMutation(file, nextSections, nextPreamble);
}

export interface BatchDeleteResult {
  file: ScriptFileAST;
  deletedCount: number;
  nestedBeatsDeleted: number;
  skippedProtectedStart: boolean;
}

/**
 * Scope-aware batch deletion: protects `~ start` via `isProtectedStartBeat`,
 * splices sequential beats (`A -> C`), cascade-deletes branch containers, and
 * removes non-start sections whole-block. Leaves untouched lines `dirty: false`.
 */
export function batchDeleteNodesSafely(
  file: ScriptFileAST,
  targetUids: readonly string[]
): BatchDeleteResult {
  let current = file;
  let deletedCount = 0;
  let nestedBeatsDeleted = 0;
  let skippedProtectedStart = false;

  for (const uid of new Set(targetUids)) {
    if (isProtectedStartBeat(current, uid)) {
      skippedProtectedStart = true;
      continue;
    }
    const res = deleteNodeSafely(current, uid);
    if (res.deleted) {
      current = res.file;
      deletedCount += 1;
      nestedBeatsDeleted += res.nestedBeatsDeleted;
    }
  }

  return {
    file: current,
    deletedCount,
    nestedBeatsDeleted,
    skippedProtectedStart,
  };
}

export interface BatchDetachItem {
  targetUid: string;
  beats: BeatNode[];
  sourceLabel?: string;
}

export interface BatchDetachResult {
  file: ScriptFileAST;
  detachedItems: BatchDetachItem[];
  skippedProtectedStart: boolean;
}

/**
 * Scope-aware batch detach: splices each non-`start` target out of the CST
 * (`A -> C`) and returns cloned `BeatNode[]` items for ephemeral staging.
 */
export function batchDetachNodesSafely(
  file: ScriptFileAST,
  targetUids: readonly string[]
): BatchDetachResult {
  let current = file;
  const detachedItems: BatchDetachItem[] = [];
  let skippedProtectedStart = false;

  for (const uid of new Set(targetUids)) {
    if (isProtectedStartBeat(current, uid)) {
      skippedProtectedStart = true;
      continue;
    }
    const res = detachNodeSafely(current, uid);
    if (res.detached && res.beats.length > 0) {
      current = res.file;
      detachedItems.push({
        targetUid: uid,
        beats: res.beats,
        ...(res.sourceLabel ? { sourceLabel: res.sourceLabel } : {}),
      });
    }
  }

  return {
    file: current,
    detachedItems,
    skippedProtectedStart,
  };
}

/**
 * Non-mutating clone for Duplicate: clones beats (including `~ start` body)
 * into fresh `BeatNode[]` payloads without touching `file` (`dirty: false`).
 */
export function cloneNodesForStaging(
  file: ScriptFileAST,
  targetUids: readonly string[]
): BatchDetachItem[] {
  const items: BatchDetachItem[] = [];

  for (const uid of new Set(targetUids)) {
    const cleanSectionUid = stripTitlePrefix(uid);
    const sec = file.sections.find(
      (s) => s.uid === cleanSectionUid || `${TITLE_UID_PREFIX}${s.uid}` === uid
    );
    if (sec) {
      if (sec.body.length > 0) {
        items.push({
          targetUid: uid,
          beats: sec.body.map(cloneBeatForStaging),
          sourceLabel: `~ ${sec.title}`,
        });
      }
      continue;
    }

    let found: BeatNode | null = null;
    const walk = (nodes: readonly BeatNode[]): void => {
      for (const node of nodes) {
        if (found) return;
        if (node.uid === uid) {
          found = node;
          return;
        }
        if (node.kind === "choice_hub") {
          for (const opt of node.options) walk(opt.body);
        } else if (node.kind === "condition") {
          for (const br of node.branches) walk(br.body);
        }
      }
    };
    walk(file.preamble);
    if (!found) {
      for (const s of file.sections) {
        walk(s.body);
        if (found) break;
      }
    }
    if (found) {
      const matched = found as BeatNode;
      items.push({
        targetUid: uid,
        beats: [cloneBeatForStaging(matched)],
        sourceLabel:
          matched.kind === "dialogue_line"
            ? matched.speaker || "Narrator"
            : matched.kind,
      });
    }
  }

  return items;
}

/**
 * Unified creation target shared by the right `+` quick-insert button and
 * empty-space wire drops from any output socket.
 */
export type QuickCreateTarget =
  | {
      kind: "after_beat";
      sourceUid: string;
      contextLabel?: string;
    }
  | {
      kind: "choice_option";
      hubUid: string;
      optionUid: string;
      optionIndex: number;
      contextLabel?: string;
    }
  | {
      kind: "condition_branch";
      conditionUid: string;
      branchIndex: number;
      branchKeyword: "if" | "elif" | "else" | "random_weight";
      conditionExpr?: string;
      contextLabel?: string;
    };

/**
 * Pure CST insertion for all three quick-create targets (`after_beat`,
 * `choice_option`, and `condition_branch`). Preserves `dirty: false` on all
 * untouched sibling beats, options, and branches, then rebuilds derived edges.
 */
export function insertBeatAtTarget(
  file: ScriptFileAST,
  target: QuickCreateTarget,
  beat: BeatNode
): ScriptFileAST {
  let changed = false;

  if (target.kind === "after_beat") {
    const titleMatch = /^title_(.+)$/.exec(target.sourceUid);
    if (titleMatch) {
      const sectionUid = titleMatch[1] ?? "";
      const sections = file.sections.map((section) => {
        if (section.uid !== sectionUid) return section;
        changed = true;
        return { ...section, body: [beat, ...section.body] };
      });
      return changed ? commitCoreMutation(file, sections) : file;
    }

    const walkAfter = (nodes: readonly BeatNode[]): BeatNode[] => {
      const next: BeatNode[] = [];
      for (const node of nodes) {
        if (node.uid === target.sourceUid) {
          next.push(node, beat);
          changed = true;
          continue;
        }
        if (node.kind === "choice_hub") {
          next.push({
            ...node,
            options: node.options.map((option) => ({
              ...option,
              body: walkAfter(option.body),
            })),
          });
          continue;
        }
        if (node.kind === "condition") {
          next.push({
            ...node,
            branches: node.branches.map((branch) => ({
              ...branch,
              body: walkAfter(branch.body),
            })),
          });
          continue;
        }
        next.push(node);
      }
      return next;
    };

    const sections = file.sections.map((section) => {
      const body = walkAfter(section.body);
      return changed ? { ...section, body } : section;
    });
    return changed ? commitCoreMutation(file, sections) : file;
  }

  if (target.kind === "choice_option") {
    const walkChoice = (nodes: readonly BeatNode[]): BeatNode[] =>
      nodes.map((node) => {
        if (node.kind === "choice_hub" && node.uid === target.hubUid) {
          const nextOptions = node.options.map((option, idx) => {
            const matches =
              option.uid === target.optionUid ||
              (target.optionUid === "" && idx === target.optionIndex);
            if (!matches) {
              return option;
            }
            changed = true;
            const hadInlineJump = option.inlineJumpTarget !== null;
            return {
              ...option,
              inlineJumpTarget: null,
              span: hadInlineJump ? markSpanDirty(option.span) : option.span,
              body: [...option.body, beat],
            };
          });
          return changed ? { ...node, options: nextOptions } : node;
        }
        if (node.kind === "choice_hub") {
          return {
            ...node,
            options: node.options.map((option) => ({
              ...option,
              body: walkChoice(option.body),
            })),
          };
        }
        if (node.kind === "condition") {
          return {
            ...node,
            branches: node.branches.map((branch) => ({
              ...branch,
              body: walkChoice(branch.body),
            })),
          };
        }
        return node;
      });

    const sections = file.sections.map((section) => {
      const body = walkChoice(section.body);
      return changed ? { ...section, body } : section;
    });
    return changed ? commitCoreMutation(file, sections) : file;
  }

  // target.kind === "condition_branch"
  const walkCondition = (nodes: readonly BeatNode[]): BeatNode[] =>
    nodes.map((node) => {
      if (node.kind === "condition" && node.uid === target.conditionUid) {
        const nextBranches = node.branches.map((branch, idx) => {
          if (idx !== target.branchIndex) {
            return branch;
          }
          changed = true;
          return {
            ...branch,
            body: [...branch.body, beat],
          };
        });
        return changed ? { ...node, branches: nextBranches } : node;
      }
      if (node.kind === "choice_hub") {
        return {
          ...node,
          options: node.options.map((option) => ({
            ...option,
            body: walkCondition(option.body),
          })),
        };
      }
      if (node.kind === "condition") {
        return {
          ...node,
          branches: node.branches.map((branch) => ({
            ...branch,
            body: walkCondition(branch.body),
          })),
        };
      }
      return node;
    });

  const sections = file.sections.map((section) => {
    const body = walkCondition(section.body);
    return changed ? { ...section, body } : section;
  });
  return changed ? commitCoreMutation(file, sections) : file;
}

export interface SplitDialogueResult {
  file: ScriptFileAST;
  /** False when the cursor is invalid (edges, empty halves, missing beat). */
  split: boolean;
  newBeatUid: string | null;
}

let splitUidSeq = 0;

/**
 * Splits the beat's full prose (`text` + `continuationLines` joined by the
 * physical newlines the writer sees in the card textarea) at `cursorOffset`.
 * When `selectionEnd` is past the cursor, the highlighted range is deleted
 * first and the split lands at the cursor. Never emits empty half-lines: any
 * edge/invalid offset returns the identical `file` (`split: false`, and the
 * caller must therefore push no history snapshot).
 */
/**
 * Snaps a UTF-16 offset down to a grapheme-cluster boundary so a cursor split
 * can never bisect an emoji, flag, or combining sequence (audit item 41).
 */
function snapToGraphemeBoundary(text: string, offset: number): number {
  if (offset <= 0 || offset >= text.length) {
    return offset;
  }
  const segmenter = getGraphemeSegmenter();
  if (segmenter) {
    let floor = 0;
    let ceil = text.length;
    for (const { index, segment } of segmenter.segment(text)) {
      if (index >= offset) {
        ceil = index;
        break;
      }
      floor = index + segment.length;
    }
    return floor === 0 ? ceil : floor;
  }
  // Fallback (no Intl.Segmenter): at minimum never split a surrogate pair.
  const leading = text.charCodeAt(offset - 1);
  if (leading >= 0xd800 && leading <= 0xdbff) {
    return offset + 1;
  }
  return offset;
}

let graphemeSegmenter: Intl.Segmenter | null | undefined;
function getGraphemeSegmenter(): Intl.Segmenter | null {
  if (graphemeSegmenter === undefined) {
    graphemeSegmenter =
      typeof Intl !== "undefined" && "Segmenter" in Intl
        ? new Intl.Segmenter("en", { granularity: "grapheme" })
        : null;
  }
  return graphemeSegmenter;
}

function planSplit(
  beat: DialogueLineBeat,
  cursorOffset: number,
  selectionEnd?: number
): { leftLines: string[]; rightLines: string[] } | null {
  const physical = [beat.text, ...beat.continuationLines].filter(
    (line) => line.length > 0
  );
  let joined = physical.join("\n");
  if (joined.length === 0) {
    return null;
  }
  const rawStart = Math.trunc(cursorOffset);
  const rawEnd =
    selectionEnd !== undefined ? Math.trunc(selectionEnd) : rawStart;
  if (Number.isNaN(rawStart) || rawStart < 0 || rawStart > joined.length) {
    return null;
  }
  // Never cut through a surrogate pair or a multi-codepoint grapheme such as
  // an emoji or flag (audit item 41): snap the cursor to the cluster boundary.
  const start = snapToGraphemeBoundary(joined, rawStart);
  if (rawEnd > rawStart) {
    const clampedEnd = Math.min(
      Math.max(snapToGraphemeBoundary(joined, rawEnd), start),
      joined.length
    );
    joined = joined.slice(0, start) + joined.slice(clampedEnd);
  }
  // Interior cursor only: never split at the very edges of the prose.
  if (start <= 0 || start >= joined.length) {
    return null;
  }
  const lines = joined.split("\n");
  let consumed = 0;
  let lineIndex = -1;
  let local = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (start <= consumed + line.length) {
      lineIndex = i;
      local = start - consumed;
      break;
    }
    consumed += line.length + 1; // + the newline separator
  }
  if (lineIndex < 0) {
    return null;
  }
  const anchor = lines[lineIndex] ?? "";
  // Left half: every line before the anchor, plus the cursor-truncated anchor
  // with trailing whitespace dropped (`"Hello go| ing"` -> `"Hello go"`).
  const leftLines = [
    ...lines.slice(0, lineIndex),
    anchor.slice(0, local).replace(/\s+$/, ""),
  ];
  while (leftLines.length > 0 && leftLines[leftLines.length - 1] === "") {
    leftLines.pop();
  }
  // Right half: the cursor remainder of the anchor (leading space stripped —
  // `"Hello |world"` -> `"Hello"` + `"world"`) plus all following lines.
  const rightLines = [
    anchor.slice(local).replace(/^\s+/, ""),
    ...lines.slice(lineIndex + 1),
  ];
  while (rightLines.length > 0 && rightLines[0] === "") {
    rightLines.shift();
  }
  if (leftLines.length === 0 || rightLines.length === 0) {
    return null;
  }
  return { leftLines, rightLines };
}

/**
 * Cursor-split for dialogue lines: rewrites the beat under the cursor with the
 * first half and inserts a fresh `dialogue_line` beat immediately after it in
 * the SAME parent body (`section`, choice option, or condition branch) with the
 * second half. Speaker and tags are copied verbatim so both halves emit with
 * identical indentation and identity. Only the two touched beats get dirty
 * spans; every sibling keeps its original object and stays `dirty: false`.
 */
export function splitDialogueLineAtCursor(
  file: ScriptFileAST,
  beatUid: string,
  cursorOffset: number,
  selectionEnd?: number
): SplitDialogueResult {
  const untouched: SplitDialogueResult = {
    file,
    split: false,
    newBeatUid: null,
  };
  let createdUid: string | null = null;
  let found = false;

  const splitInto = (
    nodes: readonly BeatNode[]
  ): { nodes: BeatNode[]; changed: boolean } => {
    let changed = false;
    const out: BeatNode[] = [];
    for (const node of nodes) {
      if (!found && node.kind === "dialogue_line" && node.uid === beatUid) {
        found = true;
        const plan = planSplit(node, cursorOffset, selectionEnd);
        if (!plan) {
          out.push(node);
          continue;
        }
        splitUidSeq += 1;
        createdUid = `${beatUid}::split::${splitUidSeq}`;
        out.push({
          ...node,
          text: plan.leftLines[0] ?? "",
          continuationLines: plan.leftLines.slice(1),
          span: markSpanDirty(node.span),
        });
        out.push({
          kind: "dialogue_line",
          uid: createdUid,
          speaker: node.speaker,
          text: plan.rightLines[0] ?? "",
          continuationLines: plan.rightLines.slice(1),
          tags: stripIdentityTags(node.tags),
          span: createSyntheticSpan(file.indentUnit, file.lineEnding),
        });
        changed = true;
        continue;
      }
      if (node.kind === "choice_hub") {
        let hubChanged = false;
        const nextOptions: ChoiceOptionModel[] = node.options.map((option) => {
          const inner = splitInto(option.body);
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
          const inner = splitInto(branch.body);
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

  const preamble = splitInto(file.preamble);
  const sections = file.sections.map((section) => {
    const body = splitInto(section.body);
    return body.changed ? { ...section, body: body.nodes } : section;
  });
  if (!found) {
    return untouched;
  }
  const sectionsChanged = sections.some(
    (section, index) => section !== file.sections[index]
  );
  if (!preamble.changed && !sectionsChanged) {
    return untouched; // plan rejected the offset: no snapshot, no dirty flag
  }
  const withPreamble = preamble.changed
    ? { ...file, preamble: preamble.nodes }
    : file;
  return {
    file: commitCoreMutation(withPreamble, sections),
    split: true,
    newBeatUid: createdUid,
  };
}

let cardBreakUidSeq = 0;

/**
 * Splits a grouped multi-row `DialogueLineNode` card at `splitAfterRowIndex`
 * (`0 <= splitAfterRowIndex < run.length - 1`) by inserting a blank card-break
 * `comment_trivia` (`isBlankLine: true`) between the two halves.
 *
 * Untouched dialogue beats keep `dirty: false` and their original `uid`s so
 * incoming edges hit Card A and outgoing edges flow from Card B cleanly.
 */
export function splitDialogueCardAtRow(
  file: ScriptFileAST,
  anchorBeatUid: string,
  splitAfterRowIndex: number
): ScriptFileAST {
  if (splitAfterRowIndex < 0 || !Number.isInteger(splitAfterRowIndex)) {
    return file;
  }

  let changed = false;

  const splitBody = (nodes: readonly BeatNode[]): BeatNode[] => {
    const idx = nodes.findIndex(
      (n) => n.kind === "dialogue_line" && n.uid === anchorBeatUid
    );
    if (idx >= 0) {
      let runStart = idx;
      while (runStart > 0 && nodes[runStart - 1]?.kind === "dialogue_line") {
        runStart -= 1;
      }
      let runEnd = idx;
      while (
        runEnd < nodes.length - 1 &&
        nodes[runEnd + 1]?.kind === "dialogue_line"
      ) {
        runEnd += 1;
      }
      const runLength = runEnd - runStart + 1;
      if (runLength < 2 || splitAfterRowIndex >= runLength - 1) {
        return [...nodes];
      }
      const insertAt = runStart + splitAfterRowIndex + 1;
      cardBreakUidSeq += 1;
      const breakBeat: BeatNode = {
        uid: `${file.fileId}::card_break::${cardBreakUidSeq}`,
        kind: "comment_trivia",
        text: "",
        isBlankLine: true,
        span: {
          startLine: 0,
          endLine: 0,
          rawText: "",
          dirty: true,
          indentUnit: file.indentUnit,
          lineEnding: file.lineEnding,
        },
      };
      changed = true;
      return [
        ...nodes.slice(0, insertAt),
        breakBeat,
        ...nodes.slice(insertAt),
      ];
    }

    return nodes.map((node) => {
      if (node.kind === "choice_hub") {
        return {
          ...node,
          options: node.options.map((opt) => ({
            ...opt,
            body: splitBody(opt.body),
          })),
        };
      }
      if (node.kind === "condition") {
        return {
          ...node,
          branches: node.branches.map((br) => ({
            ...br,
            body: splitBody(br.body),
          })),
        };
      }
      return node;
    });
  };

  const sections = file.sections.map((section) => {
    const nextBody = splitBody(section.body);
    return changed ? { ...section, body: nextBody } : section;
  });

  return changed ? commitCoreMutation(file, sections) : file;
}

/**
 * Merges two adjacent sequential `DialogueLineNode` cards in the same parent
 * `body[]` array by removing any separating blank card-break line(s) between
 * `upperLastBeatUid` and `lowerFirstBeatUid`.
 *
 * Safely rejects merges across non-blank beats, `ChoiceHub`s, `Condition`s,
 * `=>` jumps, or different sections (`dirty: false`, returns `file` unchanged).
 */
export function mergeAdjacentDialogueCards(
  file: ScriptFileAST,
  upperLastBeatUid: string,
  lowerFirstBeatUid: string
): ScriptFileAST {
  if (!upperLastBeatUid || !lowerFirstBeatUid || upperLastBeatUid === lowerFirstBeatUid) {
    return file;
  }

  let changed = false;

  const mergeBody = (nodes: readonly BeatNode[]): BeatNode[] => {
    const upperIdx = nodes.findIndex(
      (n) => n.kind === "dialogue_line" && n.uid === upperLastBeatUid
    );
    const lowerIdx = nodes.findIndex(
      (n) => n.kind === "dialogue_line" && n.uid === lowerFirstBeatUid
    );

    if (upperIdx >= 0 && lowerIdx > upperIdx) {
      // Every beat strictly between upperIdx and lowerIdx must be a blank line.
      const between = nodes.slice(upperIdx + 1, lowerIdx);
      const onlyBlankBreaks =
        between.length > 0 &&
        between.every((b) => b.kind === "comment_trivia" && b.isBlankLine);
      if (!onlyBlankBreaks) {
        return [...nodes];
      }
      changed = true;
      return [
        ...nodes.slice(0, upperIdx + 1),
        ...nodes.slice(lowerIdx),
      ];
    }

    return nodes.map((node) => {
      if (node.kind === "choice_hub") {
        return {
          ...node,
          options: node.options.map((opt) => ({
            ...opt,
            body: mergeBody(opt.body),
          })),
        };
      }
      if (node.kind === "condition") {
        return {
          ...node,
          branches: node.branches.map((br) => ({
            ...br,
            body: mergeBody(br.body),
          })),
        };
      }
      return node;
    });
  };

  const sections = file.sections.map((section) => {
    const nextBody = mergeBody(section.body);
    return changed ? { ...section, body: nextBody } : section;
  });

  return changed ? commitCoreMutation(file, sections) : file;
}


