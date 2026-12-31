/**
 * Shared workspace Tags Manager modal (`tags.foliotags`).
 *
 * Mirrors `CastRegistryModal.tsx`: desktop modal + mobile `BottomSheet`,
 * Escape/Tab focus trap, repo-file caption, and safe two-option impact
 * confirmation whenever deleting/renaming affects live `.dialogue` scripts.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  formatLineTag,
  getLineTagsFilePath,
  normalizeTagTypeKey,
  parseLineTag,
  sanitizeTagValue,
  validateTagTypeKey,
  type LineTagType,
  type LineTagsDocument,
  type TagScriptOccurrence,
  type WorkspaceTagInventory,
  type WorkspaceTagInventoryEntry,
  type WorkspaceTagTypeStats,
} from "@core/line-tags";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import { SidebarConfirmDialog } from "../sidebar/SidebarConfirmDialog";
import { BottomSheet } from "../ui/BottomSheet";
import { useViewportMode } from "../hooks/useViewportMode";
import {
  TAG_COLOR_SWATCHES,
  resolveTagAccentHex,
  tagPillStyle,
  tagPrefixBadgeStyle,
} from "./tag-colors";

const PLAIN_OPTION = "__plain__";

export interface TagsManagerModalProps {
  open: boolean;
  onClose: () => void;
  project: NarrativeProjectAST;
  lineTagsDoc: LineTagsDocument;
  inventory: WorkspaceTagInventory;
  onAddTagType: (input: {
    key: string;
    label: string;
    color?: string;
    description?: string;
  }) => { type: LineTagType | null; error: string | null };
  onUpdateTagType: (
    id: string,
    patch: { key?: string; label?: string; color?: string; description?: string },
    cascadeScripts: boolean
  ) => string | null;
  onDeleteTagType: (id: string, stripFromScripts: boolean) => void;
  onAddTagPreset: (input: {
    typeKey: string | null;
    value: string;
    description?: string;
  }) => string | null;
  onUpdateTagPreset: (
    id: string,
    patch: { typeKey?: string | null; value?: string; description?: string },
    cascadeScripts: boolean
  ) => string | null;
  onDeleteTagPreset: (
    id: string,
    stripRaw: string | null,
    stripFromScripts: boolean
  ) => void;
  onRenameScriptTag: (oldRaw: string, newRaw: string) => void;
  onRemoveScriptTag: (rawTag: string) => void;
  onJumpToOccurrence: (occ: TagScriptOccurrence) => void;
}

type ConfirmState =
  | {
      kind: "delete-type";
      type: LineTagType;
      occurrenceCount: number;
      scriptCount: number;
    }
  | {
      kind: "delete-tag";
      entry: WorkspaceTagInventoryEntry;
    }
  | null;

export function TagsManagerModal({
  open,
  onClose,
  project,
  lineTagsDoc,
  inventory,
  onAddTagType,
  onUpdateTagType,
  onDeleteTagType,
  onAddTagPreset,
  onUpdateTagPreset,
  onDeleteTagPreset,
  onRenameScriptTag,
  onRemoveScriptTag,
  onJumpToOccurrence,
}: TagsManagerModalProps) {
  const { isMobile } = useViewportMode();
  const repoPath = getLineTagsFilePath(project.targetDialogueDir ?? "");
  const contentRef = useRef<HTMLDivElement | null>(null);
  const confirmRef = useRef<ConfirmState>(null);

  const [tab, setTab] = useState<"types" | "all">("types");
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  confirmRef.current = confirm;

  // --- Tag Types tab state ---
  const [addingType, setAddingType] = useState(false);
  const [newTypeKey, setNewTypeKey] = useState("");
  const [newTypeLabel, setNewTypeLabel] = useState("");
  const [newTypeDesc, setNewTypeDesc] = useState("");
  const [newTypeColor, setNewTypeColor] = useState<string>(
    TAG_COLOR_SWATCHES[0]?.id ?? "violet"
  );
  const [newTypeError, setNewTypeError] = useState<string | null>(null);

  const [editingTypeId, setEditingTypeId] = useState<string | null>(null);
  const [editTypeKey, setEditTypeKey] = useState("");
  const [editTypeLabel, setEditTypeLabel] = useState("");
  const [editTypeDesc, setEditTypeDesc] = useState("");
  const [editTypeColor, setEditTypeColor] = useState<string>("slate");
  const [editTypeCascade, setEditTypeCascade] = useState(true);
  const [editTypeError, setEditTypeError] = useState<string | null>(null);

  // --- All Tags tab state ---
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState<string>("__all__");
  const [expandedRaw, setExpandedRaw] = useState<Set<string>>(() => new Set());

  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetType, setNewPresetType] = useState<string>(
    lineTagsDoc.types[0]?.key ?? PLAIN_OPTION
  );
  const [newPresetValue, setNewPresetValue] = useState("");
  const [newPresetDesc, setNewPresetDesc] = useState("");
  const [newPresetError, setNewPresetError] = useState<string | null>(null);

  const [editingTagRaw, setEditingTagRaw] = useState<string | null>(null);
  const [editTagType, setEditTagType] = useState<string>(PLAIN_OPTION);
  const [editTagValue, setEditTagValue] = useState("");
  const [editTagDesc, setEditTagDesc] = useState("");
  const [editTagCascade, setEditTagCascade] = useState(true);
  const [editTagError, setEditTagError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setConfirm(null);
    setAddingType(false);
    setEditingTypeId(null);
    setAddingPreset(false);
    setEditingTagRaw(null);
    setNewTypeError(null);
    setEditTypeError(null);
    setNewPresetError(null);
    setEditTagError(null);
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    return () => {
      previous?.focus?.();
    };
  }, [open]);

  // Escape close + Tab focus trap.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmRef.current) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const root =
        contentRef.current?.closest<HTMLElement>('[role="dialog"]') ??
        contentRef.current;
      if (!root) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"
        )
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  const registeredStats = useMemo(
    () => inventory.types.filter((t) => !t.isUnregistered && t.type !== null),
    [inventory.types]
  );
  const unregisteredStats = useMemo(
    () => inventory.types.filter((t) => t.isUnregistered),
    [inventory.types]
  );

  const filteredTags = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventory.tags.filter((entry) => {
      if (filterType === PLAIN_OPTION && entry.typeKey !== null) return false;
      if (
        filterType !== "__all__" &&
        filterType !== PLAIN_OPTION &&
        entry.typeKey !== filterType
      ) {
        return false;
      }
      if (!q) return true;
      return (
        entry.raw.toLowerCase().includes(q) ||
        entry.value.toLowerCase().includes(q) ||
        (entry.typeKey ?? "").toLowerCase().includes(q) ||
        (entry.preset?.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [inventory.tags, search, filterType]);

  if (!open) return null;

  const inputClass = isMobile
    ? "min-h-[44px] text-[16px]"
    : "h-8 text-xs";

  const submitNewType = () => {
    const err = validateTagTypeKey(
      newTypeKey,
      lineTagsDoc.types.map((t) => t.key)
    );
    if (err) {
      setNewTypeError(err);
      return;
    }
    const key = normalizeTagTypeKey(newTypeKey)!;
    const res = onAddTagType({
      key,
      label: newTypeLabel.trim() || key.charAt(0).toUpperCase() + key.slice(1),
      color: newTypeColor,
      description: newTypeDesc.trim() || undefined,
    });
    if (res.error) {
      setNewTypeError(res.error);
      return;
    }
    setAddingType(false);
    setNewTypeKey("");
    setNewTypeLabel("");
    setNewTypeDesc("");
    setNewTypeError(null);
  };

  const startEditType = (stat: WorkspaceTagTypeStats) => {
    if (!stat.type) return;
    setEditingTypeId(stat.type.id);
    setEditTypeKey(stat.type.key);
    setEditTypeLabel(stat.type.label);
    setEditTypeDesc(stat.type.description ?? "");
    setEditTypeColor(stat.type.color ?? "slate");
    setEditTypeCascade(true);
    setEditTypeError(null);
  };

  const submitEditType = (type: LineTagType) => {
    const err = onUpdateTagType(
      type.id,
      {
        key: editTypeKey,
        label: editTypeLabel,
        color: editTypeColor,
        description: editTypeDesc,
      },
      editTypeCascade
    );
    if (err) {
      setEditTypeError(err);
      return;
    }
    setEditingTypeId(null);
    setEditTypeError(null);
  };

  const registerMissingType = (key: string) => {
    const label = key.charAt(0).toUpperCase() + key.slice(1);
    onAddTagType({ key, label, color: "amber" });
  };

  const submitNewPreset = () => {
    const typeKey = newPresetType === PLAIN_OPTION ? null : newPresetType;
    const err = onAddTagPreset({
      typeKey,
      value: newPresetValue,
      description: newPresetDesc.trim() || undefined,
    });
    if (err) {
      setNewPresetError(err);
      return;
    }
    setAddingPreset(false);
    setNewPresetValue("");
    setNewPresetDesc("");
    setNewPresetError(null);
  };

  const startEditTag = (entry: WorkspaceTagInventoryEntry) => {
    setEditingTagRaw(entry.raw);
    setEditTagType(entry.typeKey ?? PLAIN_OPTION);
    setEditTagValue(entry.value);
    setEditTagDesc(entry.preset?.description ?? "");
    setEditTagCascade(true);
    setEditTagError(null);
  };

  const submitEditTag = (entry: WorkspaceTagInventoryEntry) => {
    const nextTypeKey = editTagType === PLAIN_OPTION ? null : editTagType;
    const cleanValue = sanitizeTagValue(editTagValue);
    if (!cleanValue) {
      setEditTagError("Tag value can't be empty or contain [, ], #, or :.");
      return;
    }
    const nextRaw = formatLineTag(nextTypeKey, cleanValue);
    if (!nextRaw) {
      setEditTagError("Invalid tag key or value.");
      return;
    }
    if (entry.preset) {
      const err = onUpdateTagPreset(
        entry.preset.id,
        {
          typeKey: nextTypeKey,
          value: cleanValue,
          description: editTagDesc,
        },
        editTagCascade
      );
      if (err) {
        setEditTagError(err);
        return;
      }
    } else if (nextRaw !== entry.raw) {
      onRenameScriptTag(entry.raw, nextRaw);
    }
    setEditingTagRaw(null);
    setEditTagError(null);
  };

  const toggleExpand = (raw: string) => {
    setExpandedRaw((prev) => {
      const next = new Set(prev);
      if (next.has(raw)) next.delete(raw);
      else next.add(raw);
      return next;
    });
  };

  const body = (
    <div
      ref={contentRef}
      className="flex min-h-0 flex-1 flex-col"
      data-testid="mss-tags-modal-content"
    >
      {/* Header */}
      <div
        className="flex items-start justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 shrink-0" style={{ color: "var(--mss-ink)" }} aria-hidden="true" />
            <h2
              id="mss-tags-modal-title"
              className="text-sm font-bold"
              style={{ color: "var(--mss-ink)" }}
            >
              Tags ({lineTagsDoc.types.length} types · {inventory.tags.length} tags)
            </h2>
            <span
              title={`Stored in repo: ${repoPath} — pushed with your branch for teammates`}
              aria-label={`Stored in repo: ${repoPath}`}
              className="inline-flex items-center opacity-60"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p
            data-testid="mss-tags-repo-caption"
            className="mt-1 text-[10px]"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            Repo file: <code className="font-mono">{repoPath}</code>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close tags modal"
          data-testid="mss-tags-modal-close"
          className="mss-touch-target flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border hover:opacity-75"
          style={{
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
          }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Tabs */}
      <div
        className="flex shrink-0 items-center gap-1 border-b px-4 py-2"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <button
          type="button"
          data-testid="mss-tags-tab-types"
          aria-pressed={tab === "types"}
          onClick={() => setTab("types")}
          className="mss-pill border px-3 py-1 text-xs font-semibold"
          style={
            tab === "types"
              ? {
                  background: "var(--mss-cta)",
                  color: "var(--mss-cta-ink)",
                  borderColor: "var(--mss-cta)",
                }
              : {
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink-muted)",
                }
          }
        >
          Tag Types ({registeredStats.length})
        </button>
        <button
          type="button"
          data-testid="mss-tags-tab-all"
          aria-pressed={tab === "all"}
          onClick={() => setTab("all")}
          className="mss-pill border px-3 py-1 text-xs font-semibold"
          style={
            tab === "all"
              ? {
                  background: "var(--mss-cta)",
                  color: "var(--mss-cta-ink)",
                  borderColor: "var(--mss-cta)",
                }
              : {
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink-muted)",
                }
          }
        >
          All Tags ({inventory.tags.length})
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {tab === "types" && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px]" style={{ color: "var(--mss-ink-muted)" }}>
                Shared across every writer when pushed to GitHub.
              </p>
              <button
                type="button"
                data-testid="mss-tags-new-type-btn"
                onClick={() => {
                  setAddingType((v) => !v);
                  setNewTypeError(null);
                }}
                className="mss-touch-target inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                style={{
                  background: "var(--mss-cta)",
                  color: "var(--mss-cta-ink)",
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New Tag Type
              </button>
            </div>

            {addingType && (
              <div
                className="flex flex-col gap-2 rounded-xl border p-3"
                style={{
                  borderColor: "var(--mss-border)",
                  background: "var(--mss-surface-elevated)",
                }}
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    data-testid="mss-tags-type-key-input"
                    aria-label="Tag type key"
                    placeholder="Prefix key (e.g. camera)"
                    value={newTypeKey}
                    onChange={(e) => {
                      setNewTypeKey(e.target.value);
                      setNewTypeError(null);
                    }}
                    className={`rounded-lg border px-2 font-mono outline-none ${inputClass}`}
                    style={{
                      borderColor: "var(--mss-border)",
                      background: "var(--mss-card-bg)",
                      color: "var(--mss-ink)",
                    }}
                  />
                  <input
                    type="text"
                    data-testid="mss-tags-type-label-input"
                    aria-label="Tag type label"
                    placeholder="Display label (e.g. Camera)"
                    value={newTypeLabel}
                    onChange={(e) => setNewTypeLabel(e.target.value)}
                    className={`rounded-lg border px-2 outline-none ${inputClass}`}
                    style={{
                      borderColor: "var(--mss-border)",
                      background: "var(--mss-card-bg)",
                      color: "var(--mss-ink)",
                    }}
                  />
                </div>
                <input
                  type="text"
                  data-testid="mss-tags-type-desc-input"
                  aria-label="Tag type description"
                  placeholder="Optional description"
                  value={newTypeDesc}
                  onChange={(e) => setNewTypeDesc(e.target.value)}
                  className={`rounded-lg border px-2 outline-none ${inputClass}`}
                  style={{
                    borderColor: "var(--mss-border)",
                    background: "var(--mss-card-bg)",
                    color: "var(--mss-ink)",
                  }}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {TAG_COLOR_SWATCHES.map((sw) => (
                    <button
                      key={sw.id}
                      type="button"
                      aria-label={`Color ${sw.label}`}
                      aria-pressed={newTypeColor === sw.id}
                      onClick={() => setNewTypeColor(sw.id)}
                      className="h-5 w-5 rounded-full border-2"
                      style={{
                        background: sw.hex,
                        borderColor:
                          newTypeColor === sw.id ? "var(--mss-ink)" : "transparent",
                      }}
                    />
                  ))}
                </div>
                {newTypeError && (
                  <p className="text-[11px] font-medium" style={{ color: "var(--mss-danger, #E11D48)" }}>
                    {newTypeError}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAddingType(false)}
                    className="rounded-lg border px-2.5 py-1 text-xs font-medium"
                    style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="mss-tags-type-save-btn"
                    onClick={submitNewType}
                    className="rounded-lg px-3 py-1 text-xs font-semibold"
                    style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
                  >
                    Save type
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2">
              {registeredStats.map((stat) => {
                const type = stat.type!;
                const isEditing = editingTypeId === type.id;
                const keyChanged =
                  normalizeTagTypeKey(editTypeKey) !== null &&
                  normalizeTagTypeKey(editTypeKey) !== type.key;
                return (
                  <div
                    key={type.id}
                    data-testid="mss-tag-type-row"
                    data-type-key={type.key}
                    className="rounded-xl border p-2.5"
                    style={{
                      borderColor: "var(--mss-border)",
                      background: "var(--mss-card-bg)",
                    }}
                  >
                    {!isEditing ? (
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ background: resolveTagAccentHex(type.color) }}
                              aria-hidden="true"
                            />
                            <span className="text-xs font-semibold" style={{ color: "var(--mss-ink)" }}>
                              {type.label}
                            </span>
                            <code
                              className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                              style={tagPrefixBadgeStyle(type)}
                            >
                              {type.key}:
                            </code>
                            <span className="text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
                              {stat.occurrenceCount} use{stat.occurrenceCount === 1 ? "" : "s"}
                              {stat.scriptCount > 0
                                ? ` · ${stat.scriptCount} script${stat.scriptCount === 1 ? "" : "s"}`
                                : ""}
                              {stat.presetCount > 0
                                ? ` · ${stat.presetCount} preset${stat.presetCount === 1 ? "" : "s"}`
                                : ""}
                            </span>
                          </div>
                          {type.description && (
                            <p className="mt-1 text-[11px]" style={{ color: "var(--mss-ink-muted)" }}>
                              {type.description}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Edit tag type ${type.key}`}
                            onClick={() => startEditType(stat)}
                            className="mss-touch-target flex h-8 w-8 items-center justify-center rounded-lg border hover:opacity-80"
                            style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete tag type ${type.key}`}
                            data-testid={`mss-tag-type-delete-${type.key}`}
                            onClick={() => {
                              if (stat.occurrenceCount > 0) {
                                setConfirm({
                                  kind: "delete-type",
                                  type,
                                  occurrenceCount: stat.occurrenceCount,
                                  scriptCount: stat.scriptCount,
                                });
                              } else {
                                onDeleteTagType(type.id, false);
                              }
                            }}
                            className="mss-touch-target flex h-8 w-8 items-center justify-center rounded-lg border hover:opacity-80"
                            style={{
                              borderColor: "var(--mss-border)",
                              color: "var(--mss-danger, #E11D48)",
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            aria-label="Edit tag type key"
                            value={editTypeKey}
                            onChange={(e) => {
                              setEditTypeKey(e.target.value);
                              setEditTypeError(null);
                            }}
                            className={`rounded-lg border px-2 font-mono outline-none ${inputClass}`}
                            style={{
                              borderColor: "var(--mss-border)",
                              background: "var(--mss-surface-elevated)",
                              color: "var(--mss-ink)",
                            }}
                          />
                          <input
                            type="text"
                            aria-label="Edit tag type label"
                            value={editTypeLabel}
                            onChange={(e) => setEditTypeLabel(e.target.value)}
                            className={`rounded-lg border px-2 outline-none ${inputClass}`}
                            style={{
                              borderColor: "var(--mss-border)",
                              background: "var(--mss-surface-elevated)",
                              color: "var(--mss-ink)",
                            }}
                          />
                        </div>
                        <input
                          type="text"
                          aria-label="Edit tag type description"
                          placeholder="Optional description"
                          value={editTypeDesc}
                          onChange={(e) => setEditTypeDesc(e.target.value)}
                          className={`rounded-lg border px-2 outline-none ${inputClass}`}
                          style={{
                            borderColor: "var(--mss-border)",
                            background: "var(--mss-surface-elevated)",
                            color: "var(--mss-ink)",
                          }}
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          {TAG_COLOR_SWATCHES.map((sw) => (
                            <button
                              key={sw.id}
                              type="button"
                              aria-label={`Color ${sw.label}`}
                              aria-pressed={editTypeColor === sw.id}
                              onClick={() => setEditTypeColor(sw.id)}
                              className="h-5 w-5 rounded-full border-2"
                              style={{
                                background: sw.hex,
                                borderColor:
                                  editTypeColor === sw.id ? "var(--mss-ink)" : "transparent",
                              }}
                            />
                          ))}
                        </div>
                        {keyChanged && stat.occurrenceCount > 0 && (
                          <label className="flex items-center gap-2 text-[11px]" style={{ color: "var(--mss-ink)" }}>
                            <input
                              type="checkbox"
                              data-testid="mss-tag-type-cascade-checkbox"
                              checked={editTypeCascade}
                              onChange={(e) => setEditTypeCascade(e.target.checked)}
                            />
                            Also rename {stat.occurrenceCount} existing `[#{type.key}:...]` occurrence
                            {stat.occurrenceCount === 1 ? "" : "s"} in scripts
                          </label>
                        )}
                        {editTypeError && (
                          <p className="text-[11px] font-medium" style={{ color: "var(--mss-danger, #E11D48)" }}>
                            {editTypeError}
                          </p>
                        )}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingTypeId(null)}
                            className="rounded-lg border px-2.5 py-1 text-xs font-medium"
                            style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            data-testid="mss-tags-type-save-btn"
                            onClick={() => submitEditType(type)}
                            className="rounded-lg px-3 py-1 text-xs font-semibold"
                            style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {unregisteredStats.length > 0 && (
              <div
                data-testid="mss-tag-type-unregistered"
                className="mt-2 flex flex-col gap-2 rounded-xl border p-3"
                style={{
                  borderColor: "color-mix(in srgb, #d97706 42%, var(--mss-border))",
                  background: "color-mix(in srgb, #f59e0b 8%, var(--mss-card-bg))",
                }}
              >
                <p className="text-[11px] font-semibold" style={{ color: "color-mix(in srgb, #b45309 90%, var(--mss-ink))" }}>
                  Unregistered prefixes found in scripts
                </p>
                {unregisteredStats.map((stat) => (
                  <div
                    key={stat.key}
                    data-testid="mss-tag-type-row"
                    data-type-key={stat.key}
                    className="flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 text-xs">
                      <code
                        className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                        style={tagPrefixBadgeStyle(null, { unregistered: true })}
                      >
                        {stat.key}:
                      </code>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                        style={tagPrefixBadgeStyle(null, { unregistered: true })}
                      >
                        Unregistered
                      </span>
                      <span className="text-[11px]" style={{ color: "var(--mss-ink-muted)" }}>
                        {stat.occurrenceCount} use{stat.occurrenceCount === 1 ? "" : "s"} · {stat.scriptCount} script{stat.scriptCount === 1 ? "" : "s"}
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="mss-tag-type-register"
                      onClick={() => registerMissingType(stat.key)}
                      className="mss-touch-target rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
                      style={{
                        borderColor: "color-mix(in srgb, #d97706 48%, var(--mss-border))",
                        background: "var(--mss-card-bg)",
                        color: "var(--mss-ink)",
                      }}
                    >
                      Register
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "all" && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-50"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  data-testid="mss-tags-search"
                  aria-label="Search tags"
                  placeholder="Search tags…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className={`w-full rounded-lg border pl-8 pr-2 outline-none ${inputClass}`}
                  style={{
                    borderColor: "var(--mss-border)",
                    background: "var(--mss-card-bg)",
                    color: "var(--mss-ink)",
                  }}
                />
              </div>
              <button
                type="button"
                data-testid="mss-tags-new-preset-btn"
                onClick={() => {
                  setAddingPreset((v) => !v);
                  setNewPresetError(null);
                }}
                className="mss-touch-target inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Tag Preset
              </button>
            </div>

            {/* Filter pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: "__all__", label: "All" },
                { key: PLAIN_OPTION, label: "Plain" },
                ...inventory.types.map((t) => ({ key: t.key, label: `${t.key}:` })),
              ].map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  data-testid="mss-tags-filter-pill"
                  aria-pressed={filterType === pill.key}
                  onClick={() => setFilterType(pill.key)}
                  className="mss-pill border px-2.5 py-0.5 text-[11px] font-medium"
                  style={
                    filterType === pill.key
                      ? {
                          background: "var(--mss-cta)",
                          color: "var(--mss-cta-ink)",
                          borderColor: "var(--mss-cta)",
                        }
                      : {
                          borderColor: "var(--mss-border)",
                          color: "var(--mss-ink-muted)",
                        }
                  }
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {addingPreset && (
              <div
                className="flex flex-col gap-2 rounded-xl border p-3"
                style={{
                  borderColor: "var(--mss-border)",
                  background: "var(--mss-surface-elevated)",
                }}
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    aria-label="Preset tag type"
                    value={newPresetType}
                    onChange={(e) => setNewPresetType(e.target.value)}
                    className={`rounded-lg border px-2 outline-none ${inputClass}`}
                    style={{
                      borderColor: "var(--mss-border)",
                      background: "var(--mss-card-bg)",
                      color: "var(--mss-ink)",
                    }}
                  >
                    {lineTagsDoc.types.map((t) => (
                      <option key={t.id} value={t.key}>
                        {t.label} ({t.key}:)
                      </option>
                    ))}
                    <option value={PLAIN_OPTION}>Plain (no type)</option>
                  </select>
                  <input
                    type="text"
                    aria-label="Preset tag value"
                    placeholder="Value (e.g. door_slam)"
                    value={newPresetValue}
                    onChange={(e) => {
                      setNewPresetValue(e.target.value);
                      setNewPresetError(null);
                    }}
                    className={`rounded-lg border px-2 outline-none ${inputClass}`}
                    style={{
                      borderColor: "var(--mss-border)",
                      background: "var(--mss-card-bg)",
                      color: "var(--mss-ink)",
                    }}
                  />
                </div>
                <input
                  type="text"
                  aria-label="Preset description"
                  placeholder="Optional description"
                  value={newPresetDesc}
                  onChange={(e) => setNewPresetDesc(e.target.value)}
                  className={`rounded-lg border px-2 outline-none ${inputClass}`}
                  style={{
                    borderColor: "var(--mss-border)",
                    background: "var(--mss-card-bg)",
                    color: "var(--mss-ink)",
                  }}
                />
                {newPresetError && (
                  <p className="text-[11px] font-medium" style={{ color: "var(--mss-danger, #E11D48)" }}>
                    {newPresetError}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAddingPreset(false)}
                    className="rounded-lg border px-2.5 py-1 text-xs font-medium"
                    style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={submitNewPreset}
                    className="rounded-lg px-3 py-1 text-xs font-semibold"
                    style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
                  >
                    Save preset
                  </button>
                </div>
              </div>
            )}

            {filteredTags.length === 0 ? (
              <p className="py-6 text-center text-xs" style={{ color: "var(--mss-ink-muted)" }}>
                No matching tags found.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {filteredTags.map((entry) => {
                  const isExpanded = expandedRaw.has(entry.raw);
                  const isEditing = editingTagRaw === entry.raw;
                  const statusLabel =
                    entry.status === "canonical"
                      ? "Canonical"
                      : entry.status === "unregistered_type"
                        ? "Unregistered"
                        : "In scripts only";
                  const editParsed = parseLineTag(
                    formatLineTag(
                      editTagType === PLAIN_OPTION ? null : editTagType,
                      editTagValue
                    ) ?? ""
                  );
                  const editChangesRaw =
                    editParsed.value.length > 0 && editParsed.raw !== entry.raw;

                  return (
                    <div
                      key={entry.raw}
                      data-testid="mss-all-tag-row"
                      data-tag-raw={entry.raw}
                      className="rounded-xl border p-2.5"
                      style={{
                        borderColor: "var(--mss-border)",
                        background: "var(--mss-card-bg)",
                      }}
                    >
                      {!isEditing ? (
                        <>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className="mss-pill inline-flex items-center overflow-hidden border text-[10px] font-medium"
                                  style={tagPillStyle(entry.type, {
                                    unregistered: entry.status === "unregistered_type",
                                    plain: entry.typeKey === null,
                                  })}
                                >
                                  {entry.typeKey !== null && (
                                    <span
                                      className="px-1.5 py-0.5 font-mono font-semibold"
                                      style={tagPrefixBadgeStyle(entry.type, {
                                        unregistered: entry.status === "unregistered_type",
                                      })}
                                    >
                                      {entry.typeKey}:
                                    </span>
                                  )}
                                  <span className="px-1.5 py-0.5">{entry.value}</span>
                                </span>
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                                  style={
                                    entry.status === "unregistered_type"
                                      ? tagPrefixBadgeStyle(null, { unregistered: true })
                                      : {
                                          background: "var(--mss-surface-elevated)",
                                          color: "var(--mss-ink-muted)",
                                        }
                                  }
                                >
                                  {statusLabel}
                                </span>
                                {entry.status === "unregistered_type" && entry.typeKey && (
                                  <button
                                    type="button"
                                    onClick={() => registerMissingType(entry.typeKey!)}
                                    className="text-[10px] font-semibold underline"
                                    style={{ color: "var(--mss-cta)" }}
                                  >
                                    Register type
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={entry.occurrenceCount === 0}
                                  onClick={() => toggleExpand(entry.raw)}
                                  className="inline-flex items-center gap-0.5 text-[10px] disabled:opacity-60"
                                  style={{ color: "var(--mss-ink-muted)" }}
                                >
                                  {entry.occurrenceCount > 0 &&
                                    (isExpanded ? (
                                      <ChevronDown className="h-3 w-3" aria-hidden="true" />
                                    ) : (
                                      <ChevronRight className="h-3 w-3" aria-hidden="true" />
                                    ))}
                                  {entry.occurrenceCount} use{entry.occurrenceCount === 1 ? "" : "s"}
                                  {entry.scriptCount > 0
                                    ? ` · ${entry.scriptCount} script${entry.scriptCount === 1 ? "" : "s"}`
                                    : ""}
                                </button>
                              </div>
                              {entry.preset?.description && (
                                <p className="mt-1 text-[11px]" style={{ color: "var(--mss-ink-muted)" }}>
                                  {entry.preset.description}
                                </p>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                data-testid="mss-all-tag-edit"
                                aria-label={`Edit tag ${entry.raw}`}
                                onClick={() => startEditTag(entry)}
                                className="mss-touch-target flex h-8 w-8 items-center justify-center rounded-lg border hover:opacity-80"
                                style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                data-testid="mss-all-tag-delete"
                                aria-label={`Delete tag ${entry.raw}`}
                                onClick={() => {
                                  if (entry.occurrenceCount > 0) {
                                    setConfirm({ kind: "delete-tag", entry });
                                  } else if (entry.preset) {
                                    onDeleteTagPreset(entry.preset.id, null, false);
                                  }
                                }}
                                className="mss-touch-target flex h-8 w-8 items-center justify-center rounded-lg border hover:opacity-80"
                                style={{
                                  borderColor: "var(--mss-border)",
                                  color: "var(--mss-danger, #E11D48)",
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          {isExpanded && entry.occurrences.length > 0 && (
                            <div
                              className="mt-2 flex flex-col gap-1 border-t pt-2"
                              style={{ borderColor: "var(--mss-border)" }}
                            >
                              {entry.occurrences.map((occ, idx) => (
                                <button
                                  key={`${occ.filePath}:${occ.beatUid}:${idx}`}
                                  type="button"
                                  onClick={() => onJumpToOccurrence(occ)}
                                  className="flex flex-col items-start rounded-lg px-2 py-1 text-left text-[11px] hover:bg-[color-mix(in_srgb,var(--mss-cta)_8%,transparent)]"
                                >
                                  <span className="font-semibold" style={{ color: "var(--mss-ink)" }}>
                                    {occ.fileName}
                                    <span className="ml-1 font-normal" style={{ color: "var(--mss-ink-muted)" }}>
                                      L{occ.lineNumber}
                                      {occ.sectionTitle ? ` · ${occ.sectionTitle}` : ""}
                                    </span>
                                  </span>
                                  <span className="truncate opacity-75" style={{ color: "var(--mss-ink-muted)" }}>
                                    {occ.preview}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="flex flex-col gap-2">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <select
                              data-testid="mss-all-tag-edit-type"
                              aria-label="Edit tag type"
                              value={editTagType}
                              onChange={(e) => setEditTagType(e.target.value)}
                              className={`rounded-lg border px-2 outline-none ${inputClass}`}
                              style={{
                                borderColor: "var(--mss-border)",
                                background: "var(--mss-surface-elevated)",
                                color: "var(--mss-ink)",
                              }}
                            >
                              {lineTagsDoc.types.map((t) => (
                                <option key={t.id} value={t.key}>
                                  {t.label} ({t.key}:)
                                </option>
                              ))}
                              <option value={PLAIN_OPTION}>Plain (no type)</option>
                            </select>
                            <input
                              type="text"
                              data-testid="mss-all-tag-edit-value"
                              aria-label="Edit tag value"
                              value={editTagValue}
                              onChange={(e) => {
                                setEditTagValue(e.target.value);
                                setEditTagError(null);
                              }}
                              className={`rounded-lg border px-2 outline-none ${inputClass}`}
                              style={{
                                borderColor: "var(--mss-border)",
                                background: "var(--mss-surface-elevated)",
                                color: "var(--mss-ink)",
                              }}
                            />
                          </div>
                          {entry.preset && (
                            <input
                              type="text"
                              aria-label="Edit preset description"
                              placeholder="Optional description"
                              value={editTagDesc}
                              onChange={(e) => setEditTagDesc(e.target.value)}
                              className={`rounded-lg border px-2 outline-none ${inputClass}`}
                              style={{
                                borderColor: "var(--mss-border)",
                                background: "var(--mss-surface-elevated)",
                                color: "var(--mss-ink)",
                              }}
                            />
                          )}
                          {entry.preset && editChangesRaw && entry.occurrenceCount > 0 && (
                            <label className="flex items-center gap-2 text-[11px]" style={{ color: "var(--mss-ink)" }}>
                              <input
                                type="checkbox"
                                checked={editTagCascade}
                                onChange={(e) => setEditTagCascade(e.target.checked)}
                              />
                              Rewrite {entry.occurrenceCount} occurrence{entry.occurrenceCount === 1 ? "" : "s"} in scripts to `[#{editParsed.raw}]`
                            </label>
                          )}
                          {editTagError && (
                            <p className="text-[11px] font-medium" style={{ color: "var(--mss-danger, #E11D48)" }}>
                              {editTagError}
                            </p>
                          )}
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingTagRaw(null)}
                              className="rounded-lg border px-2.5 py-1 text-xs font-medium"
                              style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              data-testid="mss-all-tag-save"
                              onClick={() => submitEditTag(entry)}
                              className="rounded-lg px-3 py-1 text-xs font-semibold"
                              style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {isMobile ? (
        <BottomSheet
          ariaLabel="Workspace Tags"
          testId="mss-tags-modal"
          onClose={onClose}
          maxHeightClass="max-h-[86dvh]"
        >
          {body}
        </BottomSheet>
      ) : (
        <div
          data-testid="mss-tags-modal-backdrop"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ background: "rgba(15, 23, 42, 0.5)" }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mss-tags-modal-title"
            data-testid="mss-tags-modal"
            className="flex max-h-[84dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border shadow-xl"
            style={{
              background: "var(--mss-card-bg)",
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink)",
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {body}
          </div>
        </div>
      )}

      {confirm?.kind === "delete-type" && (
        <SidebarConfirmDialog
          title={`Delete tag type "${confirm.type.key}:"?`}
          body={
            <>
              <p>
                Used on <strong>{confirm.occurrenceCount}</strong> line
                {confirm.occurrenceCount === 1 ? "" : "s"} across{" "}
                <strong>{confirm.scriptCount}</strong> script
                {confirm.scriptCount === 1 ? "" : "s"}.
              </p>
              <p style={{ color: "var(--mss-ink-muted)" }}>
                Removing from the dropdown only keeps existing `[#{confirm.type.key}:...]`
                tags intact in your scripts as Unregistered. Stripping rewrites matching
                lines via the CST pipeline (Ctrl+Z undoes each affected script).
              </p>
            </>
          }
          secondaryLabel="Remove from dropdown only"
          onSecondary={() => {
            onDeleteTagType(confirm.type.id, false);
            setConfirm(null);
          }}
          confirmLabel="Delete type & strip from scripts"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            onDeleteTagType(confirm.type.id, true);
            setConfirm(null);
          }}
        />
      )}

      {confirm?.kind === "delete-tag" && (
        <SidebarConfirmDialog
          title={`Delete tag "[#${confirm.entry.raw}]"?`}
          body={
            <>
              <p>
                Used on <strong>{confirm.entry.occurrenceCount}</strong> line
                {confirm.entry.occurrenceCount === 1 ? "" : "s"} across{" "}
                <strong>{confirm.entry.scriptCount}</strong> script
                {confirm.entry.scriptCount === 1 ? "" : "s"}.
              </p>
              <p style={{ color: "var(--mss-ink-muted)" }}>
                {confirm.entry.preset
                  ? "Choose whether to remove only the shared preset or also strip it from all dialogue lines."
                  : "This tag appears in scripts only. Stripping removes it cleanly via the CST pipeline."}
              </p>
            </>
          }
          {...(confirm.entry.preset
            ? {
                secondaryLabel: "Remove preset only",
                onSecondary: () => {
                  onDeleteTagPreset(confirm.entry.preset!.id, null, false);
                  setConfirm(null);
                },
                confirmLabel: "Delete & remove from scripts",
                onConfirm: () => {
                  onDeleteTagPreset(confirm.entry.preset!.id, confirm.entry.raw, true);
                  setConfirm(null);
                },
              }
            : {
                confirmLabel: "Remove from scripts",
                onConfirm: () => {
                  onRemoveScriptTag(confirm.entry.raw);
                  setConfirm(null);
                },
              })}
          onCancel={() => setConfirm(null)}
        />
      )}
    </>
  );
}
