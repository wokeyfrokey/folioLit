import type { ProjectSchema } from "../ast/schema-contract";

export interface ResolvedAsset {
  speaker: string;
  expression: string;
  url: string;
  repoPath?: string;
}

export interface AssetDriver {
  readonly id: string;
  readonly displayName: string;

  resolvePortrait(
    speaker: string,
    expression: string
  ): Promise<ResolvedAsset | null>;

  validateExpressionExists(
    speaker: string,
    expression: string,
    schema: ProjectSchema
  ): boolean;
}
