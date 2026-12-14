import type { ProjectSchema } from "@core/ast/schema-contract";
import type {
  AssetDriver,
  ResolvedAsset,
} from "@core/ports/asset-driver.port";

export const REPO_PORTRAIT_ASSET_DRIVER_ID = "repo-portrait-resolver" as const;

export interface PortraitEntry {
  speaker: string;
  expression: string;
  repoPath: string;
  blobSha: string;
}

export interface PortraitBlobFetcher {
  (blobSha: string, repoPath: string): Promise<string>;
}

/**
 * Implements `AssetDriver` with lazy portrait loading and `blobSha`-keyed caching.
 */
export function createRepoPortraitAssetDriver(
  entries: readonly PortraitEntry[],
  fetchBlobDataUrl?: PortraitBlobFetcher
): AssetDriver {
  const cache = new Map<string, ResolvedAsset>();
  const index = new Map<string, PortraitEntry>();

  for (const entry of entries) {
    const key = `${entry.speaker.toLowerCase()}::${entry.expression.toLowerCase()}`;
    if (!index.has(key)) {
      index.set(key, entry);
    }
  }

  return {
    id: REPO_PORTRAIT_ASSET_DRIVER_ID,
    displayName: "Repository Portrait Resolver",

    async resolvePortrait(
      speaker: string,
      expression: string
    ): Promise<ResolvedAsset | null> {
      const key = `${speaker.toLowerCase()}::${expression.toLowerCase()}`;
      const entry = index.get(key);
      if (!entry) {
        return null;
      }

      const cached = cache.get(entry.blobSha);
      if (cached) {
        return cached;
      }

      const url = fetchBlobDataUrl
        ? await fetchBlobDataUrl(entry.blobSha, entry.repoPath)
        : `repo://${entry.repoPath}`;

      const resolved: ResolvedAsset = {
        speaker: entry.speaker,
        expression: entry.expression,
        url,
        repoPath: entry.repoPath,
      };
      cache.set(entry.blobSha, resolved);
      return resolved;
    },

    validateExpressionExists(
      speaker: string,
      expression: string,
      schema: ProjectSchema
    ): boolean {
      const rule = schema.characters.find(
        (c) => c.speaker.toLowerCase() === speaker.toLowerCase()
      );
      if (rule) {
        if (
          rule.disabledExpressions.some(
            (e) => e.toLowerCase() === expression.toLowerCase()
          )
        ) {
          return false;
        }
        if (rule.allowedExpressions.length > 0) {
          return rule.allowedExpressions.some(
            (e) => e.toLowerCase() === expression.toLowerCase()
          );
        }
      }
      const key = `${speaker.toLowerCase()}::${expression.toLowerCase()}`;
      return index.has(key);
    },
  };
}
