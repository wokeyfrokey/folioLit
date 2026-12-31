/**
 * Modal drawer for previewing every emitted Godot 4 `.tres` resource, editing
 * `export_settings`, and manually downloading single `.tres` files or the
 * `thought_formulas.folioformula` JSON sidecar.
 *
 * Uses plain `<pre>` rendering (zero `dangerouslySetInnerHTML`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, FileCode2, Settings2, X } from "lucide-react";
import {
  THOUGHT_FORMULAS_PATH,
  emitAllTresFiles,
  serializeThoughtFormulas,
  type ExistingTresMetadata,
  type FormulaExportSettings,
  type ThoughtFormulasDocument,
} from "@core/thought-formulas";
import { flushLiveDraftsSync } from "../hooks/flushLiveDraftsSync";
import { useLiveTextDraft } from "../hooks/useLiveTextDraft";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";

export interface TresPreviewDrawerProps {
  doc: ThoughtFormulasDocument;
  existingTresMeta?: ReadonlyMap<string, ExistingTresMetadata> | Readonly<Record<string, ExistingTresMetadata>>;
  onUpdateExportSettings: (patch: Partial<FormulaExportSettings>) => void;
  onClose: () => void;
}

function downloadText(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const SETTING_FIELDS: Array<{
  key: Exclude<
    keyof FormulaExportSettings,
    | "emitAvailableThoughts"
    | "emit_question_speaker"
    | "question_speaker_property"
    | "emit_relationship_tokens"
    | "relationship_token_property"
  >;
  label: string;
}> = [
  { key: "thoughtScriptPath", label: "thought.gd Script Path" },
  { key: "thoughtCombinationScriptPath", label: "thought_combinations.gd Script Path" },
  { key: "questionReferenceScriptPath", label: "question_reference.gd Script Path" },
  { key: "questionScriptPath", label: "question.gd Script Path" },
  { key: "dataRootDir", label: "Data Root Directory (repo-relative)" },
  { key: "dialogueBranchBasePath", label: "Dialogue Branch Base Path (res://)" },
  { key: "orphanScanFolder", label: "Orphan Dialogue Scan Folder" },
];

/** Local-first text input for one `.tres` export setting. */
function ExportSettingTextInput({
  settingKey,
  value,
  onUpdateExportSettings,
  dataTestId,
  className,
}: {
  settingKey: keyof FormulaExportSettings;
  value: string;
  onUpdateExportSettings: (patch: Partial<FormulaExportSettings>) => void;
  dataTestId?: string;
  className: string;
}) {
  const draft = useLiveTextDraft(value, (next) =>
    onUpdateExportSettings({ [settingKey]: next } as Partial<FormulaExportSettings>)
  );
  return (
    <input
      type="text"
      ref={draft.ref}
      defaultValue={draft.defaultValue}
      data-testid={dataTestId}
      onChange={draft.onChange}
      onFocus={draft.onFocus}
      onBlur={draft.onBlur}
      className={className}
      style={{ borderColor: "var(--mss-border)" }}
    />
  );
}

