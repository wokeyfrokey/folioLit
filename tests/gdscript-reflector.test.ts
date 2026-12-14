import { describe, expect, it } from "vitest";
import { reflectGodotRepository } from "@drivers/dialects/godot-nathan-hoad/gdscript-reflector";

describe("Godot Repository API Reflector (T-API-01..05)", () => {
  it("T-API-01: resolves state_autoload_shortcuts for both *res:// and Godot 4.7 *uid:// autoloads", () => {
    const repoFiles = new Map<string, string>([
      [
        "project.godot",
        [
          "[application]",
          'config/name="FolioLit"',
          'dialogue_manager/runtime/state_autoload_shortcuts=PackedStringArray("StoryState", "UidState")',
          "",
          "[autoload]",
          'StoryState="*res://scripts/story_state.gd"',
          'UidState="*uid://abc123xyz"',
        ].join("\n"),
      ],
      [
        "scripts/uid_state.gd.uid",
        "uid://abc123xyz\n",
      ],
      [
        "scripts/story_state.gd",
        "var gab_tokens: int = 0\nfunc add_tokens(amount: int = 1) -> void:\n\tpass\n",
      ],
      [
        "scripts/uid_state.gd",
        "static func is_unlocked() -> bool:\n\treturn true\n",
      ],
    ]);

    const result = reflectGodotRepository(repoFiles);
    expect(result.singletons).toEqual(["StoryState", "UidState"]);
    expect(result.functions.map((f) => f.name)).toEqual(["add_tokens", "is_unlocked"]);
    expect(result.variables.map((v) => v.name)).toEqual(["gab_tokens"]);
  });

  it("T-API-02: extracts static func, typed params, defaults, and ## doc-comments", () => {
    const repoFiles = new Map<string, string>([
      [
        "project.godot",
        '[autoload]\nStoryState="*res://story_state.gd"\n',
      ],
      [
        "story_state.gd",
        [
          "## Grants or removes conversation tokens.",
          "## Supports negative deltas.",
          "static func add_gab_tokens(amount: int = 1) -> void:",
          "\tpass",
        ].join("\n"),
      ],
    ]);

    const result = reflectGodotRepository(repoFiles);
    expect(result.functions).toHaveLength(1);
    const fn = result.functions[0];
    expect(fn?.isStatic).toBe(true);
    expect(fn?.docComment).toBe(
      "Grants or removes conversation tokens. Supports negative deltas."
    );
    expect(fn?.params[0]).toEqual({
      name: "amount",
      type: "int",
      defaultValue: "1",
    });
    expect(fn?.role).toBe("numeric-delta");
  });

  it("T-API-03: filters out _-prefixed lifecycle methods, annotations, and destructive excludedMethods", () => {
    const repoFiles = new Map<string, string>([
      [
        "project.godot",
        '[autoload]\nStoryState="*res://story_state.gd"\n',
      ],
      [
        "story_state.gd",
        [
          "@export_category(\"Debug\")",
          "func _ready() -> void:",
          "\tpass",
          "func reset() -> void:",
          "\tpass",
          "func reset_run() -> void:",
          "\tpass",
          "func set_flag(flag_name: String) -> void:",
          "\tpass",
        ].join("\n"),
      ],
    ]);

    const result = reflectGodotRepository(repoFiles);
    expect(result.functions.map((f) => f.name)).toEqual(["set_flag"]);
    expect(result.functions[0]?.role).toBe("flag-action");
  });

  it("T-API-04: disables empty portrait folders (Parent/Happy) while keeping populated ones (Parent/Base)", () => {
    const repoFiles = new Map<string, string>([
      ["Assets/Portraits/Parent/Base/parent_base.png", "PNG_BYTES"],
      ["Assets/Portraits/Parent/Happy/.gitkeep", ""],
    ]);

    const result = reflectGodotRepository(repoFiles);
    expect(result.portraits.validateExpressionExists("Parent", "Base")).toBe(true);
    expect(result.portraits.validateExpressionExists("Parent", "Happy")).toBe(false);
  });

  it("T-API-05: extracts translations_pot_files and harvests deduplicated workspace flags", () => {
    const repoFiles = new Map<string, string>([
      [
        "project.godot",
        [
          '[autoload]',
          'StoryState="*res://story_state.gd"',
          '[internationalization]',
          'translations_pot_files=PackedStringArray("res://localization/dialogue.pot")',
        ].join("\n"),
      ],
      [
        "story_state.gd",
        "func set_flag(name: String) -> void:\n\tpass\n",
      ],
      [
        "scripts/intro.dialogue",
        'do set_flag("met_parent")\ndo set_flag("met_parent")\ndo set_flag("unlocked_ending")\n',
      ],
    ]);

    const result = reflectGodotRepository(repoFiles);
    expect(result.metadata.translationsPotFiles).toEqual([
      "localization/dialogue.pot",
    ]);
    expect(result.knownFlags).toEqual(["met_parent", "unlocked_ending"]);
  });
});
