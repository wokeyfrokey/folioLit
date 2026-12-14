import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ACCENT_ORDER,
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  accentVars,
  applyAccentToElement,
  getAccent,
  getAuthPalette,
  loadAccent,
  saveAccent,
  ACCENT_STORAGE_KEY,
} from "@studio/theme/accents";

describe("accent registry", () => {
  it("ships exactly the twelve spec presets in order", () => {
    expect(ACCENT_ORDER).toHaveLength(12);
    expect([...ACCENT_ORDER].sort()).toEqual(
      [
        "amber",
        "cyan",
        "emerald",
        "fuchsia",
        "indigo",
        "lime",
        "orange",
        "pink",
        "purple",
        "rose",
        "sky",
        "violet",
      ].sort()
    );
    for (const id of ACCENT_ORDER) {
      const p = ACCENT_PRESETS[id];
      expect(p.id).toBe(id);
      expect(p.label).toBeTruthy();
      for (const hex of [p.swatch, p.cta, p.ctaHover, p.ctaInk]) {
        expect(hex).toMatch(/^#[0-9a-fA-F]{6}$/);
      }
    }
  });

  it("resolves unknown or missing ids to the default (indigo)", () => {
    expect(getAccent("bogus").id).toBe(DEFAULT_ACCENT);
    expect(getAccent(null).id).toBe("indigo");
    expect(getAccent(undefined).id).toBe("indigo");
    expect(getAccent("violet").label).toBe("Violet");
  });

  it("carries dark ink on the bright lime/cyan fills, white elsewhere", () => {
    expect(ACCENT_PRESETS.lime.ctaInk).toBe("#1a2e05");
    expect(ACCENT_PRESETS.cyan.ctaInk).toBe("#04252e");
    for (const id of ACCENT_ORDER) {
      if (id === "lime" || id === "cyan") continue;
      expect(ACCENT_PRESETS[id].ctaInk).toBe("#ffffff");
    }
  });

  it("has unique labels and swatches, with indigo first as the default", () => {
    expect(ACCENT_ORDER[0]).toBe("indigo");
    expect(new Set(ACCENT_ORDER).size).toBe(12);
    expect(new Set(ACCENT_ORDER.map((id) => ACCENT_PRESETS[id].label)).size).toBe(12);
    expect(new Set(ACCENT_ORDER.map((id) => ACCENT_PRESETS[id].swatch)).size).toBe(12);
  });
});

describe("CSS custom-property bridge", () => {
  it("maps a preset onto the five accent variables", () => {
    const vars = accentVars("amber");
    expect(vars["--accent"]).toBe("#d97706");
    expect(vars["--accent-strong"]).toBe("#b45309");
    expect(vars["--accent-contrast"]).toBe("#ffffff");
    expect(vars["--accent-glow"]).toBe("rgba(217, 119, 6, 0.13)");
    expect(vars["--accent-soft"]).toBe("rgba(245, 158, 11, 0.1)");
  });

  it("writes every variable onto the document element (live preview)", () => {
    const written: Record<string, string> = {};
    const fakeEl = {
      style: { setProperty: (name: string, value: string) => { written[name] = value; } },
    } as unknown as HTMLElement;
    applyAccentToElement("violet", fakeEl);
    expect(Object.keys(written).sort()).toEqual(
      ["--accent", "--accent-contrast", "--accent-glow", "--accent-soft", "--accent-strong"].sort()
    );
    expect(written["--accent"]).toBe("#7c3aed");
    expect(written["--accent-strong"]).toBe("#6d28d9");
  });

  it("emits well-formed values for all five variables across all presets", () => {
    for (const id of ACCENT_ORDER) {
      const vars = accentVars(id);
      expect(vars["--accent"]).toMatch(/^#[0-9a-f]{6}$/);
      expect(vars["--accent-strong"]).toMatch(/^#[0-9a-f]{6}$/);
      expect(vars["--accent-contrast"]).toMatch(/^#[0-9a-f]{6}$/);
      expect(vars["--accent-glow"]).toMatch(/^rgba\(\d+, \d+, \d+, 0\.13\)$/);
      expect(vars["--accent-soft"]).toMatch(/^rgba\(\d+, \d+, \d+, 0\.1\)$/);
    }
  });

  it("keeps the indigo preset aligned with the tokens.css defaults", () => {
    expect(accentVars("indigo")).toEqual({
      "--accent": "#4f46e5",
      "--accent-strong": "#4338ca",
      "--accent-contrast": "#ffffff",
      "--accent-glow": "rgba(79, 70, 229, 0.13)",
      "--accent-soft": "rgba(99, 102, 241, 0.1)",
    });
  });
});

describe("localStorage persistence", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).localStorage;
  });

  it("round-trips the chosen accent through the mirror", () => {
    expect(loadAccent()).toBeNull();
    saveAccent("rose");
    expect(store.get(ACCENT_STORAGE_KEY)).toBe("rose");
    expect(loadAccent()).toBe("rose");
  });

  it("survives blocked storage without throwing", () => {
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => saveAccent("sky")).not.toThrow();
    expect(loadAccent()).toBeNull();
  });
});

describe("auth palette", () => {
  it("derives the connect-screen roles from the preset", () => {
    const p = getAuthPalette("indigo");
    expect(p.primary).toBe("#4f46e5");
    expect(p.primaryHover).toBe("#4338ca");
    expect(p.textAccent).toBe("#4f46e5");
    expect(p.focusRing).toBe("rgba(79, 70, 229, 0.35)");
    expect(p.softBg).toBe("rgba(99, 102, 241, 0.1)");
  });

  it("falls back to indigo for unknown ids", () => {
    expect(getAuthPalette("nope" as never).primary).toBe(
      ACCENT_PRESETS[DEFAULT_ACCENT].cta
    );
  });
});
