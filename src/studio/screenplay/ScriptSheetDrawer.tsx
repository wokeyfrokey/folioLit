import { useCallback, useMemo, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import { driverRegistry } from "@core/registry/driver-registry";
import { DiffCodeLines, DiffStatBadges } from "../debug/DiffCodeLines";
import { flushLiveDraftsSync } from "../hooks/flushLiveDraftsSync";
import { useLiveTextDraft } from "../hooks/useLiveTextDraft";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";
import {
  DRAWER_RIGHT_VARIANTS,
  DRAWER_TRANSITION,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";

type DialogueBeat = Extract<BeatNode, { kind: "dialogue_line" }>;

/** Local-first script-sheet line editor: commits after typing pauses/blur. */
function SheetLineTextEditor({
  beat,
  slashOpen,
  onSlashOpenChange,
  onUpdateLineText,
}: {
  beat: DialogueBeat;
  slashOpen: boolean;
  onSlashOpenChange: (open: boolean) => void;
  onUpdateLineText: (beatUid: string, newText: string) => void;
}) {
  const draft = useLiveTextDraft<HTMLTextAreaElement>(beat.text, (next) =>
    onUpdateLineText(beat.uid, next)
  );
  const syncSlashState = (next: string) => {
    if (next.endsWith("/")) {
      onSlashOpenChange(true);
    } else if (slashOpen) {
      onSlashOpenChange(false);
    }
  };
  return (
    <textarea
      ref={draft.ref}
      rows={2}
      defaultValue={draft.defaultValue}
      onChange={(e) => {
        syncSlashState(e.target.value);
        draft.onChange(e);
      }}
      onFocus={draft.onFocus}
      onBlur={draft.onBlur}
      onPaste={(e) => {
        e.preventDefault();
        const el = e.currentTarget;
        const pasted = e.clipboardData
          .getData("text/plain")
          .replace(/\u00A0/g, " ");
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? start;
        const next =
          el.value.slice(0, start) + pasted + el.value.slice(end);
        el.value = next;
        const caret = start + pasted.length;
        el.setSelectionRange(caret, caret);
        syncSlashState(next);
        draft.onValueChange(next);
      }}
      className="w-full resize-none rounded-lg border p-2 text-sm outline-none"
      style={{
        background: "var(--mss-canvas-bg)",
        borderColor: "var(--mss-border)",
      }}
    />
  );
}

export interface ScriptSheetDrawerProps {
  isOpen: boolean;
  file: ScriptFileAST | null;
  sectionTitle: string | null;
  schema: ProjectSchema;
  onClose: () => void;
  onUpdateLineText: (beatUid: string, newText: string) => void;
  onInsertSlashBeat?: (
    sectionTitle: string,
    cmd: "/line" | "/choice" | "/if" | "/effect" | "/jump"
  ) => void;
  onRevertBeat?: (beatUid: string) => void;
}

export function ScriptSheetDrawer({
  isOpen,
  file,
  sectionTitle,
  schema,
  onClose,
  onUpdateLineText,
  onInsertSlashBeat,
  onRevertBeat,
}: ScriptSheetDrawerProps) {
  const { isMobile } = useViewportMode();
  const handleClose = useCallback(() => {
    flushLiveDraftsSync();
    onClose();
  }, [onClose]);
  const [peekCode, setPeekCode] = useState(false);
  const [slashOpen, setSlashOpen] = useState(false);
  /** Git-style colored draft-vs-baseline rows by default; Clean Source is opt-out. */
  const [diffView, setDiffView] = useState(true);

  const section = useMemo(() => {
    if (!file) return null;
    if (sectionTitle) {
      return file.sections.find((s) => s.title === sectionTitle) ?? file.sections[0] ?? null;
    }
    return file.sections[0] ?? null;
  }, [file, sectionTitle]);

  const emittedCode = useMemo(() => {
    if (!file || !peekCode) return "";
    // Re-emitted on every AST change: this is the live local draft, not the
    // last published version.
    return driverRegistry.getActiveDialect().emitNonDestructiveFile(file);
  }, [file, peekCode]);

  const sheetContent = file && section ? (
    <>
      <div
        className="flex items-center justify-between border-b px-4 sm:px-5 py-3"
        style={{ borderColor: "var(--mss-border)" }}
      >
      <div className="min-w-0">
        <div className="truncate text-xs" style={{ color: "var(--mss-ink-muted)" }}>
          {file.fileName}
        </div>
        <h2 className="truncate text-sm font-bold">~ {section.title}</h2>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <m.button
          type="button"
          onClick={() => setPeekCode((p) => !p)}
          data-testid="mss-show-dialogue"
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="rounded-lg border px-2.5 py-1 text-xs font-medium min-h-[36px] md:min-h-0"
          style={{ borderColor: "var(--mss-border)" }}
        >
          {peekCode ? "Hide .dialogue" : "Show .dialogue"}
        </m.button>
        <m.button
          type="button"
          onClick={handleClose}
          whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="rounded-lg border px-2.5 py-1 text-xs font-medium"
            style={{ borderColor: "var(--mss-border)" }}
          >
            ✕
          </m.button>
        </div>
      </div>

      {peekCode ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            className="flex items-center justify-between gap-2 border-b px-5 py-1.5 text-[10px] uppercase tracking-wider"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
              color: "var(--mss-ink-muted)",
            }}
          >
            <span>Local draft · unsaved to GitHub (publish is explicit)</span>
            <span className="flex items-center gap-2 normal-case">
              <DiffStatBadges
                baselineText={file.baselineText ?? ""}
                currentText={emittedCode}
              />
              <button
                type="button"
                onClick={() => setDiffView((d) => !d)}
                data-testid="mss-diff-toggle"
                className="rounded border px-2 py-0.5 font-medium"
                style={{ borderColor: "var(--mss-border)" }}
              >
                {diffView ? "Diff View" : "Clean Source"}
              </button>
            </span>
          </div>
          <div className="flex-1 overflow-auto p-5" style={{ background: "var(--mss-canvas-bg)" }}>
            {diffView ? (
              <DiffCodeLines
                baselineText={file.baselineText ?? ""}
                currentText={emittedCode}
                mode="diff"
              />
            ) : (
              <pre className="font-mono text-xs leading-relaxed">{emittedCode}</pre>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {section.body.map((beat) => {
            if (beat.kind !== "dialogue_line") {
              return (
                <div
                  key={beat.uid}
                  className="rounded-lg border px-3 py-2 text-xs"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  [{beat.kind}] {beat.span.rawText.trim()}
                </div>
              );
            }

            const charRule = schema.characters.find(
              (c) => c.speaker.toLowerCase() === (beat.speaker ?? "").toLowerCase()
            );
            const charCount = beat.text.length;
            const overLimit = charCount > schema.maxLineLength;

            return (
              <div
                key={beat.uid}
                className="rounded-xl border p-3.5 space-y-2"
                style={{ borderColor: "var(--mss-border)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold">
                      {beat.speaker || "Narrator"}
                    </span>
                    {charRule && (
                      <select
                        aria-label="Expression"
                        defaultValue={beat.tags.find((t) => t.key === "expression")?.value ?? charRule.allowedExpressions[0] ?? "Base"}
                        className="mss-pill border px-2 py-0.5 text-[11px]"
                        style={{ borderColor: "var(--mss-border)" }}
                      >
                        {charRule.allowedExpressions.map((expr) => (
                          <option key={expr} value={expr}>
                            #{expr}
                          </option>
                        ))}
                        {charRule.disabledExpressions.map((expr) => (
                          <option
                            key={expr}
                            value={expr}
                            disabled
                            title={`Missing portrait folder: ${charRule.speaker}/${expr}/`}
                          >
                            #{expr} (missing)
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {beat.span.dirty && onRevertBeat && (
                      <button
                        type="button"
                        onClick={() => onRevertBeat(beat.uid)}
                        className="rounded border px-2 py-0.5 text-[10px] font-medium"
                        style={{
                          borderColor: "var(--mss-border)",
                          color: "var(--mss-ink-muted)",
                        }}
                      >
                        ↺ Revert to GitHub Version
                      </button>
                    )}
                    <span
                      className={`text-[11px] font-mono ${overLimit ? "text-amber-600 font-semibold" : ""}`}
                      style={!overLimit ? { color: "var(--mss-ink-muted)" } : undefined}
                    >
                      {charCount} / {schema.maxLineLength}
                    </span>
                  </div>
                </div>

                <SheetLineTextEditor
                  beat={beat}
                  slashOpen={slashOpen}
                  onSlashOpenChange={setSlashOpen}
                  onUpdateLineText={onUpdateLineText}
                />
              </div>
            );
          })}

          {slashOpen && (
            <div
              className="rounded-xl border p-2 text-xs shadow-lg"
              style={{
                background: "var(--mss-card-bg)",
                borderColor: "var(--mss-border)",
              }}
            >
              <div className="mb-1 font-semibold">Slash Commands</div>
              <div className="flex flex-wrap gap-1.5">
                {(["/line", "/choice", "/if", "/effect", "/jump"] as const).map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    onClick={() => {
                      setSlashOpen(false);
                      onInsertSlashBeat?.(section.title, cmd);
                    }}
                    className="mss-pill border px-2.5 py-0.5"
                    style={{ borderColor: "var(--mss-border)" }}
                  >
                    {cmd}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  ) : null;

  if (isMobile) {
    return isOpen && file && section ? (
      <BottomSheet
        ariaLabel={`${file.fileName} — ${section.title}`}
        testId="mss-script-sheet-drawer"
        onClose={handleClose}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {sheetContent}
        </div>
      </BottomSheet>
    ) : null;
  }

  return (
    <AnimatePresence>
      {isOpen && file && section && (
        <m.aside
          key="script-sheet-drawer"
          variants={DRAWER_RIGHT_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={DRAWER_TRANSITION}
          className="flex h-full w-full max-w-[680px] shrink-0 flex-col overflow-hidden border-l shadow-2xl"
          style={{
            background: "var(--mss-card-bg)",
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink)",
          }}
        >
          {sheetContent}
        </m.aside>
      )}
    </AnimatePresence>
  );
}
