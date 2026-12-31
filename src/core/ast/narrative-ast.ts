import type { ScriptFolder } from "./folder-model";
import type { FolioNoteFile } from "../folionote";
import type { CharacterRegistryFile } from "../characters";
import type { FolioMapDocument } from "../foliomap";
import type { IndentStyle, LineEnding, SourceSpan } from "./source-span";

/**
 * Position-invariant semantic identifier:
 * `<folderSlug>/<fileName>::<titleScope>::<nodeKind>::<occurrenceIndex>`
 */
export type SemanticUid = string;

export function buildSemanticUid(
  folderSlug: string,
  fileName: string,
  titleScope: string,
  nodeKind: string,
  occurrenceIndex: number
): SemanticUid {
  const scopePrefix = folderSlug ? `${folderSlug}/${fileName}` : fileName;
  return `${scopePrefix}::${titleScope}::${nodeKind}::${occurrenceIndex}`;
}

export interface TagEntry {
  key: string;
  value: string;
  raw: string;
}

export interface ChoiceOptionModel {
  uid: SemanticUid;
  text: string;
  tags: TagEntry[];
  guardExpr: string;
  inlineJumpTarget: string | null;
  body: BeatNode[];
  span: SourceSpan;
}

export interface DialogueLineNode {
  kind: "dialogue_line";
  uid: SemanticUid;
  speaker: string;
  text: string;
  continuationLines: string[];
  tags: TagEntry[];
  span: SourceSpan;
}

export interface ChoiceHubNode {
  kind: "choice_hub";
  uid: SemanticUid;
  options: ChoiceOptionModel[];
  span: SourceSpan;
}

export interface ConditionBranch {
  branchKind: "if" | "elif" | "else" | "random_weight";
  conditionExpr: string;
  weightPercent?: number;
  /** Raw relative weight for `%` / `%3` random branches (percent is derived). */
  weight?: number;
  body: BeatNode[];
  span: SourceSpan;
}

export interface ConditionNode {
  kind: "condition";
  uid: SemanticUid;
  mode: "conditional" | "random_weight";
  branches: ConditionBranch[];
  span: SourceSpan;
}

export interface FunctionCallNode {
  kind: "function_call";
  uid: SemanticUid;
  callee: string;
  rawExpression: string;
  args: string[];
  isSetMutation?: boolean;
  span: SourceSpan;
}

export interface PortalJumpNode {
  kind: "portal_jump";
  uid: SemanticUid;
  targetRaw: string;
  targetFile?: string;
  targetTitle?: string;
  isSnippet?: boolean;
  /** `=>< target` subroutine (call-return) jump; `<` survives emit verbatim. */
  subroutine?: boolean;
  span: SourceSpan;
}

export interface EndTerminalNode {
  kind: "end_terminal";
  uid: SemanticUid;
  hardStop: boolean;
  span: SourceSpan;
}

export interface CommentTriviaNode {
  kind: "comment_trivia";
  uid: SemanticUid;
  text: string;
  isBlankLine: boolean;
  span: SourceSpan;
}

export interface RawBlockNode {
  kind: "raw_block";
  uid: SemanticUid;
  reason: string;
  span: SourceSpan;
}

export interface TitleSectionNode {
  kind: "title_section";
  uid: SemanticUid;
  title: string;
  body: BeatNode[];
  span: SourceSpan;
}

export type BeatNode =
  | DialogueLineNode
  | ChoiceHubNode
  | ConditionNode
  | FunctionCallNode
  | PortalJumpNode
  | EndTerminalNode
  | CommentTriviaNode
  | RawBlockNode;

export interface ImportDirective {
  path: string;
  alias: string;
  span: SourceSpan;
}

export type EdgeKind =
  | "sequential"
  | "choice"
  | "condition_true"
  | "condition_elif"
  | "condition_else"
  | "condition_fallthrough"
  | "random_weight"
  | "jump"
  | "return";

export interface EdgeModel {
  id: string;
  sourceUid: SemanticUid;
  targetUid: SemanticUid;
  kind: EdgeKind;
  label?: string;
  guardExpr?: string;
  weightPercent?: number;
  isBackEdge: boolean;
}

