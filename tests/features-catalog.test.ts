/**
 * The Features & Guide catalog is pure static data. These tests lock in its
 * integrity invariants (uniqueness, valid categories, required copy) so the
 * overlay's search/filter/progress logic stays sound. The catalog must also be
 * free of any runtime/heavy imports to keep the guide isolated from the canvas.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FEATURE_CATEGORIES,
  FEATURE_TOTAL,
  FEATURES,
} from "@studio/guide/features-catalog";

describe("features-catalog", () => {
  const categoryIds = new Set(FEATURE_CATEGORIES.map((c) => c.id));

  it("exposes FEATURE_TOTAL matching the item array", () => {
    expect(FEATURE_TOTAL).toBe(FEATURES.length);
    expect(FEATURES.length).toBeGreaterThan(20);
  });

  it("has a unique id per feature", () => {
    const ids = FEATURES.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every item belongs to a declared category", () => {
    for (const f of FEATURES) {
      expect(categoryIds.has(f.category)).toBe(true);
    }
  });

  it("every category has at least one feature", () => {
    for (const c of FEATURE_CATEGORIES) {
      expect(FEATURES.some((f) => f.category === c.id)).toBe(true);
    }
  });

  it("every item carries plain-English summary and how-to-try copy", () => {
    for (const f of FEATURES) {
      expect(f.title.length).toBeGreaterThan(0);
      expect(f.summary.trim().length).toBeGreaterThan(0);
      expect(f.howToTry.trim().length).toBeGreaterThan(0);
    }
  });

  it("the catalog module imports nothing from the runtime layers", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/studio/guide/features-catalog.ts"),
      "utf8"
    );
    // Pure data: no import statements and no scoped-driver aliases at all.
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/from\s+["']@/);
    expect(source).not.toMatch(/\bfrom\s+["']react["']/);
  });

  it("FeatureMiniSandbox stays isolated from core, drivers, xyflow, and web storage", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/studio/guide/FeatureMiniSandbox.tsx"),
      "utf8"
    );
    expect(source).not.toMatch(/from\s+["'](?:@xyflow|@core|@drivers|@octokit)/);
    expect(source).not.toMatch(/\b(?:localStorage|sessionStorage)\b/);
  });
});
