import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOLDER_ID,
  DriverNotFoundError,
  DriverRegistry,
  FolderValidationError,
  ImmutableFolderError,
  ProjectSchemaSchema,
  deleteFolder,
  duplicateFolder,
  ensureDefaultFolder,
  renameFolder,
  resolveFolderRepoPath,
  resolveScriptFileRepoPath,
  sanitizeFolderSlug,
  type DialectDriver,
  type ScriptFileAST,
} from "@core/index";

function createStubDialectDriver(
  id: string,
  extension: string
): DialectDriver {
  return {
    id,
    displayName: `Stub ${id}`,
    fileExtensions: [extension],
    detectInRepo: (paths) => paths.some((p) => p.endsWith(extension)),
    parseFile: (input): ScriptFileAST => ({
      fileId: input.fileId,
      folderId: input.folderId,
      fileName: input.fileName,
      repoPath: input.repoPath,
      baseBlobSha: input.baseBlobSha,
      lineEnding: "LF",
      indentStyle: "tabs",
      indentUnit: "\t",
      imports: [],
      preamble: [],
      sections: [],
      edges: [],
      dirty: false,
    }),
    emitNonDestructiveFile: () => "",
    lintWorkspace: () => [],
    reflectApi: async () => ({
      singletons: [],
      functions: [],
      variables: [],
      knownFlags: [],
      knownEvents: [],
      excludedMethods: ["reset"],
    }),
  };
}

describe("Phase 0: DriverRegistry", () => {
  it("registers and auto-detects dialects from repo paths", () => {
    const registry = new DriverRegistry();
    const inkDriver = createStubDialectDriver("ink", ".ink");
    const nhDriver = createStubDialectDriver("godot-nathan-hoad", ".dialogue");

    registry.registerDialect(inkDriver);
    registry.registerDialect(nhDriver);

    const detected = registry.detectDialect([
      "project.godot",
      "Resources/Dialogue Scripts/Intro.dialogue",
    ]);

    expect(detected?.id).toBe("godot-nathan-hoad");
    expect(registry.getActiveDialect().id).toBe("godot-nathan-hoad");
  });

  it("throws DriverNotFoundError when querying unregistered active drivers", () => {
    const registry = new DriverRegistry();
    expect(() => registry.getActiveDialect()).toThrow(DriverNotFoundError);
    expect(() => registry.getActiveRepository()).toThrow(DriverNotFoundError);
    expect(() => registry.getActiveRealtime()).toThrow(DriverNotFoundError);
    expect(() => registry.getActiveAsset()).toThrow(DriverNotFoundError);
  });
});

describe("Phase 0: DEFAULT_FOLDER_ID Immutability & Path Mapping", () => {
  it("always ensures singleton Default folder at order 0", () => {
    const folders = ensureDefaultFolder([
      {
        id: "w1",
        name: "WEEK 1 DIALOGUE",
        slug: "WEEK 1 DIALOGUE",
        isDefault: false,
        isImmutable: false,
        order: 5,
      },
      {
        id: "rogue-default",
        name: "FakeDefault",
        slug: "fake",
        isDefault: true,
        isImmutable: false,
        order: 0,
      },
    ]);

    expect(folders).toHaveLength(2);
    expect(folders[0]?.id).toBe(DEFAULT_FOLDER_ID);
    expect(folders[0]?.isDefault).toBe(true);
    expect(folders[0]?.isImmutable).toBe(true);
    expect(folders[0]?.slug).toBe("");
    expect(folders[0]?.order).toBe(0);
    expect(folders[1]?.id).toBe("w1");
    expect(folders[1]?.order).toBe(1);
  });

  it("rejects rename, delete, and duplicate on DEFAULT_FOLDER_ID", () => {
    const folders = ensureDefaultFolder([]);

    expect(() => renameFolder(folders, DEFAULT_FOLDER_ID, "Renamed")).toThrow(
      ImmutableFolderError
    );
    expect(() => deleteFolder(folders, DEFAULT_FOLDER_ID)).toThrow(
      ImmutableFolderError
    );
    expect(() =>
      duplicateFolder(folders, DEFAULT_FOLDER_ID, "copy-id", "Default Copy")
    ).toThrow(ImmutableFolderError);
  });

  it("maps Default to root targetDialogueDir and custom folders to subdirectories", () => {
    const folders = ensureDefaultFolder([
      {
        id: "w1",
        name: "WEEK 1 DIALOGUE",
        slug: "WEEK 1 DIALOGUE",
        isDefault: false,
        isImmutable: false,
        order: 1,
      },
    ]);

    const defaultFolder = folders[0]!;
    const week1Folder = folders[1]!;

    expect(
      resolveFolderRepoPath("Resources/Dialogue Scripts", defaultFolder)
    ).toBe("Resources/Dialogue Scripts");
    expect(
      resolveScriptFileRepoPath(
        "Resources/Dialogue Scripts",
        defaultFolder,
        "Intro.dialogue"
      )
    ).toBe("Resources/Dialogue Scripts/Intro.dialogue");

    expect(
      resolveFolderRepoPath("Resources/Dialogue Scripts", week1Folder)
    ).toBe("Resources/Dialogue Scripts/WEEK 1 DIALOGUE");
    expect(
      resolveScriptFileRepoPath(
        "Resources/Dialogue Scripts",
        week1Folder,
        "Jas_PSP.dialogue"
      )
    ).toBe("Resources/Dialogue Scripts/WEEK 1 DIALOGUE/Jas_PSP.dialogue");
  });

  it("sanitizes folder slugs with NFC normalization and OS-safety", () => {
    expect(sanitizeFolderSlug("  WEEK 1: DIALOGUE?  ")).toBe(
      "WEEK 1 DIALOGUE"
    );
    expect(() => sanitizeFolderSlug("CON")).toThrow(FolderValidationError);
    expect(() => sanitizeFolderSlug("...")).toThrow(FolderValidationError);
  });
});

describe("Phase 0: Zod Schema Contracts", () => {
  it("validates ProjectSchema with defaults", () => {
    const parsed = ProjectSchemaSchema.parse({
      targetDialogueDir: "Resources/Dialogue Scripts",
    });
    expect(parsed.maxLineLength).toBe(180);
    expect(parsed.excludedMethods).toContain("reset_run");
  });
});
