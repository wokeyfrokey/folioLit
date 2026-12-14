import type { NarrativeProjectAST, ScriptFileAST } from "../ast/narrative-ast";
import type {
  LintDiagnostic,
  ProjectSchema,
  ReflectedApiContract,
  ReflectedFunction,
} from "../ast/schema-contract";

export interface ParseFileInput {
  fileId: string;
  folderId: string;
  folderSlug: string;
  fileName: string;
  repoPath: string;
  baseBlobSha: string | null;
  rawText: string;
  baselineText?: string;
}

export interface DialectDriver {
  readonly id: string;
  readonly displayName: string;
  readonly fileExtensions: readonly string[];

  /**
   * Returns true if this dialect recognizes the repository structure or file extensions.
   */
  detectInRepo(filePaths: readonly string[]): boolean;

  /**
   * Parses a single source file into a lossless CST-backed ScriptFileAST.
   */
  parseFile(input: ParseFileInput): ScriptFileAST;

  /**
   * Emits a non-destructive, span-preserving file string.
   * Untouched nodes (dirty === false) must emit rawText verbatim.
   */
  emitNonDestructiveFile(
    file: ScriptFileAST,
    project?: NarrativeProjectAST
  ): string;

  /**
   * Recomputes the derived structural edges of a file after a studio mutation.
   * Engine-agnostic contract: the dialect owns the semantics, the studio only
   * asks for the edge list to be refreshed. Drivers that derive edges at parse
   * time should implement this so wires stay in sync with visual edits.
   */
  rebuildEdges?(file: ScriptFileAST): ScriptFileAST["edges"];

  /**
   * Runs Tier 1 (blocker) and Tier 2 (warning) diagnostics across the workspace.
   */
  lintWorkspace(
    project: NarrativeProjectAST,
    schema: ProjectSchema
  ): LintDiagnostic[];

  /**
   * Reflects read-only game API symbols (functions, variables, flags, events) from repository files.
   */
  reflectApi(
    repoFiles: ReadonlyMap<string, string>,
    schema: ProjectSchema
  ): Promise<ReflectedApiContract>;

  /**
   * Final writer-facing pass over reflected functions before they reach the
   * GAME FUNCTIONS tray. Dialects own this because "noise" is dialect-specific
   * (e.g. a Godot Dialogue Manager project must hide `addons/` plugin internals
   * and autoload singletons the script never calls). The studio may only ask for
   * it through this port, never import a driver implementation.
   */
  filterFunctionPills?(
    functions: readonly ReflectedFunction[],
    options: FunctionPillFilterOptions
  ): ReflectedFunction[];
}

/** Engine-agnostic knobs for {@link DialectDriver.filterFunctionPills}. */
export interface FunctionPillFilterOptions {
  /** Lifecycle/destructive methods that must never be offered as pills. */
  excludedMethods?: readonly string[];
  /** Autoload singletons holding dialogue state (e.g. `StoryState`). */
  stateSingletons?: readonly string[];
  /** Repository sources, used to keep only dialogue-referenced symbols. */
  repoFiles?: ReadonlyMap<string, string>;
  /** Upper bound on returned pills. */
  limit?: number;
}
