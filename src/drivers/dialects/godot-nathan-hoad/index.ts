import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type {
  LintDiagnostic,
  ProjectSchema,
  ReflectedApiContract,
  ReflectedFunction,
} from "@core/ast/schema-contract";
import type { DialectDriver, ParseFileInput } from "@core/ports/dialect-driver.port";
import { DriverRegistry, driverRegistry } from "@core/registry/driver-registry";
import { parseDialogueFile, buildEdges } from "./cst-parser";
import { emitDialogueFile } from "./cst-emitter";
import { collectReflectedApi, lintWorkspace as lintDialectWorkspace } from "./dm-linter";
import {
  filterGameFunctionPills,
  reflectGodotRepository,
} from "./gdscript-reflector";

export * from "./dialogue-syntax";
export * from "./bbcode-utils";
export * from "./cst-parser";
export * from "./cst-emitter";
export * from "./dm-linter";
export * from "./gdscript-reflector";
export * from "./visualizer-n-bridge";

export const GODOT_NATHAN_HOAD_DIALECT_ID = "godot-nathan-hoad-dm" as const;

/**
 * Flagship Godot driver for Nathan Hoad's Dialogue Manager v4.2.0 (+
 * VisualizerN). Everything engine-specific stays inside this folder; the
 * studio only ever sees the `DialectDriver` port.
 */
export function createGodotNathanHoadDriver(): DialectDriver {
  return {
    id: GODOT_NATHAN_HOAD_DIALECT_ID,
    displayName: "Godot · Nathan Hoad Dialogue Manager (v4.2.0)",
    fileExtensions: [".dialogue"],

    detectInRepo(filePaths: readonly string[]): boolean {
      return filePaths.some((path) => path.toLowerCase().endsWith(".dialogue"));
    },

    parseFile(input: ParseFileInput): ScriptFileAST {
      return parseDialogueFile(input);
    },

    emitNonDestructiveFile(
      file: ScriptFileAST,
      project?: NarrativeProjectAST
    ): string {
      return emitDialogueFile(file, project);
    },

    rebuildEdges(file: ScriptFileAST) {
      return buildEdges(file);
    },

    lintWorkspace(
      project: NarrativeProjectAST,
      schema: ProjectSchema
    ): LintDiagnostic[] {
      return lintDialectWorkspace(project, schema);
    },

    reflectApi(
      repoFiles: ReadonlyMap<string, string>,
      schema: ProjectSchema
    ): Promise<ReflectedApiContract> {
      const reflected = reflectGodotRepository(repoFiles, schema);
      if (reflected.functions.length > 0 || reflected.variables.length > 0) {
        return Promise.resolve(reflected);
      }
      return Promise.resolve(
        collectReflectedApi(repoFiles, schema.excludedMethods)
      );
    },

    filterFunctionPills(
      functions: readonly ReflectedFunction[],
      options
    ): ReflectedFunction[] {
      return filterGameFunctionPills(functions, options);
    },
  };
}

export const godotNathanHoadDialectDriver = createGodotNathanHoadDriver();

/**
 * Registers the dialect with a `DriverRegistry`. Defaults to the shared runtime
 * registry so importing this driver is enough to make it available.
 */
export function registerGodotNathanHoadDialect(
  registry: DriverRegistry = driverRegistry,
  setActive = false
): DialectDriver {
  registry.registerDialect(godotNathanHoadDialectDriver, setActive);
  return godotNathanHoadDialectDriver;
}

driverRegistry.registerDialect(godotNathanHoadDialectDriver);
