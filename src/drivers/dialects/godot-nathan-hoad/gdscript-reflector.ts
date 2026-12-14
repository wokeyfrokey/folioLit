import type {
  FunctionParam,
  FunctionRole,
  ProjectSchema,
  ReflectedApiContract,
  ReflectedFunction,
  ReflectedVariable,
} from "@core/ast/schema-contract";

export const DEFAULT_EXCLUDED_METHODS = [
  "reset",
  "reset_run",
  "clear",
  "wipe",
  "delete",
  "erase",
] as const;

export interface GodotProjectMetadata {
  stateAutoloadShortcuts: string[];
  autoloadPaths: Record<string, string>;
  dialogueManagerVersion: string | null;
  guardSyntaxVersion: "v4.1.x" | "v4.2.x" | "unknown";
  translationsPotFiles: string[];
}

export interface PortraitValidationIndex {
  speakers: Record<string, string[]>;
  validateExpressionExists(speaker: string, expression: string): boolean;
}

export interface GodotRepoReflectionResult extends ReflectedApiContract {
  metadata: GodotProjectMetadata;
  portraits: PortraitValidationIndex;
}

function normalizeResPath(resPath: string): string {
  return resPath.replace(/^\*?res:\/\//, "").replace(/^\/+/, "");
}

function parsePackedStringArray(raw: string): string[] {
  const results: string[] = [];
  const regex = /"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    if (match[1]) {
      results.push(match[1]);
    }
  }
  return results;
}

/**
 * Resolves a Godot 4.7 `*uid://...` autoload reference by scanning `*.gd.uid` files
 * in `repoFiles` for the matching `uid://...` string.
 */
function resolveUidToGdPath(
  uidRef: string,
  repoFiles: ReadonlyMap<string, string>
): string | null {
  const cleanUid = uidRef.replace(/^\*/, "").trim();
  for (const [path, content] of repoFiles.entries()) {
    if (path.endsWith(".gd.uid") && content.includes(cleanUid)) {
      return path.slice(0, -".uid".length);
    }
  }
  return null;
}

/**
 * Parses `project.godot` and `addons/dialogue_manager/plugin.cfg` for
 * `state_autoload_shortcuts`, `[autoload]`, DM version, and `translations_pot_files`.
 */
export function parseGodotProjectMetadata(
  repoFiles: ReadonlyMap<string, string>
): GodotProjectMetadata {
  const projectGodot = repoFiles.get("project.godot") ?? "";
  const pluginCfg =
    repoFiles.get("addons/dialogue_manager/plugin.cfg") ?? "";

  let stateAutoloadShortcuts: string[] = [];
  const autoloadPaths: Record<string, string> = {};
  let translationsPotFiles: string[] = [];

  let currentSection = "";
  const lines = projectGodot.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";")) {
      continue;
    }
    const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
    if (sectionMatch?.[1]) {
      currentSection = sectionMatch[1];
      continue;
    }

    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) {
      continue;
    }
    const key = line.slice(0, eqIdx).trim();
    const value = line.slice(eqIdx + 1).trim();

    if (key === "dialogue_manager/runtime/state_autoload_shortcuts") {
      stateAutoloadShortcuts = parsePackedStringArray(value);
    } else if (
      currentSection === "internationalization" &&
      key === "translations_pot_files"
    ) {
      translationsPotFiles = parsePackedStringArray(value).map(normalizeResPath);
    } else if (currentSection === "autoload") {
      const unquoted = value.replace(/^"|"$/g, "");
      if (unquoted.startsWith("*uid://") || unquoted.startsWith("uid://")) {
        const resolved = resolveUidToGdPath(unquoted, repoFiles);
        if (resolved) {
          autoloadPaths[key] = resolved;
        }
      } else if (
        unquoted.startsWith("*res://") ||
        unquoted.startsWith("res://")
      ) {
        autoloadPaths[key] = normalizeResPath(unquoted);
      }
    }
  }

  let dialogueManagerVersion: string | null = null;
  let guardSyntaxVersion: "v4.1.x" | "v4.2.x" | "unknown" = "unknown";
  const versionMatch = /^version\s*=\s*"([^"]+)"/m.exec(pluginCfg);
  if (versionMatch?.[1]) {
    dialogueManagerVersion = versionMatch[1];
    if (dialogueManagerVersion.startsWith("4.2")) {
      guardSyntaxVersion = "v4.2.x";
    } else if (dialogueManagerVersion.startsWith("4.1")) {
      guardSyntaxVersion = "v4.1.x";
    }
  }

  return {
    stateAutoloadShortcuts,
    autoloadPaths,
    dialogueManagerVersion,
    guardSyntaxVersion,
    translationsPotFiles,
  };
}

