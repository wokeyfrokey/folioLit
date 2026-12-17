/**
 * Engine-agnostic typed-parameter model for reflected game functions.
 *
 * The studio renders a configurator (toggles, steppers, quoted strings) from
 * these descriptors, and emission goes back through `serializeParamValue` so the
 * `.dialogue` text is always valid Dialogue Manager 3 syntax (`"text"`, `1`,
 * `1.5`, `true`, or a raw expression). Keeping the type->literal contract here
 * means no dialect driver or React component owns the quoting rules.
 */

export type ParamTypeKind =
  | "int"
  | "float"
  | "String"
  | "bool"
  | "Variant"
  /** Writer-authored raw GDScript (an expression, array, enum, …). */
  | "raw";

export type ParamControlKind =
  | "toggle"
  | "integer"
  | "decimal"
  | "text"
  | "raw";

/** Normalises GDScript annotations (`String`, `int`, `Array[String]`, `bool`) . */
export function classifyParamType(rawType: string | undefined): ParamTypeKind {
  const t = (rawType ?? "").trim();
  if (!t) return "raw";
  const base = (t.replace(/^Nullable\(/i, "").replace(/\)$/, "").split("[")[0] ?? "").trim();
  const lower = base.toLowerCase();
  if (lower === "int") return "int";
  if (lower === "float") return "float";
  if (lower === "bool") return "bool";
  if (lower === "string" || lower === "stringname") return "String";
  // `Variant`, `StringName`, arrays, dictionaries, enums, nodes: raw expression.
  if (lower === "variant") return "Variant";
  return "raw";
}

export function controlFor(type: ParamTypeKind): ParamControlKind {
  switch (type) {
    case "bool":
      return "toggle";
    case "int":
      return "integer";
    case "float":
      return "decimal";
    case "String":
      return "text";
    case "Variant":
    case "raw":
      return "raw";
  }
}

/** Human label used by the type-override selector. */
export const PARAM_TYPE_LABELS: Record<ParamTypeKind, string> = {
  int: "int",
  float: "float",
  String: "String",
  bool: "bool",
  Variant: "Variant",
  raw: "Raw Expression",
};

/** Every type a writer may force, including the escape hatch. */
export const PARAM_TYPE_CHOICES: ParamTypeKind[] = [
  "String",
  "int",
  "float",
  "bool",
  "Variant",
  "raw",
];

/**
 * Renders one argument as DM3/GDScript source.
 *
 * Strings are quoted (with `\\` and `\"` escaped), bools are lowercase literals,
 * numbers are normalised (`int` truncates toward zero so `1.7` becomes `1`), and
 * raw/variant values pass through verbatim so `StoryState.gab_tokens * 2` stays legal.
 */
export function serializeParamValue(type: ParamTypeKind, raw: string): string {
  const value = raw.trim();
  switch (type) {
    case "bool":
      return isTruthyLiteral(value) ? "true" : "false";
    case "int": {
      const n = Number(value);
      if (!Number.isFinite(n)) return "0";
      return String(Math.trunc(n));
    }
    case "float": {
      const n = Number(value);
      if (!Number.isFinite(n)) return "0.0";
      // Force a decimal point so GDScript keeps it a float, not an int.
      return Number.isInteger(n) ? `${n.toFixed(1)}` : String(n);
    }
    case "String":
      return quoteGdScriptString(value);
    case "Variant":
    case "raw":
      return value;
  }
}

/**
 * Reverses {@link serializeParamValue} for pre-filling an editor from an existing
 * `do Owner.func(...)` line.
 */
export function deserializeParamValue(type: ParamTypeKind, literal: string): string {
  const value = literal.trim();
  switch (type) {
    case "bool":
      return value === "true" ? "true" : "false";
    case "String":
      return unwrapStringLiteral(value);
    case "int":
    case "float": {
      const n = Number(value);
      return Number.isFinite(n) ? String(n) : value;
    }
    case "Variant":
    case "raw":
      return value;
  }
}

function isTruthyLiteral(value: string): boolean {
  return (
    value === "true" ||
    value === "1" ||
    value.toLowerCase() === "yes" ||
    value.toLowerCase() === "on"
  );
}

