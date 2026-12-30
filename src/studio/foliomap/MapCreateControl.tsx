/**
 * Inline Story Map creation bar with an explicit confirm-dropdown.
 *
 * Writers type a name, then the `Create ▾` confirm button (or Enter inside
 * the name input) opens the two-option template picker. Selecting either
 * option immediately creates the `.foliomap` with that exact mode — no silent
 * Week Flow default, and no post-creation mode flip required.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { FolioMapMode } from "@core/foliomap";

export interface MapCreateControlTestIds {
  input?: string;
  confirm?: string;
  menu?: string;
  error?: string;
  optionAgnostic?: string;
  optionWeekFlow?: string;
}

export interface MapCreateControlProps {
  /** Existing titles/file names/slugs used for duplicate-name guarding. */
  existingNames: readonly string[];
  onCreate: (name: string, mode: FolioMapMode) => void;
  /** Closes the inline bar cleanly (Escape / outside click / cancel). */
  onCancel: () => void;
  testIds?: MapCreateControlTestIds;
}

const MENU_OPTIONS: ReadonlyArray<{
  mode: FolioMapMode;
  title: string;
  subtitle: string;
}> = [
  {
    mode: "agnostic",
    title: "Normal Story Map",
    subtitle: "Pure planning notes & dialogue portals",
  },
  {
    mode: "week_flow",
    title: "Week Template",
    subtitle: "Pre-seeded Week architecture (planning only)",
  },
];

function normalizeSlug(value: string): string {
  return value
    .trim()
    .replace(/\.foliomap$/i, "")
    .toLowerCase()
    .replace(/\s+/g, "-");
}