function classifyFunctionRole(
  name: string,
  params: readonly FunctionParam[],
  returnType: string
): FunctionRole {
  const lower = name.toLowerCase();
  if (
    returnType === "bool" ||
    lower.startsWith("has_") ||
    lower.startsWith("is_") ||
    lower.startsWith("get_") ||
    lower.startsWith("can_")
  ) {
    return "condition-query";
  }
  if (params.length === 0) {
    return "zero-arg-trigger";
  }
  if (
    params.length >= 2 &&
    params[0]?.type === "String" &&
    (params[1]?.type === "int" || params[1]?.type === "float")
  ) {
    return "keyed-delta";
  }
  if (params.length === 1 && (params[0]?.type === "int" || params[0]?.type === "float")) {
    return "numeric-delta";
  }
  if (params[0]?.type === "String") {
    if (lower.includes("flag")) {
      return "flag-action";
    }
    return "event-action";
  }
  return "event-action";
}

function parseGdParams(rawParams: string): FunctionParam[] {
  const trimmed = rawParams.trim();
  if (!trimmed) {
    return [];
  }
  const params: FunctionParam[] = [];
  for (const part of trimmed.split(",")) {
    const p = part.trim();
    if (!p) {
      continue;
    }
    let nameAndType = p;
    let defaultValue: string | undefined;
    const eqIdx = p.indexOf("=");
    if (eqIdx !== -1) {
      nameAndType = p.slice(0, eqIdx).trim();
      defaultValue = p.slice(eqIdx + 1).trim();
    }
    const colonIdx = nameAndType.indexOf(":");
    if (colonIdx !== -1) {
      const name = nameAndType.slice(0, colonIdx).trim();
      const type = nameAndType.slice(colonIdx + 1).trim() || "Variant";
      params.push({ name, type, defaultValue });
    } else {
      params.push({ name: nameAndType, type: "Variant", defaultValue });
    }
  }
  return params;
}

/**
 * Parses a GDScript file for public `func` (including `static func`) and `var` declarations.
 * Filters out `_`-prefixed lifecycle hooks, `PROPERTY_USAGE_CATEGORY`/`GROUP` annotations,
 * and `excludedMethods`.
 */
export function parseGdScriptSymbols(
  singleton: string,
  source: string,
  excludedMethods: readonly string[] = DEFAULT_EXCLUDED_METHODS
): { functions: ReflectedFunction[]; variables: ReflectedVariable[] } {
  const excludedSet = new Set(excludedMethods.map((m) => m.toLowerCase()));
  const functions: ReflectedFunction[] = [];
  const variables: ReflectedVariable[] = [];

  const lines = source.split(/\r?\n/);
  let pendingDocLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("##")) {
      pendingDocLines.push(trimmed.slice(2).trim());
      continue;
    }
    if (!trimmed || trimmed.startsWith("#")) {
      if (!trimmed) {
        pendingDocLines = [];
      }
      continue;
    }
    if (
      trimmed.includes("PROPERTY_USAGE_CATEGORY") ||
      trimmed.includes("PROPERTY_USAGE_GROUP") ||
      trimmed.startsWith("@export_category") ||
      trimmed.startsWith("@export_group")
    ) {
      pendingDocLines = [];
      continue;
    }

    // Only top-level declarations (no leading indentation)
    if (/^\s/.test(rawLine)) {
      pendingDocLines = [];
      continue;
    }

    const funcMatch =
      /^(static\s+)?func\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)(?:\s*->\s*([A-Za-z0-9_]+))?\s*:/.exec(
        trimmed
      );
    if (funcMatch) {
      const isStatic = Boolean(funcMatch[1]);
      const name = funcMatch[2] ?? "";
      const rawParams = funcMatch[3] ?? "";
      const returnType = funcMatch[4] ?? "void";
      const docComment = pendingDocLines.join(" ").trim();
      pendingDocLines = [];

      if (name.startsWith("_") || excludedSet.has(name.toLowerCase())) {
        continue;
      }

      const params = parseGdParams(rawParams);
      functions.push({
        name,
        singleton,
        role: classifyFunctionRole(name, params, returnType),
        params,
        returnType,
        docComment,
        isStatic,
      });
      continue;
    }

    const varMatch =
      /^(?:@export(?:\([^)]*\))?\s+)?var\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*:\s*([A-Za-z0-9_]+))?(?:\s*=\s*([^#]+))?/.exec(
        trimmed
      );
    if (varMatch) {
      const name = varMatch[1] ?? "";
      const type = varMatch[2] ?? "Variant";
      const defaultValue = varMatch[3]?.trim();
      const docComment = pendingDocLines.join(" ").trim();
      pendingDocLines = [];

      if (!name.startsWith("_")) {
        variables.push({
          name,
          singleton,
          type,
          defaultValue,
          docComment,
        });
      }
      continue;
    }

    pendingDocLines = [];
  }

  return { functions, variables };
}

