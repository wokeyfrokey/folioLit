/**
 * Structured `+ Tag` / Edit Tag popover for `DialogueLineNode`.
 *
 * Desktop/tablet: viewport-clamped `position: fixed` popover rendered in a
 * portal so React Flow transforms and overflow clipping never hide it.
 * Mobile (`< 768px`): `BottomSheet` with `16px` inputs and `>= 44px` tap targets.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Settings2, Tag, X } from "lucide-react";
import {
  formatLineTag,
  normalizeTagTypeKey,
  parseLineTag,
  sanitizeTagValue,
  validateTagTypeKey,
  type LineTagType,
  type LineTagsDocument,
  type WorkspaceTagInventory,
} from "@core/line-tags";
import { BottomSheet } from "../ui/BottomSheet";
import { useViewportMode } from "../hooks/useViewportMode";
import { TAG_COLOR_SWATCHES, tagPillStyle } from "./tag-colors";

const PLAIN_OPTION = "__plain__";
const NEW_TYPE_OPTION = "__new__";

/** Remembers the last chosen tag type across `+ Tag` opens in the session. */
let lastUsedTagTypeKey: string | null = null;

export interface LineTagPopoverProps {
  mode: "add" | "edit";
  anchorRect: DOMRect | null;
  initialRaw?: string;
  existingTags: readonly string[];
  lineTagsDoc: LineTagsDocument;
  inventory: WorkspaceTagInventory;
  onRegisterType: (input: {
    key: string;
    label: string;
    color?: string;
    description?: string;
  }) => LineTagType | null;
  onSubmit: (next: { key: string; value: string; raw: string }) => void;
  onOpenManager: () => void;
  onClose: () => void;
}

const POPOVER_WIDTH = 280;
const VIEWPORT_PAD = 12;

