import { useMemo, useState } from "react";
import { m } from "motion/react";
import type { ReflectedFunction } from "@core/ast/schema-contract";
import {
  POPOVER_TRANSITION,
  POPOVER_VARIANTS,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../../ui/motion-tokens";
import { BottomSheet } from "../../ui/BottomSheet";
import { useViewportMode } from "../../hooks/useViewportMode";
import {
  buildCallExpression,
  buildParamEditor,
  deserializeParamValue,
  serializeParamValue,
  PARAM_TYPE_CHOICES,
  PARAM_TYPE_LABELS,
  type ParamEditorDescriptor,
  type ParamTypeKind,
} from "@core/reflection/typed-params";

export interface FunctionParamConfiguratorProps {
  fn: ReflectedFunction;
  /** Existing argument literals when editing a `do` line (empty for a drop). */
  initialArgs?: readonly string[];
  /** Where the pill was dropped, so the popover appears at the insertion point. */
  position?: { left: number; top: number };
  onConfirm: (callExpression: string) => void;
  onCancel: () => void;
}

interface DraftParam {
  editor: ParamEditorDescriptor;
  type: ParamTypeKind;
  value: string;
}

/**
 * Inline typed parameter editor for a reflected game function.
 *
 * Renders a control that matches each GDScript annotation — a toggle for `bool`,
 * steppers for `int` / `float`, a quoted text field (with reflected suggestions)
 * for `String`, a raw-expression field for `Variant` — plus a per-parameter type
 * override so the writer can force `Raw Expression` for anything the reflection
 * guessed at. The footer always shows the exact `do` line that will be emitted,
 * so invalid syntax is visible before it reaches the file.
 */
export function FunctionParamConfigurator({
  fn,
  initialArgs = [],
  position,
  onConfirm,
  onCancel,
}: FunctionParamConfiguratorProps) {
  const { isMobile } = useViewportMode();
  const drafts = useMemo<DraftParam[]>(
    () =>
      fn.params.map((param, index) => {
        const editor = buildParamEditor({
          name: param.name,
          declaredType: param.type,
          defaultValue: param.defaultValue,
          knownKeys: param.knownKeys,
        });
        const literal = initialArgs[index];
        return {
          editor,
          type: editor.type,
          value:
            literal !== undefined && literal !== ""
              ? deserializeParamValue(editor.type, literal)
              : editor.value,
        };
      }),
    [fn, initialArgs]
  );

  const [params, setParams] = useState<DraftParam[]>(drafts);

  const patch = (index: number, next: Partial<DraftParam>) =>
    setParams((prev) =>
      prev.map((p, i) => (i === index ? { ...p, ...next } : p))
    );

  const callExpression = buildCallExpression(
    fn.singleton,
    fn.name,
    params.map((p) => serializeParamValue(p.type, p.value))
  );

  const body = (
    <>
      {!isMobile && (
        <div className="mb-2 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate font-mono text-[11px] font-semibold">
              {fn.singleton}.{fn.name}()
            </div>
            {fn.docComment && (
              <div className="truncate opacity-60" title={fn.docComment}>
                {fn.docComment}
              </div>
            )}
          </div>
          <m.button
            type="button"
            aria-label="Cancel function parameters"
            onClick={onCancel}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="shrink-0 rounded px-1 font-bold opacity-60 hover:opacity-100"
          >
            ×
          </m.button>
        </div>
      )}

      {params.length === 0 && (
        <p className="opacity-60">Takes no arguments.</p>
      )}

      <div className="space-y-2.5">
        {params.map((p, index) => (
          <div key={`${p.editor.name}-${index}`} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`mss-param-${index}`}
                className="truncate font-mono text-[11px]"
              >
                {p.editor.name}
                <span className="opacity-50">: {p.editor.declaredType}</span>
              </label>
              <select
                value={p.type}
                onChange={(e) => {
                  const type = e.target.value as ParamTypeKind;
                  patch(index, {
                    type,
                    value: deserializeParamValue(type, serializeParamValue(p.type, p.value)),
                  });
                }}
                aria-label={`Override type for ${p.editor.name}`}
                className="shrink-0 rounded border px-1 py-0.5 text-[10px]"
                style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
              >
                {PARAM_TYPE_CHOICES.map((t) => (
                  <option key={t} value={t}>
                    {PARAM_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>

            {p.type === "bool" ? (
              <div
                className="inline-flex overflow-hidden rounded-lg border"
                style={{ borderColor: "var(--mss-border)" }}
                role="group"
                aria-label={`${p.editor.name} boolean value`}
              >
                {["true", "false"].map((option) => (
                  <button
                    key={option}
                    id={option === "true" ? `mss-param-${index}` : undefined}
                    type="button"
                    aria-pressed={p.value === option}
                    onClick={() => patch(index, { value: option })}
                    className="px-3 py-1 text-[11px] font-medium"
                    style={
                      p.value === option
                        ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                        : undefined
                    }
                  >
                    {option}
                  </button>
                ))}
              </div>
            ) : p.type === "int" || p.type === "float" ? (
              <input
                id={`mss-param-${index}`}
                type="number"
                step={p.type === "float" ? "0.1" : "1"}
                value={p.value}
                onChange={(e) => patch(index, { value: e.target.value })}
                className="w-full rounded-lg border px-2 py-1 font-mono"
                style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
              />
            ) : (
              <>
                <input
                  id={`mss-param-${index}`}
                  type="text"
                  value={p.value}
                  spellCheck={false}
                  placeholder={p.type === "String" ? '"gab"' : "StoryState.gab_tokens * 2"}
                  onChange={(e) => patch(index, { value: e.target.value })}
                  className="w-full rounded-lg border px-2 py-1 font-mono"
                  style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
                />
                {p.editor.suggestions.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {p.editor.suggestions.slice(0, 8).map((s) => (
                      <m.button
                        key={s}
                        type="button"
                        onClick={() => patch(index, { value: s })}
                        whileTap={TAP_DETENT}
                        transition={SPRING_TACTILE}
                        className="mss-pill rounded-full border px-2 py-0.5 text-[10px]"
                        style={{ borderColor: "var(--mss-border)" }}
                      >
                        {s}
                      </m.button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ))}
      </div>

      <div
        className="mt-3 rounded-lg border px-2 py-1.5 font-mono text-[11px]"
        style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
        data-testid="mss-param-preview"
      >
        do {callExpression}
      </div>

      <div className="mt-2 flex items-center justify-end gap-2">
        <m.button
          type="button"
          onClick={onCancel}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="rounded-lg border px-2.5 py-1"
          style={{ borderColor: "var(--mss-border)" }}
        >
          Cancel
        </m.button>
        <m.button
          type="button"
          data-testid="mss-param-confirm"
          onClick={() => onConfirm(callExpression)}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill px-3 py-1.5 font-semibold"
          style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
        >
          Insert do line
        </m.button>
      </div>
    </>
  );

  if (isMobile) {
    return (
      <BottomSheet
        ariaLabel={`Configure ${fn.singleton}.${fn.name} parameters`}
        onClose={onCancel}
        testId="mss-param-configurator"
      >
        <div className="space-y-2 p-3 text-xs">
          <div className="mb-1 flex items-center justify-between gap-2 border-b pb-2" style={{ borderColor: "var(--mss-border)" }}>
            <div className="min-w-0">
              <div className="truncate font-mono text-xs font-semibold">
                {fn.singleton}.{fn.name}()
              </div>
              {fn.docComment && (
                <div className="truncate text-[11px] opacity-60" title={fn.docComment}>
                  {fn.docComment}
                </div>
              )}
            </div>
            <button
              type="button"
              aria-label="Cancel function parameters"
              onClick={onCancel}
              className="shrink-0 rounded px-2 py-1 text-xs font-semibold opacity-70"
            >
              Close
            </button>
          </div>
          {body}
        </div>
      </BottomSheet>
    );
  }

  return (
    <m.div
      data-testid="mss-param-configurator"
      variants={POPOVER_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={POPOVER_TRANSITION}
      className="mss-frosted absolute z-40 w-[320px] rounded-xl border p-3 text-xs shadow-2xl"
      style={{
        ...(position ?? { left: "50%", top: 96 }),
        background: "var(--mss-card-bg)",
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink)",
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {body}
    </m.div>
  );
}