function quoteGdScriptString(value: string): string {
  // Re-quoting an already-quoted literal must not double-wrap it.
  if (/^".*"$/.test(value)) {
    const inner = unwrapStringLiteral(value);
    return `"${inner.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Splits a GDScript argument list on top-level commas, honouring nested quotes,
 * brackets and parentheses, so `do S.f("a, b", [1, 2])` yields two arguments.
 */export function splitTopLevelArgs(source: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let current = "";
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] ?? "";
    if (quote) {
      current += ch;
      if (ch === quote && source[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim() !== "") out.push(current.trim());
  return out;
}

/** Unwraps a `"quoted"` literal for display in a text field. */
export function unwrapStringLiteral(literal: string): string {
  const t = literal.trim();
  if (/^".*"$/.test(t)) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return t;
}

/**
 * Normalizes one emitted call argument (audit item 22): completed string
 * literals pass through; values carrying quotes, backslashes or TOP-LEVEL
 * commas become properly escaped double-quoted GDScript strings; plain
 * expressions (`[1, 2]`, `get_x()`, `HERO`) are never mangled.
 */
export function formatGdArg(arg: string): string {
  const trimmed = arg.trim();
  if (trimmed.length === 0) {
    return trimmed;
  }
  if (isCompleteGdStringLiteral(trimmed)) {
    return trimmed;
  }
  if (needsQuotedGdLiteral(trimmed)) {
    return `"${trimmed.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return trimmed;
}

function isCompleteGdStringLiteral(value: string): boolean {
  if (!value.startsWith('"') || !value.endsWith('"') || value.length < 2) {
    return false;
  }
  let escaped = false;
  for (let i = 1; i < value.length - 1; i += 1) {
    const ch = value[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      return false;
    }
  }
  return !escaped;
}

function needsQuotedGdLiteral(value: string): boolean {
  // Peel balanced bracket groups so a comma or quote that only appears
  // INSIDE an expression (`get_x("a", 1)`, `[1, 2]`) is not mistaken for
  // top-level prose punctuation.
  let stripped = value;
  for (;;) {
    const next = stripped
      .replace(/\([^()]*\)/g, "")
      .replace(/\[[^[\]]*\]/g, "")
      .replace(/\{[^{}]*\}/g, "");
    if (next === stripped) break;
    stripped = next;
  }
  return /[",\\]/.test(stripped);
}

export interface ParamEditorDescriptor {
  name: string;
  /** Type the driver reflected, normalised. */
  type: ParamTypeKind;
  declaredType: string;
  control: ParamControlKind;
  /** `<input step>` for numeric steppers. */
  step: "1" | "0.1";
  /** Pre-filled value (already deserialized for the control). */
  value: string;
  /** Quoted literal to emit when the writer leaves the field untouched. */
  fallbackLiteral: string;
  suggestions: string[];
  /** True when the parameter was reflected with a default. */
  hasDefault: boolean;
}

export interface BuildParamEditorInput {
  name: string;
  declaredType: string;
  defaultValue?: string;
  knownKeys?: readonly string[];
  /** Optional override chosen in the configurator. */
  forcedType?: ParamTypeKind;
}

/**
 * Parameters whose name implies a character/speaker get the known character keys
 * as suggestions even when the reflection did not tag them.
 */
function looksLikeCharacterParam(name: string): boolean {
  return /char|speaker|actor|who|person/i.test(name);
}

export function buildParamEditor(input: BuildParamEditorInput): ParamEditorDescriptor {
  const inferred = classifyParamType(input.declaredType);
  const type = input.forcedType ?? inferred;
  const control = controlFor(type);
  const literal = input.defaultValue ?? "";
  const hasDefault = input.defaultValue !== undefined;
  const suggestions = [...(input.knownKeys ?? [])];
  const step = control === "decimal" ? "0.1" : "1";
  return {
    name: input.name,
    type,
    declaredType: input.declaredType,
    control,
    step,
    value: hasDefault ? deserializeParamValue(type, literal) : defaultSeed(type, suggestions[0]),
    fallbackLiteral: hasDefault ? literal : serializeParamValue(type, defaultSeed(type, suggestions[0])),
    // Only text controls get suggestion chips; numbers/toggles have fixed domains.
    suggestions: control === "text" || looksLikeCharacterParam(input.name) ? suggestions : [],
    hasDefault,
  };
}

function defaultSeed(type: ParamTypeKind, firstSuggestion?: string): string {
  switch (type) {
    case "bool":
      return "true";
    case "int":
      return "1";
    case "float":
      return "1.0";
    case "String":
      return firstSuggestion ?? "";
    case "Variant":
    case "raw":
      return "";
  }
}

/**
 * Assembles `Owner.func(arg, arg)` from ordered editors. Exported so the
 * configurator, the `do` line editor and tests all agree on spacing.
 */
export function buildCallExpression(
  owner: string,
  functionName: string,
  values: readonly string[]
): string {
  const callee = owner ? `${owner}.${functionName}` : functionName;
  return `${callee}(${values.join(", ")})`;
}

/**
 * Inverse of {@link buildCallExpression}: recovers `Owner`, `name` and top-level
 * arguments from a `do Owner.func(...)` expression so an existing mutation can be
 * re-opened in the configurator. Returns null for anything that is not a call.
 */
export function parseCallExpression(
  expression: string
): { owner: string; name: string; args: string[] } | null {
  // Emitted lines carry a DM3 keyword (`do` / `call` / `wait`); the configurator
  // only cares about the call itself.
  const body = expression.trim().replace(/^(do|call|wait|speed)\s+/, "");
  const open = body.indexOf("(");
  const close = body.lastIndexOf(")");
  if (open <= 0 || close < open) return null;
  const callee = body.slice(0, open).trim();
  const inner = body.slice(open + 1, close);
  const [owner, name] = callee.includes(".")
    ? [callee.slice(0, callee.lastIndexOf(".")), callee.slice(callee.lastIndexOf(".") + 1)]
    : ["", callee];
  if (!name) return null;
  return {
    owner,
    name,
    args: inner.trim() === "" ? [] : splitTopLevelArgs(inner),
  };
}
