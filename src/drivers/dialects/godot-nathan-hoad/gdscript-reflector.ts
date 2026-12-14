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

/**
 * Everything under `addons/` is third-party plugin code (Dialogue Manager
 * itself included). None of it is writer-facing narrative state, so the
 * reflection scanner never surfaces it in `GAME FUNCTIONS`.
 */
export const ADDONS_DIRECTORY = "addons";

/**
 * Dialogue Manager / Godot engine internals that must never appear as draggable
 * game functions even when a plugin script is reached by another path.
 */
export const DIALOGUE_MANAGER_INTERNAL_METHODS = [
  "reseed_randomizer",
  "get_next_dialogue_line",
  "get_line",
  "get_dialogue_line",
  "show_dialogue_balloon",
  "get_dialogue_label",
  "callv_dotnet",
  "translate",
  "resolve_asset_path",
  "get_resource_path",
  "load_from",
  "start",
  "_get_property_list",
  "notification",
  "set_deferred",
] as const;

/**
 * Utility singleton name hints that are only surfaced when a `.dialogue`
 * script actually references them (save/volume/brightness helpers, etc.).
 */
export const UTILITY_SINGLETON_HINTS = [
  "settings",
  "audio",
  "sound",
  "volume",
  "input",
  "logger",
  "log",
  "utils",
  "util",
  "helper",
  "math",
  "debug",
  "telemetry",
  "analytics",
  "locale",
  "vfx",
  "sfx",
  "navigation",
  "scene",
] as const;

const DIALOGUE_STATE_NAME_HINTS = ["state", "story", "dialogue", "narrative", "flags"] as const;

export function isAddonPath(repoPath: string): boolean {
  return repoPath
    .replace(/\\/g, "/")
    .toLowerCase()
    .split("/")
    .includes(ADDONS_DIRECTORY);
}

export interface GodotProjectMetadata {
  stateAutoloadShortcuts: string[];
  autoloadPaths: Record<string, string>;
  /** Autoloads resolved to scripts under `addons/` (excluded from reflection). */
  excludedAddonAutoloads: string[];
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
  const excludedAddonAutoloads: string[] = [];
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
      let resolvedPath: string | null = null;
      if (unquoted.startsWith("*uid://") || unquoted.startsWith("uid://")) {
        resolvedPath = resolveUidToGdPath(unquoted, repoFiles);
      } else if (
        unquoted.startsWith("*res://") ||
        unquoted.startsWith("res://")
      ) {
        resolvedPath = normalizeResPath(unquoted);
      }
      if (!resolvedPath) {
        continue;
      }
      // Plugin internals (`addons/dialogue_manager/...`) never reach the writer-facing API.
      if (isAddonPath(resolvedPath)) {
        excludedAddonAutoloads.push(key);
        continue;
      }
      autoloadPaths[key] = resolvedPath;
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

  // A shortcut that only points at plugin code is not writer-facing state either.
  stateAutoloadShortcuts = stateAutoloadShortcuts.filter(
    (shortcut) => !excludedAddonAutoloads.includes(shortcut)
  );

