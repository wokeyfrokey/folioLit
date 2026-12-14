import type { NarrativeProjectAST, ScriptFileAST } from "../ast/narrative-ast";
import type {
  LintDiagnostic,
  ProjectSchema,
  ReflectedApiContract,
} from "../ast/schema-contract";

export interface ParseFileInput {
  fileId: string;
  folderId: string;
  folderSlug: string;
  fileName: string;
  repoPath: string;
  baseBlobSha: string | null;
  rawText: string;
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
}