export function MapCreateControl({
  existingNames,
  onCreate,
  onCancel,
  testIds,
}: MapCreateControlProps) {
  const [name, setName] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuPosition, setMenuPosition] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([null, null]);

  const clean = name.trim();
  const hasInvalidChars = clean !== "" && /[\\/:*?"<>|.]/.test(clean);
  const duplicate = useMemo(() => {
    if (clean === "" || hasInvalidChars) return false;
    const slug = normalizeSlug(clean);
    return existingNames.some(
      (existing) => normalizeSlug(existing) === slug
    );
  }, [clean, existingNames, hasInvalidChars]);
  const error =
    clean === ""
      ? null
      : hasInvalidChars
        ? "Use letters, numbers, spaces or - only."
        : duplicate
          ? `A map named "${clean}" already exists.`
          : null;
  const canCreate = clean !== "" && error === null;

  // Focus the name field when the inline bar mounts.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  // Keep the fixed dropdown viewport-clamped if the window resizes.
  useEffect(() => {
    if (!menuOpen) return;
    const reposition = () => {
      const rect = confirmRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(Math.max(rect.width, 248), window.innerWidth - 16);
      const left = Math.max(
        8,
        Math.min(rect.left, window.innerWidth - width - 8)
      );
      const estimatedHeight = MENU_OPTIONS.length * 56 + 12;
      const top = Math.max(
        8,
        Math.min(rect.bottom + 6, window.innerHeight - estimatedHeight - 8)
      );
      setMenuPosition({ left, top, width });
    };
    window.addEventListener("resize", reposition);
    return () => window.removeEventListener("resize", reposition);
  }, [menuOpen]);

  // Escape cancels the inline bar; outside click closes it with no side effects.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      onCancel();
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("mousedown", onMouseDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("mousedown", onMouseDown, true);
    };
  }, [onCancel]);

  // Focus the highlighted menu option whenever the dropdown opens / moves.
  useEffect(() => {
    if (!menuOpen) return;
    optionRefs.current[activeIndex]?.focus();
  }, [menuOpen, activeIndex]);

  const openMenu = (preferredIndex = 0) => {
    if (!canCreate) return;
    const rect = confirmRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(Math.max(rect.width, 248), window.innerWidth - 16);
    const left = Math.max(
      8,
      Math.min(rect.left, window.innerWidth - width - 8)
    );
    const estimatedHeight = MENU_OPTIONS.length * 56 + 12;
    const top = Math.max(
      8,
      Math.min(rect.bottom + 6, window.innerHeight - estimatedHeight - 8)
    );
    setMenuPosition({ left, top, width });
    setActiveIndex(preferredIndex);
    setMenuOpen(true);
  };

  const choose = (mode: FolioMapMode) => {
    if (!canCreate) return;
    setMenuOpen(false);
    onCreate(clean, mode);
    onCancel();
  };

  const moveFocus = (delta: number) => {
    const count = MENU_OPTIONS.length;
    const next = (activeIndex + delta + count) % count;
    setActiveIndex(next);
    optionRefs.current[next]?.focus();
  };

  return (
    <div ref={rootRef} className="relative min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        <input
          ref={inputRef}
          type="text"
          data-testid={testIds?.input ?? "mss-map-name-input"}
          aria-label="New story map name"
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="act-2 (no extension)"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setMenuOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              openMenu(0);
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              openMenu(0);
            }
          }}
          className="min-h-[36px] min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-[16px] outline-none sm:text-xs"
          style={{
            background: "var(--mss-canvas-bg)",
            borderColor: error ? "#E11D48" : "var(--mss-border)",
            color: "var(--mss-ink)",
          }}
        />
        <button
          ref={confirmRef}
          type="button"
          data-testid={testIds?.confirm ?? "mss-map-create-confirm"}
          disabled={!canCreate}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={
            !clean
              ? "Enter a map name first"
              : error
                ? error
                : "Choose a map type to create"
          }
          onClick={() => {
            if (menuOpen) setMenuOpen(false);
            else openMenu(0);
          }}
          className="mss-touch-target inline-flex min-h-[36px] shrink-0 items-center gap-0.5 rounded-lg px-2 text-[11px] font-semibold transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
          style={{
            background: canCreate ? "var(--mss-cta)" : "var(--mss-border)",
            color: canCreate ? "var(--mss-cta-ink)" : "var(--mss-ink-muted)",
          }}
        >
          Create
          <ChevronDown
            className={`h-3 w-3 transition-transform ${
              menuOpen ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        </button>
      </div>

      {error && (
        <p
          data-testid={testIds?.error ?? "mss-map-create-error"}
          className="mt-0.5 px-0.5 text-[10px] leading-snug"
          style={{ color: "#E11D48" }}
        >
          {error}
        </p>
      )}

      {menuOpen && menuPosition && (
        <div
          role="menu"
          aria-label="Choose map template"
          data-testid={testIds?.menu ?? "mss-map-create-menu"}
          className="fixed z-[75] flex flex-col gap-0.5 rounded-xl border p-1 shadow-xl"
          style={{
            left: menuPosition.left,
            top: menuPosition.top,
            width: menuPosition.width,
            borderColor: "var(--mss-border)",
            background: "var(--mss-card-bg)",
            color: "var(--mss-ink)",
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              moveFocus(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              moveFocus(-1);
            } else if (e.key === "Home") {
              e.preventDefault();
              setActiveIndex(0);
            } else if (e.key === "End") {
              e.preventDefault();
              setActiveIndex(MENU_OPTIONS.length - 1);
            } else if (e.key === "Tab") {
              setMenuOpen(false);
            }
          }}
        >
          {MENU_OPTIONS.map((option, index) => (
            <button
              key={option.mode}
              ref={(el) => {
                optionRefs.current[index] = el;
              }}
              type="button"
              role="menuitem"
              data-testid={
                option.mode === "agnostic"
                  ? (testIds?.optionAgnostic ?? "mss-map-create-normal")
                  : (testIds?.optionWeekFlow ?? "mss-map-create-week")
              }
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(option.mode)}
              className="flex min-h-[52px] w-full flex-col items-start justify-center rounded-lg px-2.5 py-1.5 text-left transition-colors hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
              style={{
                background:
                  activeIndex === index
                    ? "var(--mss-surface-elevated)"
                    : "transparent",
                outlineColor: "var(--mss-cta)",
              }}
            >
              <span className="text-xs font-semibold">{option.title}</span>
              <span
                className="text-[10px] leading-snug"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                {option.subtitle}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