  return {
    stateAutoloadShortcuts,
    autoloadPaths,
    excludedAddonAutoloads,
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
 * Dialogue Manager internals and `excludedMethods`.
 */
export function parseGdScriptSymbols(
  singleton: string,
  source: string,
  excludedMethods: readonly string[] = DEFAULT_EXCLUDED_METHODS,
  sourcePath?: string
): { functions: ReflectedFunction[]; variables: ReflectedVariable[] } {
  const excludedSet = new Set(
    [...excludedMethods, ...DIALOGUE_MANAGER_INTERNAL_METHODS].map((m) =>
      m.toLowerCase()
    )
  );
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
        ...(sourcePath ? { sourcePath } : {}),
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
 * Scans workspace `.dialogue` sources for the runtime identifiers writers
 * actually touch: `StoryState.add_tokens(1)`, `do add_tokens(...)`,
 * `if has_flag("x")`, `import "..." as alias`.
 */
export function collectDialogueReferences(
  repoFiles: ReadonlyMap<string, string>
): {
  singletons: Set<string>;
  functions: Set<string>;
  aliases: Set<string>;
  referenced(repoPath: string, fn: ReflectedFunction): boolean;
  directlyCalled(fn: ReflectedFunction): boolean;
} {
  const singletons = new Set<string>();
  const functions = new Set<string>();
  const aliases = new Set<string>();

  const memberAccess = /\b([A-Z][A-Za-z0-9_]*)\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/g;
  const bareCall = /\b([a-z_][a-z0-9_]*)\s*\(/g;
  const importAs = /\bas\s+([A-Za-z_][A-Za-z0-9_]*)/g;

  for (const [path, content] of repoFiles.entries()) {
    if (!path.toLowerCase().endsWith(".dialogue")) {
      continue;
    }
    for (const match of content.matchAll(memberAccess)) {
      const owner = match[1]?.toLowerCase();
      const member = match[2]?.toLowerCase();
      if (owner) {
        singletons.add(owner);
      }
      if (owner && member) {
        functions.add(`${owner}.${member}`);
        functions.add(member);
      }
    }
    for (const match of content.matchAll(bareCall)) {
      const name = match[1]?.toLowerCase();
      if (name) {
        functions.add(name);
      }
    }
    for (const match of content.matchAll(importAs)) {
      const alias = match[1]?.toLowerCase();
      if (alias) {
        aliases.add(alias);
      }
    }
  }

  return {
    singletons,
    functions,
    aliases,
    referenced(_repoPath: string, fn: ReflectedFunction): boolean {
      const singleton = fn.singleton.toLowerCase();
      const name = fn.name.toLowerCase();
      return (
        functions.has(name) ||
        functions.has(`${singleton}.${name}`) ||
        singletons.has(singleton)
      );
    },
    directlyCalled(fn: ReflectedFunction): boolean {
      const singleton = fn.singleton.toLowerCase();
      const name = fn.name.toLowerCase();
      return functions.has(name) || functions.has(`${singleton}.${name}`);
    },
  };
}

/**
 * Narrows reflected autoloads down to the ones that participate in Dialogue
 * Manager runtime state: `state_autoload_shortcuts` / schema-tagged singletons,
 * dialogue-state-named singletons (`StoryState`), and any other autoload a
 * `.dialogue` file actually references. Plugin (`addons/`) and unrelated
 * utility singletons (`Settings`, `Audio*`, ...) are dropped.
 */
export function selectDialogueStateSingletons(
  metadata: GodotProjectMetadata,
  refs: Pick<ReturnType<typeof collectDialogueReferences>, "singletons">,
  schemaTags: readonly string[] = []
): string[] {
  const explicit = new Set(
    [...schemaTags, ...metadata.stateAutoloadShortcuts].map((name) =>
      name.toLowerCase()
    )
  );
  const candidates = Object.keys(metadata.autoloadPaths).filter(
    (name) => !metadata.excludedAddonAutoloads.includes(name)
  );

  const isUtility = (name: string): boolean => {
    const lower = name.toLowerCase();
    return UTILITY_SINGLETON_HINTS.some((hint) => lower.includes(hint));
  };
  const isStateNamed = (name: string): boolean => {
    const lower = name.toLowerCase();
    return DIALOGUE_STATE_NAME_HINTS.some((hint) => lower.includes(hint));
  };

  const selected: string[] = [];
  const push = (name: string): void => {
    if (!selected.includes(name)) {
      selected.push(name);
    }
  };

  for (const name of candidates) {
    if (explicit.has(name.toLowerCase())) {
      push(name);
    }
  }
  for (const name of candidates) {
    // Anything a `.dialogue` file touches is writer-facing, even a utility
    // singleton like `Settings`.
    if (refs.singletons.has(name.toLowerCase())) {
      push(name);
    }
  }
  for (const name of candidates) {
    // Unreferenced ambient state helpers (e.g. `StoryState`) stay in.
    if (isStateNamed(name) && !isUtility(name)) {
      push(name);
    }
  }
  // Anything explicitly tagged in `project.godot`/schema but missing from
  // `[autoload]` is still a legitimate writer-facing singleton.
  for (const name of [...metadata.stateAutoloadShortcuts, ...schemaTags]) {
    if (!selected.includes(name)) {
      selected.push(name);
    }
  }
  return selected;
}

/**
 * Final pill-tray gate: no plugin internals, no engine plumbing, no
 * user-excluded methods. Only narrative state functions survive.
 */
export function isDialogueRelevantFunction(
  fn: ReflectedFunction,
  options: {
    excludedMethods?: readonly string[];
    refs?: Pick<
      ReturnType<typeof collectDialogueReferences>,
      "singletons" | "functions" | "referenced" | "directlyCalled"
    >;
    stateSingletons?: readonly string[];
  } = {}
): boolean {
  const lowerName = fn.name.toLowerCase();
  if (isAddonPath(fn.sourcePath ?? "")) {
    return false;
  }
  if ((DIALOGUE_MANAGER_INTERNAL_METHODS as readonly string[]).includes(lowerName)) {
    return false;
  }
  const excluded = new Set(
    (options.excludedMethods ?? []).map((m) => m.toLowerCase())
  );
  if (excluded.has(lowerName)) {
    return false;
  }
  const stateSingletons = new Set(
    (options.stateSingletons ?? []).map((s) => s.toLowerCase())
  );
  const refs = options.refs;
  if (stateSingletons.size === 0 && !refs) {
    // Nothing is known about this project's state API: only the hard
    // plugin/internal exclusions above apply.
    return true;
  }
  if (stateSingletons.has(fn.singleton.toLowerCase())) {
    return true;
  }
  return refs ? refs.referenced("", fn) : false;
}

/**
 * Produces the ordered pill list for `GAME FUNCTIONS (DRAG ONTO WIRE)`:
 * referenced-by-this-project functions first, then the remaining state API.
 */
export function filterGameFunctionPills(
  functions: readonly ReflectedFunction[],
  options: {
    excludedMethods?: readonly string[];
    repoFiles?: ReadonlyMap<string, string>;
    stateSingletons?: readonly string[];
    limit?: number;
  } = {}
): ReflectedFunction[] {
  const refs = options.repoFiles
    ? collectDialogueReferences(options.repoFiles)
    : undefined;
  const stateSingletons = options.stateSingletons ?? [];

  const seen = new Set<string>();
  const kept: ReflectedFunction[] = [];
  for (const fn of functions) {
    const key = `${fn.singleton}.${fn.name}`.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    if (
      !isDialogueRelevantFunction(fn, {
        excludedMethods: options.excludedMethods,
        refs,
        stateSingletons,
      })
    ) {
      continue;
    }
    seen.add(key);
    kept.push(fn);
  }

  const ranked = kept.sort((a, b) => {
    if (!refs) {
      return 0;
    }
    const aRef = refs.directlyCalled(a) ? 0 : 1;
    const bRef = refs.directlyCalled(b) ? 0 : 1;
    return aRef - bRef;
  });

  return options.limit === undefined ? ranked : ranked.slice(0, options.limit);
}

/**
 * Full Godot repository API reflection entry point.
 */
export function reflectGodotRepository(
  repoFiles: ReadonlyMap<string, string>,
  schema?: Pick<ProjectSchema, "excludedMethods" | "stateAutoloadShortcuts">
): GodotRepoReflectionResult {
  const excludedMethods = schema?.excludedMethods ?? [...DEFAULT_EXCLUDED_METHODS];
  const metadata = parseGodotProjectMetadata(repoFiles);
  const refs = collectDialogueReferences(repoFiles);

  const targetSingletons = selectDialogueStateSingletons(
    metadata,
    refs,
    schema?.stateAutoloadShortcuts ?? []
  );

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
    const parsed = parseGdScriptSymbols(
      singleton,
      gdSource,
      excludedMethods,
      gdPath
    );
    functions.push(...parsed.functions);
    variables.push(...parsed.variables);
  }

  const filteredFunctions = filterGameFunctionPills(functions, {
    excludedMethods,
    repoFiles,
    stateSingletons: targetSingletons,
  });
  const filteredVariables = variables.filter(
    (variable) =>
      !isAddonPath(metadata.autoloadPaths[variable.singleton] ?? "") &&
      targetSingletons.includes(variable.singleton)
  );

  const { knownFlags, knownEvents } = harvestWorkspaceKeys(repoFiles, filteredFunctions);
  const portraits = buildPortraitValidationIndex(repoFiles);

  return {
    singletons: targetSingletons,
    functions: filteredFunctions,
    variables: filteredVariables,
    knownFlags,
    knownEvents,
    excludedMethods: [...excludedMethods],
    metadata,
    portraits,
  };
}
