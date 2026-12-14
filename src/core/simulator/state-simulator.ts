export const EvalStatus = {
  NEUTRAL: 0,
  TRUE: 1,
  FALSE: -1,
  EVAL_ERROR: 2,
} as const;

export type EvalStatusCode = (typeof EvalStatus)[keyof typeof EvalStatus];

export type SimValue = number | string | boolean;

export interface SimulationState {
  vars: Record<string, SimValue>;
  flags: Record<string, boolean>;
}

export interface EvalResult {
  status: EvalStatusCode;
  value?: SimValue;
  error?: string;
}

type Token =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "ident"; value: string }
  | { kind: "op"; value: string }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "comma" };

class EvalSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalSyntaxError";
  }
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i] ?? "";
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Two-char operators
    const two = expr.slice(i, i + 2);
    if (
      two === "==" ||
      two === "!=" ||
      two === ">=" ||
      two === "<=" ||
      two === "&&" ||
      two === "||"
    ) {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }

    // Single-char operators & punctuation
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma" });
      i++;
      continue;
    }
    if (
      ch === ">" ||
      ch === "<" ||
      ch === "+" ||
      ch === "-" ||
      ch === "*" ||
      ch === "/" ||
      ch === "!"
    ) {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }

    // String literals
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = "";
      let closed = false;
      while (i < expr.length) {
        const c = expr[i] ?? "";
        if (c === "\\" && i + 1 < expr.length) {
          str += expr[i + 1] ?? "";
          i += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          i++;
          break;
        }
        str += c;
        i++;
      }
      if (!closed) {
        throw new EvalSyntaxError("Unterminated string literal.");
      }
      tokens.push({ kind: "string", value: str });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let numStr = "";
      let seenDot = false;
      while (i < expr.length) {
        const c = expr[i] ?? "";
        if (/[0-9]/.test(c)) {
          numStr += c;
          i++;
        } else if (c === "." && !seenDot) {
          seenDot = true;
          numStr += c;
          i++;
        } else {
          break;
        }
      }
      const parsed = Number(numStr);
      if (Number.isNaN(parsed)) {
        throw new EvalSyntaxError(`Invalid number: ${numStr}`);
      }
      tokens.push({ kind: "number", value: parsed });
      continue;
    }

    // Identifiers & keywords (including dotted paths like StoryState.gab_tokens)
    if (/[A-Za-z_]/.test(ch)) {
      let ident = "";
      while (i < expr.length && /[A-Za-z0-9_.]/.test(expr[i] ?? "")) {
        ident += expr[i] ?? "";
        i++;
      }
      if (ident === "true") {
        tokens.push({ kind: "boolean", value: true });
      } else if (ident === "false") {
        tokens.push({ kind: "boolean", value: false });
      } else if (ident === "and" || ident === "or" || ident === "not") {
        tokens.push({ kind: "op", value: ident });
      } else {
        tokens.push({ kind: "ident", value: ident });
      }
      continue;
    }

    throw new EvalSyntaxError(`Unexpected character: ${ch}`);
  }

  return tokens;
}