export function LineTagPopover({
  mode,
  anchorRect,
  initialRaw,
  existingTags,
  lineTagsDoc,
  inventory,
  onRegisterType,
  onSubmit,
  onOpenManager,
  onClose,
}: LineTagPopoverProps) {
  const { isMobile } = useViewportMode();
  const parsedInitial = useMemo(
    () => (initialRaw ? parseLineTag(initialRaw) : null),
    [initialRaw]
  );

  const initialSelect = useMemo(() => {
    if (mode === "edit" && parsedInitial) {
      return parsedInitial.typeKey ?? PLAIN_OPTION;
    }
    if (lastUsedTagTypeKey === PLAIN_OPTION) return PLAIN_OPTION;
    if (
      lastUsedTagTypeKey &&
      lineTagsDoc.types.some((t) => t.key === lastUsedTagTypeKey)
    ) {
      return lastUsedTagTypeKey;
    }
    return lineTagsDoc.types[0]?.key ?? PLAIN_OPTION;
  }, [mode, parsedInitial, lineTagsDoc.types]);

  const [selectedType, setSelectedType] = useState<string>(initialSelect);
  const [previousType, setPreviousType] = useState<string>(
    initialSelect === NEW_TYPE_OPTION ? PLAIN_OPTION : initialSelect
  );
  const [valueDraft, setValueDraft] = useState<string>(
    mode === "edit" && parsedInitial ? parsedInitial.value : ""
  );
  const [creatingType, setCreatingType] = useState(false);
  const [newTypeKey, setNewTypeKey] = useState("");
  const [newTypeLabel, setNewTypeLabel] = useState("");
  const [newTypeColor, setNewTypeColor] = useState<string>(
    TAG_COLOR_SWATCHES[0]?.id ?? "violet"
  );
  const [newTypeError, setNewTypeError] = useState<string | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: VIEWPORT_PAD,
    top: VIEWPORT_PAD,
  });

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const valueInputRef = useRef<HTMLInputElement | null>(null);
  const newKeyInputRef = useRef<HTMLInputElement | null>(null);

  const activeTypeKey =
    selectedType === PLAIN_OPTION || selectedType === NEW_TYPE_OPTION
      ? null
      : selectedType;

  const activeTypeEntry = useMemo(
    () =>
      activeTypeKey
        ? lineTagsDoc.types.find((t) => t.key === activeTypeKey) ?? null
        : null,
    [activeTypeKey, lineTagsDoc.types]
  );

  // Include unregistered prefix when editing an existing unregistered tag.
  const hasMissingInitialType =
    mode === "edit" &&
    parsedInitial?.typeKey !== null &&
    parsedInitial?.typeKey !== undefined &&
    !lineTagsDoc.types.some((t) => t.key === parsedInitial.typeKey);

  const suggestions = useMemo(() => {
    const base =
      activeTypeKey === null
        ? inventory.plainSuggestions
        : inventory.suggestionsByType[activeTypeKey] ?? [];
    const needle = valueDraft.trim().toLowerCase();
    const filtered = needle
      ? base.filter((item) => item.toLowerCase().includes(needle))
      : base;
    return filtered.slice(0, 12);
  }, [activeTypeKey, inventory, valueDraft]);

  const sanitizedValue = sanitizeTagValue(valueDraft);
  const previewRaw = sanitizedValue
    ? formatLineTag(activeTypeKey, sanitizedValue)
    : null;

  const duplicateOnLine = useMemo(() => {
    if (!previewRaw) return false;
    const candidate = previewRaw.toLowerCase();
    const initialNorm = initialRaw ? parseLineTag(initialRaw).raw.toLowerCase() : null;
    return existingTags.some((raw) => {
      const norm = parseLineTag(raw).raw.toLowerCase();
      if (mode === "edit" && initialNorm && norm === initialNorm) return false;
      return norm === candidate;
    });
  }, [previewRaw, existingTags, initialRaw, mode]);

  const valueInvalid =
    valueDraft.trim().length > 0 && sanitizedValue === null;

  // Focus value input (or inline type key input) on open.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (creatingType) newKeyInputRef.current?.focus();
      else valueInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [creatingType]);

  // Desktop viewport-edge clamping & flip above anchor when near bottom.
  useLayoutEffect(() => {
    if (isMobile) return;
    const el = popoverRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popH = el?.offsetHeight || 260;
    const popW = el?.offsetWidth || POPOVER_WIDTH;
    if (!anchorRect) {
      setPosition({
        left: Math.max(VIEWPORT_PAD, (vw - popW) / 2),
        top: Math.max(VIEWPORT_PAD, (vh - popH) / 2),
      });
      return;
    }
    const left = Math.max(
      VIEWPORT_PAD,
      Math.min(anchorRect.left, vw - popW - VIEWPORT_PAD)
    );
    const fitsBelow = anchorRect.bottom + 6 + popH <= vh - VIEWPORT_PAD;
    const top = fitsBelow
      ? anchorRect.bottom + 6
      : Math.max(VIEWPORT_PAD, anchorRect.top - popH - 6);
    setPosition({ left, top });
  }, [isMobile, anchorRect, creatingType, suggestions.length]);

  // Outside click + Escape close for desktop popover.
  useEffect(() => {
    if (isMobile) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!popoverRef.current) return;
      if (!popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isMobile, onClose]);

  const handleSaveNewType = () => {
    const err = validateTagTypeKey(
      newTypeKey,
      lineTagsDoc.types.map((t) => t.key)
    );
    if (err) {
      setNewTypeError(err);
      return;
    }
    const key = normalizeTagTypeKey(newTypeKey)!;
    const created = onRegisterType({
      key,
      label: newTypeLabel.trim() || key.charAt(0).toUpperCase() + key.slice(1),
      color: newTypeColor,
    });
    if (!created) {
      setNewTypeError(`Could not create "${key}".`);
      return;
    }
    lastUsedTagTypeKey = created.key;
    setSelectedType(created.key);
    setPreviousType(created.key);
    setCreatingType(false);
    setNewTypeKey("");
    setNewTypeLabel("");
    setNewTypeError(null);
  };

  const handleCommit = (overrideValue?: string) => {
    const val = sanitizeTagValue(overrideValue ?? valueDraft);
    if (!val) return;
    const raw = formatLineTag(activeTypeKey, val);
    if (!raw) return;
    const candidate = raw.toLowerCase();
    const initialNorm = initialRaw ? parseLineTag(initialRaw).raw.toLowerCase() : null;
    const isDup = existingTags.some((existing) => {
      const norm = parseLineTag(existing).raw.toLowerCase();
      if (mode === "edit" && initialNorm && norm === initialNorm) return false;
      return norm === candidate;
    });
    if (isDup) return;
    lastUsedTagTypeKey = activeTypeKey ?? PLAIN_OPTION;
    if (activeTypeKey === null) {
      onSubmit({ key: val, value: "", raw });
    } else {
      onSubmit({ key: activeTypeKey, value: val, raw });
    }
  };

  const inputSizeClass = isMobile ? "min-h-[44px] text-[16px]" : "h-8 text-xs";

  const content = (
    <div
      className="nodrag nowheel flex flex-col gap-2.5 p-3"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== "Escape") e.stopPropagation();
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: "var(--mss-ink)" }}>
          <Tag className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{mode === "edit" ? "Edit tag" : "Add tag"}</span>
        </div>
        {!isMobile && (
          <button
            type="button"
            aria-label="Close tag popover"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded hover:opacity-75"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Type selector */}
      <label className="flex flex-col gap-1">
        <span className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--mss-ink-muted)" }}>
          Type
        </span>
        <select
          data-testid="mss-tag-type-select"
          aria-label="Tag type"
          value={creatingType ? NEW_TYPE_OPTION : selectedType}
          onChange={(e) => {
            const next = e.target.value;
            if (next === NEW_TYPE_OPTION) {
              setPreviousType(selectedType);
              setCreatingType(true);
              setNewTypeError(null);
              return;
            }
            setCreatingType(false);
            setSelectedType(next);
            setPreviousType(next);
          }}
          className={`w-full rounded-lg border px-2 font-medium outline-none ${inputSizeClass}`}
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
          {hasMissingInitialType && parsedInitial?.typeKey && (
            <option value={parsedInitial.typeKey}>
              {parsedInitial.typeKey}: (unregistered)
            </option>
          )}
          <option value={PLAIN_OPTION}>Plain (no type)</option>
          <option value={NEW_TYPE_OPTION}>+ New custom type…</option>
        </select>
      </label>

      {/* Inline custom type creator */}
      {creatingType && (
        <div
          className="flex flex-col gap-2 rounded-lg border p-2.5"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-surface-elevated)",
          }}
        >
          <input
            ref={newKeyInputRef}
            type="text"
            data-testid="mss-inline-new-type-key"
            aria-label="New tag type key"
            placeholder="key (e.g. camera)"
            value={newTypeKey}
            onChange={(e) => {
              setNewTypeKey(e.target.value);
              setNewTypeError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleSaveNewType();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setCreatingType(false);
                setSelectedType(previousType);
              }
            }}
            className={`w-full rounded border px-2 font-mono outline-none ${inputSizeClass}`}
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
              color: "var(--mss-ink)",
            }}
          />
          <input
            type="text"
            data-testid="mss-inline-new-type-label"
            aria-label="New tag type label"
            placeholder="Label (e.g. Camera)"
            value={newTypeLabel}
            onChange={(e) => setNewTypeLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleSaveNewType();
              }
            }}
            className={`w-full rounded border px-2 outline-none ${inputSizeClass}`}
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
              color: "var(--mss-ink)",
            }}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {TAG_COLOR_SWATCHES.map((swatch) => (
              <button
                key={swatch.id}
                type="button"
                aria-label={`Color ${swatch.label}`}
                aria-pressed={newTypeColor === swatch.id}
                onClick={() => setNewTypeColor(swatch.id)}
                className="h-5 w-5 rounded-full border-2 transition-transform"
                style={{
                  background: swatch.hex,
                  borderColor:
                    newTypeColor === swatch.id ? "var(--mss-ink)" : "transparent",
                  transform: newTypeColor === swatch.id ? "scale(1.12)" : undefined,
                }}
              />
            ))}
          </div>
          {newTypeError && (
            <p className="text-[11px] font-medium" style={{ color: "var(--mss-danger, #E11D48)" }}>
              {newTypeError}
            </p>
          )}
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setCreatingType(false);
                setSelectedType(previousType);
                setNewTypeError(null);
              }}
              className="mss-touch-target rounded-md border px-2.5 py-1 text-[11px] font-medium"
              style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="mss-inline-new-type-save"
              onClick={handleSaveNewType}
              className="mss-touch-target rounded-md px-2.5 py-1 text-[11px] font-semibold"
              style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
            >
              Save type
            </button>
          </div>
        </div>
      )}

      {/* Value input + autocomplete suggestions */}
      {!creatingType && (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--mss-ink-muted)" }}>
              Value
            </span>
            <input
              ref={valueInputRef}
              type="text"
              data-testid="mss-tag-value-input"
              aria-label="Tag value"
              placeholder={
                activeTypeKey === "keyword"
                  ? "advise"
                  : activeTypeKey === "expression"
                    ? "Smirk"
                    : activeTypeKey
                      ? "value"
                      : "Smirk"
              }
              value={valueDraft}
              onChange={(e) => setValueDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleCommit();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  onClose();
                }
              }}
              className={`w-full rounded-lg border px-2 outline-none ${inputSizeClass}`}
              style={{
                borderColor: duplicateOnLine || valueInvalid
                  ? "var(--mss-danger, #E11D48)"
                  : "var(--mss-border)",
                background: "var(--mss-card-bg)",
                color: "var(--mss-ink)",
              }}
            />
          </label>

          {suggestions.length > 0 && (
            <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
              {suggestions.map((item) => (
                <button
                  key={item}
                  type="button"
                  data-testid="mss-tag-suggestion"
                  onClick={() => {
                    setValueDraft(item);
                    handleCommit(item);
                  }}
                  className="mss-pill border px-2 py-0.5 text-[10px] font-medium hover:opacity-85"
                  style={tagPillStyle(activeTypeEntry, {
                    plain: activeTypeKey === null,
                  })}
                >
                  {item}
                </button>
              ))}
            </div>
          )}

          {/* Live preview & validation */}
          <div className="flex min-h-[22px] items-center justify-between gap-2 text-[11px]">
            {previewRaw ? (
              <code
                data-testid="mss-tag-preview"
                className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                style={{
                  background: "var(--mss-surface-elevated)",
                  color: "var(--mss-ink)",
                }}
              >
                [#{previewRaw}]
              </code>
            ) : (
              <span style={{ color: "var(--mss-ink-muted)" }}>
                Preview appears as you type
              </span>
            )}
          </div>

          {valueInvalid && (
            <p className="text-[11px] font-medium" style={{ color: "var(--mss-danger, #E11D48)" }}>
              Value can&apos;t contain [, ], #, or :.
            </p>
          )}
          {duplicateOnLine && (
            <p
              data-testid="mss-tag-duplicate-warning"
              className="text-[11px] font-medium"
              style={{ color: "var(--mss-danger, #E11D48)" }}
            >
              This tag is already on this line.
            </p>
          )}

          <div className="flex items-center justify-between gap-2 border-t pt-2" style={{ borderColor: "var(--mss-border)" }}>
            <button
              type="button"
              data-testid="mss-tag-manage-link"
              onClick={() => {
                onClose();
                onOpenManager();
              }}
              className="inline-flex min-h-[32px] items-center gap-1 text-[11px] font-medium underline-offset-2 hover:underline"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <Settings2 className="h-3 w-3" aria-hidden="true" />
              Manage tags…
            </button>
            <button
              type="button"
              data-testid="mss-tag-submit"
              disabled={!previewRaw || duplicateOnLine || valueInvalid}
              onClick={() => handleCommit()}
              className="mss-touch-target rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                background: "var(--mss-cta)",
                color: "var(--mss-cta-ink)",
              }}
            >
              {mode === "edit" ? "Save" : "Add"}
            </button>
          </div>
        </>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <BottomSheet
        ariaLabel={mode === "edit" ? "Edit tag" : "Add tag"}
        testId="mss-tag-popover"
        onClose={onClose}
      >
        {content}
      </BottomSheet>
    );
  }

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={mode === "edit" ? "Edit tag" : "Add tag"}
      data-testid="mss-tag-popover"
      className="nodrag nowheel fixed z-[80] rounded-xl border shadow-xl"
      style={{
        left: position.left,
        top: position.top,
        width: POPOVER_WIDTH,
        background: "var(--mss-card-bg)",
        borderColor: "var(--mss-border)",
      }}
    >
      {content}
    </div>,
    document.body
  );
}