export function TresPreviewDrawer({
  doc,
  existingTresMeta,
  onUpdateExportSettings,
  onClose,
}: TresPreviewDrawerProps) {
  const { isMobile } = useViewportMode();
  const [tab, setTab] = useState<"preview" | "settings">("preview");
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const handleClose = useCallback(() => {
    flushLiveDraftsSync();
    onClose();
  }, [onClose]);

  const metaRecord = useMemo(() => {
    const out: Record<string, ExistingTresMetadata> = {};
    if (existingTresMeta instanceof Map) {
      for (const [k, v] of existingTresMeta.entries()) out[k] = v;
    } else if (existingTresMeta) {
      Object.assign(out, existingTresMeta);
    }
    return out;
  }, [existingTresMeta]);

  const emitted = useMemo(
    () => emitAllTresFiles(doc, metaRecord),
    [doc, metaRecord]
  );

  const [selectedPath, setSelectedPath] = useState<string>(emitted[0]?.repoPath ?? "");

  useEffect(() => {
    if (!emitted.some((f) => f.repoPath === selectedPath)) {
      setSelectedPath(emitted[0]?.repoPath ?? "");
    }
  }, [emitted, selectedPath]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        handleClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [handleClose]);

  const selectedFile = emitted.find((f) => f.repoPath === selectedPath) ?? null;
  const selectedMeta = selectedFile ? metaRecord[selectedFile.repoPath] : undefined;

  const grouped = useMemo(() => {
    return {
      thoughts: emitted.filter((f) => f.kind === "thought"),
      question_references: emitted.filter((f) => f.kind === "question_reference"),
      questions: emitted.filter((f) => f.kind === "question"),
    };
  }, [emitted]);

  const cardBody = (
      <div
        role={isMobile ? undefined : "dialog"}
        aria-modal={isMobile ? undefined : "true"}
        aria-label={isMobile ? undefined : ".tres Preview and Export Settings"}
        className={
          isMobile
            ? "flex min-h-0 flex-1 flex-col overflow-hidden"
            : "flex h-[min(82vh,720px)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
        }
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        {/* Header */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-surface-elevated)",
          }}
        >
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold">Godot 4 .tres Emitter</h2>
            <span
              className="mss-pill px-2 py-0.5 text-[10px] font-semibold"
              style={{
                background: "var(--accent-soft)",
                color: "var(--mss-cta)",
              }}
            >
              {emitted.length} files
            </span>
            <span
              className="hidden text-[10px] sm:inline"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              Auto-generated on push
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab("preview")}
              className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={
                tab === "preview"
                  ? {
                      borderColor: "var(--mss-cta)",
                      background: "var(--mss-cta)",
                      color: "var(--mss-cta-ink)",
                    }
                  : {
                      borderColor: "var(--mss-border)",
                      color: "var(--mss-ink-muted)",
                    }
              }
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              Preview
            </button>
            <button
              type="button"
              onClick={() => setTab("settings")}
              className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={
                tab === "settings"
                  ? {
                      borderColor: "var(--mss-cta)",
                      background: "var(--mss-cta)",
                      color: "var(--mss-cta-ink)",
                    }
                  : {
                      borderColor: "var(--mss-border)",
                      color: "var(--mss-ink-muted)",
                    }
              }
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              Export Settings
            </button>
            <button
              type="button"
              onClick={() =>
                downloadText(
                  THOUGHT_FORMULAS_PATH,
                  serializeThoughtFormulas(doc),
                  "application/json;charset=utf-8"
                )
              }
              className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
              title={`Download ${THOUGHT_FORMULAS_PATH}`}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              JSON
            </button>
            <button
              type="button"
              aria-label="Close .tres preview"
              onClick={handleClose}
              className="rounded-lg p-1.5 hover:opacity-75"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {tab === "preview" ? (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {/* File list */}
            <div
              className="max-h-48 overflow-y-auto border-b p-2 text-xs md:max-h-none md:w-64 md:shrink-0 md:border-b-0 md:border-r"
              style={{ borderColor: "var(--mss-border)" }}
            >
              {(
                [
                  ["thoughts/", grouped.thoughts],
                  ["question_references/", grouped.question_references],
                  ["questions/", grouped.questions],
                ] as const
              ).map(([label, list]) => (
                <div key={label} className="mb-3">
                  <div
                    className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    {label} ({list.length})
                  </div>
                  <div className="space-y-0.5">
                    {list.map((file) => {
                      const base = file.repoPath.split("/").pop() ?? file.repoPath;
                      const active = file.repoPath === selectedPath;
                      return (
                        <button
                          key={file.repoPath}
                          type="button"
                          onClick={() => setSelectedPath(file.repoPath)}
                          className="block w-full truncate rounded-lg px-2 py-1 text-left font-mono text-[11px]"
                          style={{
                            background: active ? "var(--accent-soft)" : undefined,
                            color: active ? "var(--mss-cta)" : "var(--mss-ink)",
                          }}
                          title={file.repoPath}
                        >
                          {base}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {emitted.length === 0 && (
                <p
                  className="px-2 py-4 text-center text-[11px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  No thoughts or questions defined yet.
                </p>
              )}
            </div>

            {/* Code preview */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {selectedFile ? (
                <>
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-[11px]"
                    style={{ borderColor: "var(--mss-border)" }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <code
                        className="truncate font-mono"
                        style={{ color: "var(--mss-ink-muted)" }}
                      >
                        {selectedFile.repoPath}
                      </code>
                      <span
                        data-testid="mss-tres-uid-badge"
                        className="mss-pill shrink-0 px-2 py-0.5 font-mono text-[9px] font-semibold"
                        style={
                          selectedMeta?.existingUid
                            ? {
                                background: "var(--mss-pill-pos-bg)",
                                color: "var(--mss-pill-pos-ink)",
                              }
                            : {
                                background: "var(--mss-surface-elevated)",
                                color: "var(--mss-ink-muted)",
                              }
                        }
                      >
                        {selectedMeta?.existingUid
                          ? `Preserved ${selectedMeta.existingUid}`
                          : "New file · Godot assigns uid://"}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="mss-tres-copy-btn"
                        onClick={() => {
                          if (!navigator.clipboard?.writeText) return;
                          void navigator.clipboard
                            .writeText(selectedFile.content)
                            .then(() => {
                              setCopied(true);
                              if (copyTimerRef.current !== null) {
                                window.clearTimeout(copyTimerRef.current);
                              }
                              copyTimerRef.current = window.setTimeout(
                                () => setCopied(false),
                                1600
                              );
                            })
                            .catch(() => {
                              /* clipboard denied or unavailable */
                            });
                        }}
                        className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium"
                        style={{ borderColor: "var(--mss-border)" }}
                      >
                        {copied ? (
                          <Check className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        {copied ? "Copied" : "Copy"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadText(
                            selectedFile.repoPath.split("/").pop() ?? "resource.tres",
                            selectedFile.content
                          )
                        }
                        className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium"
                        style={{ borderColor: "var(--mss-border)" }}
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        Download .tres
                      </button>
                    </div>
                  </div>
                  <pre
                    data-testid="mss-tres-preview-code"
                    className="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed"
                    style={{ background: "var(--mss-canvas-bg)" }}
                  >
                    {selectedFile.content}
                  </pre>
                </>
              ) : (
                <div
                  className="flex flex-1 items-center justify-center p-6 text-xs"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  Select a generated file to preview its Godot 4 .tres source.
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-3 text-xs">
            <p style={{ color: "var(--mss-ink-muted)" }}>
              Changes update the emitted paths on the next push to GitHub. Never
              fabricates <code>uid://</code> values; existing UIDs scanned from
              your repo are preserved automatically.
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {SETTING_FIELDS.map(({ key, label }) => (
                <label key={key} className="block space-y-1">
                  <span
                    className="text-[11px] font-semibold"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    {label}
                  </span>
                  <ExportSettingTextInput
                    settingKey={key}
                    value={doc.export_settings[key]}
                    onUpdateExportSettings={onUpdateExportSettings}
                    className="w-full rounded-lg border bg-transparent px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--mss-cta)]"
                  />
                </label>
              ))}
            </div>
            <label
              className="flex items-start gap-2 rounded-xl border p-3"
              style={{ borderColor: "var(--mss-border)" }}
            >
              <input
                type="checkbox"
                checked={doc.export_settings.emitAvailableThoughts}
                onChange={(e) =>
                  onUpdateExportSettings({
                    emitAvailableThoughts: e.target.checked,
                  })
                }
                className="mt-0.5 h-4 w-4 accent-[var(--mss-cta)]"
              />
              <span>
                <span className="block font-semibold">
                  Emit <code>available_thoughts</code> on Question `.tres` files
                </span>
                <span style={{ color: "var(--mss-ink-muted)" }}>
                  When enabled, reveals the <strong>In Q</strong> checkbox column
                  in the Words & Categories panel and writes the typed{" "}
                  <code>Array[ExtResource("3_thought")]</code> pool.
                </span>
              </span>
            </label>
            <div
              className="rounded-xl border p-3 space-y-2"
              style={{ borderColor: "var(--mss-border)" }}
              data-testid="mss-tres-speaker-section"
            >
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  data-testid="mss-tres-emit-speaker"
                  checked={Boolean(doc.export_settings.emit_question_speaker)}
                  onChange={(e) =>
                    onUpdateExportSettings({
                      emit_question_speaker: e.target.checked,
                    })
                  }
                  className="mt-0.5 h-4 w-4 accent-[var(--mss-cta)]"
                />
                <span>
                  <span className="block font-semibold">
                    Emit speaker on Question `.tres`
                  </span>
                  <span style={{ color: "var(--mss-ink-muted)" }}>
                    Keep off until question.gd adds an @export speaker field in
                    Godot. Until then, Asked By stays in
                    thought_formulas.folioformula for writers.
                  </span>
                </span>
              </label>
              {doc.export_settings.emit_question_speaker && (
                <label className="block space-y-1">
                  <span
                    className="text-[11px] font-semibold"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    Godot property name
                  </span>
                  <ExportSettingTextInput
                    settingKey="question_speaker_property"
                    value={doc.export_settings.question_speaker_property ?? "speaker"}
                    onUpdateExportSettings={onUpdateExportSettings}
                    dataTestId="mss-tres-speaker-property"
                    className="w-48 max-w-full rounded-lg border bg-transparent px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--mss-cta)]"
                  />
                  <span
                    className="block text-[10px]"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    GDScript identifier; blank or invalid falls back to{" "}
                    <code>speaker</code>. Reflected live in the `.tres` preview.
                  </span>
                </label>
              )}
            </div>
            <div
              className="rounded-xl border p-3 space-y-2"
              style={{ borderColor: "var(--mss-border)" }}
              data-testid="mss-tres-tokens-section"
            >
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  data-testid="mss-tres-emit-tokens"
                  checked={Boolean(doc.export_settings.emit_relationship_tokens)}
                  onChange={(e) =>
                    onUpdateExportSettings({
                      emit_relationship_tokens: e.target.checked,
                    })
                  }
                  className="mt-0.5 h-4 w-4 accent-[var(--mss-cta)]"
                />
                <span>
                  <span className="block font-semibold">
                    Emit token_delta on ThoughtCombination `.tres`
                  </span>
                  <span style={{ color: "var(--mss-ink-muted)" }}>
                    Sidecar-only by default. Keep off until
                    thought_combinations.gd adds{" "}
                    <code>@export var token_delta: int = 0</code> in Godot.
                    Until then every score stays in
                    thought_formulas.folioformula for writers.
                  </span>
                </span>
              </label>
              {doc.export_settings.emit_relationship_tokens && (
                <label className="block space-y-1">
                  <span
                    className="text-[11px] font-semibold"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    Godot property name
                  </span>
                  <ExportSettingTextInput
                    settingKey="relationship_token_property"
                    value={
                      doc.export_settings.relationship_token_property ??
                      "token_delta"
                    }
                    onUpdateExportSettings={onUpdateExportSettings}
                    dataTestId="mss-tres-token-property"
                    className="w-48 max-w-full rounded-lg border bg-transparent px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--mss-cta)]"
                  />
                  <span
                    className="block text-[10px]"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    GDScript identifier; blank or invalid falls back to{" "}
                    <code>token_delta</code>. Reflected live in the `.tres`
                    preview.
                  </span>
                </label>
              )}
            </div>
          </div>
        )}
      </div>
  );

  if (isMobile) {
    return (
      <BottomSheet
        ariaLabel=".tres Preview and Export Settings"
        testId="mss-tres-preview-drawer"
        onClose={handleClose}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {cardBody}
        </div>
      </BottomSheet>
    );
  }

  return (
    <div
      data-testid="mss-tres-preview-drawer"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(15, 23, 42, 0.5)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      {cardBody}
    </div>
  );
}
