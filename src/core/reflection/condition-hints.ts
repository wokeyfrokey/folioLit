import type {
  ProjectSchema,
  ReflectedVariable,
} from "@core/ast/schema-contract";

/**
 * Autocomplete candidates for inline `if / elif` condition editing.
 *
 * Built purely from the reflected API contract (state singleton variables, known
 * flags and query-role functions), so a project that names its state autoload
 * differently still gets relevant hints. Emission is unaffected: these are
 * suggestions, never required values.
 */
export function buildConditionHints(schema: ProjectSchema | null): string[] {
  const contract = schema?.apiContract;
  if (!contract) return [];

  const hints: string[] = [];
  const seen = new Set<string>();
  const push = (value: string): void => {
    if (value && !seen.has(value)) {
      seen.add(value);
      hints.push(value);
    }
  };

  // Numeric / boolean state variables: `StoryState.gab_tokens >= 1`
  for (const variable of contract.variables) {
    const ref = `${variable.singleton}.${variable.name}`;
    push(numericComparison(variable, ref));
    push(`${ref} == `);
  }

  // Known flags: `StoryState.get_flag("read_diary") == true`
  for (const flag of contract.knownFlags) {
    push(`StoryState.get_flag("${flag}") == true`);
    push(`StoryState.get_flag("${flag}") == false`);
    push(`StoryState.has_flag("${flag}")`);
  }

  // Condition-query helpers the game actually exposes.
  for (const fn of contract.functions) {
    if (fn.role === "condition-query") {
      const args = fn.params
        .map((p) => p.defaultValue ?? defaultArgFor(p.type))
        .join(", ");
      push(`${fn.singleton}.${fn.name}(${args}) == true`);
    }
  }

  return hints.slice(0, 40);
}

function numericComparison(variable: ReflectedVariable, ref: string): string {
  const type = variable.type.toLowerCase();
  if (type === "bool") return `${ref} == true`;
  if (type.includes("int") || type.includes("float")) return `${ref} >= 1`;
  return `${ref} == `;
}

function defaultArgFor(declaredType: string): string {
  const t = declaredType.toLowerCase();
  if (t === "bool") return "true";
  if (t === "int") return "1";
  if (t === "float") return "1.0";
  if (t === "string") return '""';
  return "";
}

/**
 * Extracts the condition expression of an emitted `if` / `elif` line so callers
 * can round-trip edits without re-parsing the whole file.
 */
export function stripConditionKeyword(line: string): string {
  if (!/^\s*(if|elif)\s+/.test(line)) return line.trim();
  return line.replace(/^\s*(if|elif)\s+/, "").replace(/:\s*$/, "").trim();
}
