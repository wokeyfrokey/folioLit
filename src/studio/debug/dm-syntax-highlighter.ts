export type DmTokenKind =
  | "title"
  | "speaker"
  | "tag"
  | "choice"
  | "keyword"
  | "mutation"
  | "jump"
  | "comment"
  | "text";

export interface DmToken {
  kind: DmTokenKind;
  text: string;
}

/**
 * Zero-dependency Nathan Hoad `.dialogue` line tokenizer for read-only Debug & Diff syntax highlighting.
 */
export function tokenizeDialogueLine(line: string): DmToken[] {
  const trimmed = line.trimStart();
  const indent = line.slice(0, line.length - trimmed.length);
  const tokens: DmToken[] = [];

  if (indent) {
    tokens.push({ kind: "text", text: indent });
  }

  if (trimmed.startsWith("#")) {
    tokens.push({ kind: "comment", text: trimmed });
    return tokens;
  }
  if (trimmed.startsWith("~ ")) {
    tokens.push({ kind: "title", text: trimmed });
    return tokens;
  }
  if (trimmed.startsWith("=>")) {
    tokens.push({ kind: "jump", text: trimmed });
    return tokens;
  }
  if (/^(if|elif|else)\b/.test(trimmed)) {
    tokens.push({ kind: "keyword", text: trimmed });
    return tokens;
  }
  if (/^(do|set|emit)\b/.test(trimmed)) {
    tokens.push({ kind: "mutation", text: trimmed });
    return tokens;
  }
  if (trimmed.startsWith("- ")) {
    tokens.push({ kind: "choice", text: trimmed });
    return tokens;
  }

  const speakerMatch = /^([A-Za-z0-9_ ]+:(?!=))(.*)$/.exec(trimmed);
  if (speakerMatch?.[1]) {
    tokens.push({ kind: "speaker", text: speakerMatch[1] });
    tokens.push({ kind: "text", text: speakerMatch[2] ?? "" });
    return tokens;
  }

  tokens.push({ kind: "text", text: trimmed });
  return tokens;
}