class ExpressionParser {
  private pos = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly state: SimulationState
  ) {}

  parse(): SimValue {
    const val = this.parseOr();
    if (this.pos < this.tokens.length) {
      throw new EvalSyntaxError("Unexpected trailing tokens in expression.");
    }
    return val;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const tok = this.tokens[this.pos];
    if (!tok) {
      throw new EvalSyntaxError("Unexpected end of expression.");
    }
    this.pos++;
    return tok;
  }

  private peekOp(): string | null {
    const tok = this.peek();
    return tok?.kind === "op" ? tok.value : null;
  }

  private parseOr(): SimValue {
    let left = this.parseAnd();
    while (this.peekOp() === "or" || this.peekOp() === "||") {
      this.consume();
      const right = this.parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  }

  private parseAnd(): SimValue {
    let left = this.parseEquality();
    while (this.peekOp() === "and" || this.peekOp() === "&&") {
      this.consume();
      const right = this.parseEquality();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  }

  private parseEquality(): SimValue {
    let left = this.parseComparison();
    while (this.peekOp() === "==" || this.peekOp() === "!=") {
      const op = this.peekOp();
      this.consume();
      const right = this.parseComparison();
      left = op === "==" ? left === right : left !== right;
    }
    return left;
  }

  private parseComparison(): SimValue {
    let left = this.parseAdditive();
    while (
      this.peekOp() === ">" ||
      this.peekOp() === "<" ||
      this.peekOp() === ">=" ||
      this.peekOp() === "<="
    ) {
      const op = this.peekOp();
      this.consume();
      const right = this.parseAdditive();
      if (typeof left !== "number" || typeof right !== "number") {
        throw new EvalSyntaxError("Numeric comparison requires number operands.");
      }
      if (op === ">") left = left > right;
      else if (op === "<") left = left < right;
      else if (op === ">=") left = left >= right;
      else left = left <= right;
    }
    return left;
  }

  private parseAdditive(): SimValue {
    let left = this.parseMultiplicative();
    while (this.peekOp() === "+" || this.peekOp() === "-") {
      const op = this.peekOp();
      this.consume();
      const right = this.parseMultiplicative();
      if (typeof left === "number" && typeof right === "number") {
        left = op === "+" ? left + right : left - right;
      } else if (op === "+" && typeof left === "string" && typeof right === "string") {
        left = left + right;
      } else {
        throw new EvalSyntaxError("Invalid operands for + / -.");
      }
    }
    return left;
  }

  private parseMultiplicative(): SimValue {
    let left = this.parseUnary();
    while (this.peekOp() === "*" || this.peekOp() === "/") {
      const op = this.peekOp();
      this.consume();
      const right = this.parseUnary();
      if (typeof left !== "number" || typeof right !== "number") {
        throw new EvalSyntaxError("Arithmetic requires number operands.");
      }
      if (op === "/") {
        if (right === 0) {
          throw new EvalSyntaxError("Division by zero.");
        }
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  private parseUnary(): SimValue {
    const op = this.peekOp();
    if (op === "not" || op === "!") {
      this.consume();
      return !Boolean(this.parseUnary());
    }
    if (op === "-") {
      this.consume();
      const val = this.parseUnary();
      if (typeof val !== "number") {
        throw new EvalSyntaxError("Unary minus requires a number.");
      }
      return -val;
    }
    return this.parsePrimary();
  }

  private parsePrimary(): SimValue {
    const tok = this.consume();
    if (tok.kind === "number" || tok.kind === "string" || tok.kind === "boolean") {
      return tok.value;
    }
    if (tok.kind === "lparen") {
      const inner = this.parseOr();
      const close = this.consume();
      if (close.kind !== "rparen") {
        throw new EvalSyntaxError("Expected closing parenthesis.");
      }
      return inner;
    }
    if (tok.kind === "ident") {
      // Function call: only allow whitelisted pure flag/state getters
      if (this.peek()?.kind === "lparen") {
        this.consume(); // '('
        const args: SimValue[] = [];
        if (this.peek()?.kind !== "rparen") {
          args.push(this.parseOr());
          while (this.peek()?.kind === "comma") {
            this.consume();
            args.push(this.parseOr());
          }
        }
        const close = this.consume();
        if (close.kind !== "rparen") {
          throw new EvalSyntaxError("Expected closing parenthesis in function call.");
        }

        const fnName = tok.value.split(".").pop() ?? tok.value;
        if (
          fnName === "has" ||
          fnName === "get_flag" ||
          fnName === "has_flag"
        ) {
          const key = String(args[0] ?? "");
          return Boolean(this.state.flags[key]);
        }
        throw new EvalSyntaxError(`Unknown or disallowed function: ${tok.value}`);
      }

      // Variable lookup (exact or suffix after singleton dot)
      if (Object.prototype.hasOwnProperty.call(this.state.vars, tok.value)) {
        const val = this.state.vars[tok.value];
        if (val !== undefined) return val;
      }
      const shortName = tok.value.split(".").pop();
      if (
        shortName &&
        Object.prototype.hasOwnProperty.call(this.state.vars, shortName)
      ) {
        const val = this.state.vars[shortName];
        if (val !== undefined) return val;
      }
      throw new EvalSyntaxError(`Unknown identifier: ${tok.value}`);
    }

    throw new EvalSyntaxError("Unexpected token in expression.");
  }
}

/**
 * Evaluates a Dialogue Manager condition expression in a 100% sandboxed environment.
 * Returns NEUTRAL (0) for empty/else conditions, TRUE (1), FALSE (-1), or EVAL_ERROR (2).
 */
export function evaluateCondition(
  conditionExpr: string,
  state: SimulationState
): EvalResult {
  const trimmed = conditionExpr.trim();
  if (trimmed === "") {
    return { status: EvalStatus.NEUTRAL, value: true };
  }

  try {
    const tokens = tokenize(trimmed);
    const parser = new ExpressionParser(tokens, state);
    const value = parser.parse();
    return {
      status: Boolean(value) ? EvalStatus.TRUE : EvalStatus.FALSE,
      value,
    };
  } catch (err) {
    return {
      status: EvalStatus.EVAL_ERROR,
      error: err instanceof Error ? err.message : "Evaluation error",
    };
  }
}

/**
 * Applies a simulated `do` mutation string (e.g. `gab_tokens += 1`, `set_flag("met_parent")`,
 * `set met_parent = true`) to a cloned SimulationState without mutating the input.
 */
export function applySimulatedMutation(
  mutationExpr: string,
  state: SimulationState
): SimulationState {
  const next: SimulationState = {
    vars: { ...state.vars },
    flags: { ...state.flags },
  };
  const trimmed = mutationExpr.trim().replace(/^do\s+/, "");

  // set_flag("key") / set_flag("key", true|false)
  const flagMatch =
    /^(?:[A-Za-z_][A-Za-z0-9_]*\.)?(?:set_flag|flag)\(\s*"([^"]+)"(?:\s*,\s*(true|false))?\s*\)$/.exec(
      trimmed
    );
  if (flagMatch?.[1]) {
    next.flags[flagMatch[1]] = flagMatch[2] ? flagMatch[2] === "true" : true;
    return next;
  }

  // clear_flag("key")
  const clearFlagMatch =
    /^(?:[A-Za-z_][A-Za-z0-9_]*\.)?clear_flag\(\s*"([^"]+)"\s*\)$/.exec(trimmed);
  if (clearFlagMatch?.[1]) {
    next.flags[clearFlagMatch[1]] = false;
    return next;
  }

  // set var = value | var += delta | var -= delta | var = value
  const assignMatch =
    /^(?:set\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*(\+=|-=|=)\s*(.+)$/.exec(trimmed);
  if (assignMatch?.[1] && assignMatch[2] && assignMatch[3]) {
    const rawKey = assignMatch[1];
    const key = rawKey.includes(".") && !Object.prototype.hasOwnProperty.call(next.vars, rawKey)
      ? rawKey.split(".").pop() ?? rawKey
      : rawKey;
    const op = assignMatch[2];
    const rhsResult = evaluateCondition(assignMatch[3], next);
    if (rhsResult.status === EvalStatus.EVAL_ERROR || rhsResult.value === undefined) {
      return next;
    }

    if (op === "=") {
      next.vars[key] = rhsResult.value;
    } else if (typeof rhsResult.value === "number") {
      const current = typeof next.vars[key] === "number" ? (next.vars[key] as number) : 0;
      next.vars[key] = op === "+=" ? current + rhsResult.value : current - rhsResult.value;
    }
  }

  return next;
}