export interface ScriptFileAST {
  fileId: string;
  folderId: string;
  fileName: string;
  repoPath: string;
  baseBlobSha: string | null;
  lineEnding: LineEnding;
  indentStyle: IndentStyle;
  indentUnit: string;
  imports: ImportDirective[];
  preamble: BeatNode[];
  sections: TitleSectionNode[];
  edges: EdgeModel[];
  dirty: boolean;
  pendingDelete?: boolean;
  /**
   * Repo path this file was pulled/created under before a sidebar rename, when
   * the original still exists on the remote. The push builder sends it as
   * `oldRepoPath` so GitHub gets a rename (uid sidecar move) instead of a
   * ghost copy. Cleared once the rename has been published.
   */
  renamedFromPath?: string;
  /**
   * Sticky notes persisted in the script's `.folionote` sidecar (kept in sync
   * with canvas edits). Never emitted into the `.dialogue` text.
   */
  folioNotes?: FolioNoteFile;
  /**
   * Verbatim JSON of the last synced `.folionote`; undefined means the remote
   * has no sidecar yet (create on next push once a note exists).
   */
  folioNotesBaseline?: string;
  /**
   * Whether the parsed source ended with a line terminator. The emitter uses
   * this to reproduce the exact trailing byte(s) of the original file.
   */
  trailingNewline?: boolean;
  /** True when the parsed source began with a UTF-8 BOM (\uFEFF); re-emitted. */
  hadBom?: boolean;
  /**
   * Verbatim text of the last synced (published) version of this file. The
   * studio diffs the live emitted draft against it so visual edits appear
   * locally before anything is committed, and a successful publish rebaselines
   * it to the newly committed content.
   */
  baselineText?: string;
}

export interface NarrativeProjectAST {
  projectId: string;
  repoSlug: string;
  branch: string;
  baseCommitSha: string | null;
  targetDialogueDir: string;
  folders: ScriptFolder[];
  files: Record<string, ScriptFileAST>;
  /**
   * Non-narrative repository files cached at connect time (`project.godot`,
   * autoload `.gd` sources, uid sidecars) so API reflection can be re-run
   * without re-pulling the repository. Repository-level, engine-agnostic.
   */
  metadataFiles?: Record<string, string>;
  /**
   * Workspace-wide character (speaker) registry, persisted as
   * `characters.foliocast` inside the dialogue root folder. Never emitted
   * into any `.dialogue` file — the scripts only ever see clean speaker
   * strings chosen from this cast.
   */
  characterRegistry?: CharacterRegistryFile;
  /** Verbatim JSON of the last synced `.foliocast`; undefined = no remote file. */
  characterRegistryBaseline?: string;
  /**
   * Repo-global structured dialogue tag registry, persisted as `tags.foliotags`
   * beside `characters.foliocast`.
   */
  lineTags?: import("../line-tags").LineTagsDocument;
  /** Verbatim JSON of the last synced `tags.foliotags`; undefined = no remote file. */
  lineTagsBaseline?: string;
  /**
   * Narrative-architecture story maps keyed by repo path (`story.foliomap`,
   * `act2.foliomap`, …). Planning canvases holding notes + path references
   * ONLY — never emitted into any `.dialogue` text. Multiple maps per
   * workspace are legal; a fresh workspace seeds one root `story.foliomap`.
   */
  folioMaps?: Record<string, FolioMapDocument>;
  /**
   * Verbatim JSON of each last-synced `.foliomap` (key = repo path).
   * Absent key = remote has no such file yet (created on next push).
   */
  folioMapsBaseline?: Record<string, string>;
  /**
   * Workspace-wide Thought Connections word-mixing document, persisted as
   * `thought_formulas.folioformula` at the repo root.
   */
  thoughtFormulas?: import("../thought-formulas").ThoughtFormulasDocument;
  /** Verbatim JSON of the last synced `thought_formulas.folioformula`. */
  thoughtFormulasBaseline?: string;
  /** Non-destructive parse error when remote `thought_formulas.folioformula` is corrupt or unsupported. */
  thoughtFormulasParseError?: string;
  /**
   * Cached header metadata for existing `.tres` files under `dataRootDir`
   * (tracks `; GENERATED BY FOLIOLIT` ownership and existing `uid://...`).
   */
  existingTresMeta?: Record<string, import("../thought-formulas").ExistingTresMetadata>;
}
