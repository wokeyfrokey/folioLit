import { describe, expect, it } from "vitest";
import {
  buildCallExpression,
  buildParamEditor,
  classifyParamType,
  controlFor,
  deserializeParamValue,
  parseCallExpression,
  serializeParamValue,
  splitTopLevelArgs,
  unwrapStringLiteral,
} from "@core/reflection/typed-params";
import { buildConditionHints, stripConditionKeyword } from "@core/reflection/condition-hints";
import type { ProjectSchema } from "@core/ast/schema-contract";

/** Emitted `.dialogue` must be legal GDScript, so quoting is the contract under test. */
describe("Typed parameter serialization", () => {
  it("maps GDScript annotations onto the right editor control", () => {
    expect(controlFor(classifyParamType("bool"))).toBe("toggle");
    expect(controlFor(classifyParamType("int"))).toBe("integer");
    expect(controlFor(classifyParamType("float"))).toBe("decimal");
    expect(controlFor(classifyParamType("String"))).toBe("text");
    expect(controlFor(classifyParamType("Variant"))).toBe("raw");
    expect(controlFor(classifyParamType("Array[String]"))).toBe("raw");
    expect(controlFor(classifyParamType(""))).toBe("raw");
  });

  it("serializes each type as a valid DM3 argument", () => {
    expect(serializeParamValue("bool", "true")).toBe("true");
    expect(serializeParamValue("bool", "1")).toBe("true");
    expect(serializeParamValue("bool", "off")).toBe("false");
    expect(serializeParamValue("int", "1.7")).toBe("1");
    expect(serializeParamValue("int", "abc")).toBe("0");
    expect(serializeParamValue("float", "2")).toBe("2.0");
    expect(serializeParamValue("float", "1.5")).toBe("1.5");
    expect(serializeParamValue("String", "gab")).toBe('"gab"');
    expect(serializeParamValue("raw", "StoryState.gab_tokens * 2")).toBe(
      "StoryState.gab_tokens * 2"
    );
  });

  it("never double-wraps an already quoted string", () => {
    expect(serializeParamValue("String", '"gab"')).toBe('"gab"');
    expect(serializeParamValue("String", 'say "hi"')).toBe('"say \\"hi\\""');
  });

  it("round-trips a value through the editor", () => {
    for (const value of ["gab", "", 'a "b" c']) {
      const literal = serializeParamValue("String", value);
      expect(deserializeParamValue("String", literal)).toBe(value);
    }
    expect(deserializeParamValue("bool", "false")).toBe("false");
    expect(deserializeParamValue("int", "3")).toBe("3");
  });

  it("splits arguments on top-level commas only", () => {
    expect(splitTopLevelArgs('"a, b", [1, 2], f(x, y)')).toEqual([
      '"a, b"',
      "[1, 2]",
      "f(x, y)",
    ]);
  });

  it("seeds the editor from reflection defaults and suggestions", () => {
    const boolParam = buildParamEditor({ name: "show", declaredType: "bool" });
    expect(boolParam.control).toBe("toggle");
    expect(boolParam.value).toBe("true");

    const countParam = buildParamEditor({
      name: "amount",
      declaredType: "int",
      defaultValue: "5",
    });
    expect(countParam.step).toBe("1");
    expect(countParam.value).toBe("5");
    expect(countParam.fallbackLiteral).toBe("5");

    const charParam = buildParamEditor({
      name: "character_name",
      declaredType: "String",
      knownKeys: ["Jas", "Riley"],
    });
    expect(charParam.control).toBe("text");
    expect(charParam.suggestions).toEqual(["Jas", "Riley"]);
    expect(charParam.step).toBe("1");

    const expressionParam = buildParamEditor({
      name: "value",
      declaredType: "Variant",
      defaultValue: "StoryState.gab_tokens * 2",
    });
    expect(controlFor(expressionParam.type)).toBe("raw");
    expect(expressionParam.value).toBe("StoryState.gab_tokens * 2");
  });

  it("honours a writer's forced type override", () => {
    const forced = buildParamEditor({
      name: "target",
      declaredType: "String",
      defaultValue: '"Player"',
      forcedType: "raw",
    });
    expect(forced.type).toBe("raw");
    expect(serializeParamValue("raw", '"Player"')).toBe('"Player"');
  });

  it("builds and parses call expressions symmetrically", () => {
    const call = buildCallExpression("StoryState", "add_gab", ["1", '"reason"']);
    expect(call).toBe('StoryState.add_gab(1, "reason")');

    const parsed = parseCallExpression(call);
    expect(parsed).toEqual({
      owner: "StoryState",
      name: "add_gab",
      args: ["1", '"reason"'],
    });

    expect(parseCallExpression("not a call")).toBeNull();
    expect(buildCallExpression("", "bare", [])).toBe("bare()");
    expect(unwrapStringLiteral('"a\\"b"')).toBe('a"b');
  });

  it("reads back an emitted `do` line without losing the call", () => {
    // The emitter keeps the DM3 keyword, so the configurator must look past it.
    const parsed = parseCallExpression('do StoryState.set_flag("read_diary")');
    expect(parsed).toEqual({
      owner: "StoryState",
      name: "set_flag",
      args: ['"read_diary"'],
    });
    expect(parseCallExpression("call StoryState.add_gab(2)")).not.toBeNull();
  });
});

describe("Condition hints", () => {
  const schema = {
    apiContract: {
      singletons: ["StoryState"],
      functions: [
        {
          name: "has_flag",
          singleton: "StoryState",
          role: "condition-query",
          params: [{ name: "flag", type: "String", defaultValue: '"read_diary"' }],
          returnType: "bool",
          docComment: "",
          isStatic: false,
        },
      ],
      variables: [
        { name: "gab_tokens", singleton: "StoryState", type: "int", docComment: "" },
        { name: "met_parent", singleton: "StoryState", type: "bool", docComment: "" },
      ],
      knownFlags: ["read_diary"],
      knownEvents: [],
      excludedMethods: [],
    },
  } as unknown as ProjectSchema;

  it("offers state comparisons and flag queries the project really exposes", () => {
    const hints = buildConditionHints(schema);
    expect(hints).toContain("StoryState.gab_tokens >= 1");
    expect(hints).toContain("StoryState.met_parent == true");
    expect(hints).toContain('StoryState.has_flag("read_diary")');
    expect(hints).toContain('StoryState.get_flag("read_diary") == true');
    expect(hints).toContain('StoryState.has_flag("read_diary") == true');
    expect(hints.length).toBeLessThanOrEqual(40);
  });

  it("degrades gracefully without a reflected contract", () => {
    expect(buildConditionHints(null)).toEqual([]);
    expect(buildConditionHints({} as ProjectSchema)).toEqual([]);
  });

  it("strips the if/elif keyword and trailing colon when reading emitted lines", () => {
    expect(stripConditionKeyword("  if StoryState.gab >= 1:")).toBe("StoryState.gab >= 1");
    expect(stripConditionKeyword("elif seen_intro")).toBe("seen_intro");
    expect(stripConditionKeyword("else:")).toBe("else:");
  });
});
