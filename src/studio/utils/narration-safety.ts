/**
 * Pure lexical check for the narrow round-trip hazard flagged in Round 2
 * hardening: a **narration** dialogue line (no explicit speaker) whose text
 * begins with a `Name:`-shaped token or a `#` will silently mutate on the next
 * parse — the driver's `SPEAKER_PATTERN` (`^([A-Za-z0-9_ ]+):(?!=)`) will
 * re-interpret the first word as the speaker, or a leading `#` will re-parse as
 * a comment line, so the writer's text and speaker both drift.
 *
 * This helper deliberately re-derives the pattern locally instead of importing
 * it from `@drivers/dialects/godot-nathan-hoad/dialogue-syntax`:
 *  - the studio layer speaks to dialects through the `dialect-driver` port, not
 *    their internals — a small duplicated regex keeps that hex boundary clean.
 *  - the check is only used for a NON-BLOCKING inline hint; the serializer must
 *    continue to round-trip whatever the user commits (no silent mangling), so
 *    there is no correctness dependency on keeping the two patterns in lockstep.
 *
 * Kept DOM-free so it can be unit-tested under the `node` vitest environment.
 */

const LEADING_COLON_TOKEN = /^[A-Za-z0-9_ ]+:(?!=)/;
const LEADING_TAG = /^#/;

/**
 * Returns `true` if the FIRST LINE of a narration textarea's draft would
 * re-parse with a ghost speaker (`Word: …`) or as a comment (`#…`). Only
 * meaningful when the beat's speaker is empty — with a speaker set, the first
 * colon is unambiguously the speaker separator and the round-trip is safe.
 */
export function narrationReparseRisk(draft: string): boolean {
  const firstLine = (draft.split("\n", 1)[0] ?? "").replace(/\u00a0/g, " ").trimStart();
  if (firstLine.length === 0) {
    return false;
  }
  return LEADING_TAG.test(firstLine) || LEADING_COLON_TOKEN.test(firstLine);
}