/**
 * Scans workspace `.dialogue` files for string literals passed to flag/event functions
 * to build a deduplicated autocomplete registry.
 */
export function harvestWorkspaceKeys(
  repoFiles: ReadonlyMap<string, string>,
  functions: readonly ReflectedFunction[]
): { knownFlags: string[]; knownEvents: string[] } {
  const flagFuncs = new Set(
    functions.filter((f) => f.role === "flag-action").map((f) => f.name)
  );
  const eventFuncs = new Set(
    functions
      .filter((f) => f.role === "event-action" || f.role === "keyed-delta")
      .map((f) => f.name)
  );

  const flags = new Set<string>();
  const events = new Set<string>();
  const callRegex = /([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*"([^"]+)"/g;

  for (const [path, content] of repoFiles.entries()) {
    if (!path.endsWith(".dialogue")) {
      continue;
    }
    let match: RegExpExecArray | null;
    while ((match = callRegex.exec(content)) !== null) {
      const fnName = match[1] ?? "";
      const literal = match[2] ?? "";
      if (!literal) {
        continue;
      }
      if (flagFuncs.has(fnName) || fnName.includes("flag")) {
        flags.add(literal);
      } else if (eventFuncs.has(fnName)) {
        events.add(literal);
      }
    }
  }

  return {
    knownFlags: Array.from(flags).sort(),
    knownEvents: Array.from(events).sort(),
  };
}

const PORTRAIT_ASSET_EXTENSIONS = [".png", ".webp", ".jpg", ".jpeg", ".svg"];

/**
 * Builds a portrait validation index from repository file paths (`<Speaker>/<Expression>/<asset>`).
 * Empty expression folders (or `.gdkeep`/`.gitkeep` only) are excluded so missing expressions are disabled.
 */
export function buildPortraitValidationIndex(
  repoFiles: ReadonlyMap<string, string>
): PortraitValidationIndex {
  const speakerMap: Record<string, Set<string>> = {};

  for (const path of repoFiles.keys()) {
    const lower = path.toLowerCase();
    const isImage = PORTRAIT_ASSET_EXTENSIONS.some((ext) => lower.endsWith(ext));
    if (!isImage) {
      continue;
    }
    const parts = path.split("/").filter(Boolean);
    if (parts.length < 3) {
      continue;
    }
    const expression = parts[parts.length - 2];
    const speaker = parts[parts.length - 3];
    if (!speaker || !expression) {
      continue;
    }
    if (!speakerMap[speaker]) {
      speakerMap[speaker] = new Set();
    }
    speakerMap[speaker]?.add(expression);
  }

  const speakers: Record<string, string[]> = {};
  for (const [speaker, exprs] of Object.entries(speakerMap)) {
    speakers[speaker] = Array.from(exprs).sort();
  }

  return {
    speakers,
    validateExpressionExists(speaker: string, expression: string): boolean {
      const exprs = speakers[speaker];
      if (!exprs) {
        return false;
      }
      return exprs.includes(expression);
    },
  };
}

/**
 * Full Godot repository API reflection entry point.
 */
export function reflectGodotRepository(
  repoFiles: ReadonlyMap<string, string>,
  schema?: Pick<ProjectSchema, "excludedMethods">
): GodotRepoReflectionResult {
  const excludedMethods = schema?.excludedMethods ?? [...DEFAULT_EXCLUDED_METHODS];
  const metadata = parseGodotProjectMetadata(repoFiles);

  const targetSingletons =
    metadata.stateAutoloadShortcuts.length > 0
      ? metadata.stateAutoloadShortcuts
      : Object.keys(metadata.autoloadPaths);

  const functions: ReflectedFunction[] = [];
  const variables: ReflectedVariable[] = [];

  for (const singleton of targetSingletons) {
    const gdPath = metadata.autoloadPaths[singleton];
    if (!gdPath) {
      continue;
    }
    const gdSource = repoFiles.get(gdPath);
    if (!gdSource) {
      continue;
    }
    const parsed = parseGdScriptSymbols(singleton, gdSource, excludedMethods);
    functions.push(...parsed.functions);
    variables.push(...parsed.variables);
  }

  const { knownFlags, knownEvents } = harvestWorkspaceKeys(repoFiles, functions);
  const portraits = buildPortraitValidationIndex(repoFiles);

  return {
    singletons: targetSingletons,
    functions,
    variables,
    knownFlags,
    knownEvents,
    excludedMethods: [...excludedMethods],
    metadata,
    portraits,
  };
}
