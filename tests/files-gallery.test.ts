import { describe, expect, it } from "vitest";
import {
  countFolderScripts,
  extractScriptCardMeta,
  folderDisplayName,
  scriptLinkInfo,
  splitScriptFileName,
  storyMapRefsForScript,
} from "../src/studio/pages/files-gallery-utils";
import { setDialogueDragPayload } from "../src/studio/utils/dialogue-drag";

function metaFile(sections: unknown[]) {
  return { sections } as unknown as Parameters<typeof extractScriptCardMeta>[0];
}

describe("File System Gallery helpers", () => {
  it("FG-01: splits .dialogue filenames for readable titles while keeping suffix", () => {
    expect(splitScriptFileName("Gab's Old Diary (Week1).dialogue")).toEqual({
      base: "Gab's Old Diary (Week1)",
      extension: ".dialogue",
    });
    expect(splitScriptFileName("MorningBell.DIALOGUE")).toEqual({
      base: "MorningBell",
      extension: ".DIALOGUE",
    });
    expect(splitScriptFileName("notes.txt")).toEqual({
      base: "notes.txt",
      extension: "",
    });
    expect(splitScriptFileName(".dialogue")).toEqual({
      base: ".dialogue",
      extension: "",
    });
  });

  it("FG-02: extracts BBCode-free preview, counts and unique speakers across nested beats", () => {
    const file = metaFile([
      {
        body: [
          {
            kind: "dialogue_line",
            speaker: "Parent",
            text: "[wave]Welcome back.[/wave]",
            continuationLines: ["Did you talk to Jas?"],
          },
          {
            kind: "choice_hub",
            options: [
              {
                body: [
                  {
                    kind: "dialogue_line",
                    speaker: "Parent",
                    text: "[b]Both[/b] lines work.",
                    continuationLines: [],
                  },
                ],
              },
            ],
          },
          {
            kind: "condition",
            branches: [
              {
                body: [
                  {
                    kind: "dialogue_line",
                    speaker: "Jas",
                    text: "You brought [shake]tokens[/shake].",
                    continuationLines: [],
                  },
                ],
              },
            ],
          },
          {
            kind: "dialogue_line",
            speaker: "Narrator",
            text: "Fourth line trimmed from preview.",
            continuationLines: [],
          },
        ],
      },
    ]);
    const meta = extractScriptCardMeta(file, 3);
    expect(meta.previewSnippet).toBe(
      "Welcome back. Did you talk to Jas? Both lines work. You brought tokens."
    );
    expect(meta.lineCount).toBe(4);
    expect(meta.beatCount).toBe(6); // 4 dialogue lines + choice hub + condition gate
    expect(meta.speakers).toEqual(["Parent", "Jas", "Narrator"]);
    expect(meta.previewSnippet).not.toContain("[");
  });

  it("FG-03: counts Story Map portals + Thought Connection rows per script path", () => {
    const project = {
      folioMaps: {
        "a.foliomap": {
          nodes: [
            {
              type: "dialogueFile",
              data: { label: "Intro.dialogue", path: "Scripts/Intro.dialogue" },
            },
          ],
        },
        "b.foliomap": {
          nodes: [
            {
              type: "dialogueFolder",
              data: { label: "Scripts", path: "Scripts" },
            },
          ],
        },
      },
      thoughtFormulas: {
        questions: [
          {
            combinations: [
              { dialoguePath: "Scripts\\Intro.dialogue" },
              { dialoguePath: "Scripts/Other.dialogue" },
            ],
          },
          { combinations: [{ dialoguePath: "Scripts/Intro.dialogue" }] },
        ],
      },
    };
    expect(scriptLinkInfo(project, "Scripts/Intro.dialogue")).toEqual({
      mapCount: 1,
      formulaCount: 2,
      total: 3,
    });
    expect(scriptLinkInfo(project, "Scripts/Missing.dialogue").total).toBe(0);
    expect(scriptLinkInfo(project, "")).toEqual({
      mapCount: 0,
      formulaCount: 0,
      total: 0,
    });
  });

  it("FG-05: shared drag payload helper sets both file-id and structured scriptref", () => {
    const data = new Map<string, string>();
    const fakeDataTransfer = {
      setData: (type: string, value: string) => {
        data.set(type, value);
      },
    };
    setDialogueDragPayload(fakeDataTransfer, {
      fileId: "file_1",
      repoPath: "Scripts/Intro.dialogue",
      fileName: "Intro.dialogue",
    });
    expect(data.get("application/mss-file-id")).toBe("file_1");
    expect(
      JSON.parse(data.get("application/x-foliolit-scriptref") ?? "{}")
    ).toEqual({
      path: "Scripts/Intro.dialogue",
      kind: "file",
      label: "Intro.dialogue",
    });
  });

  it("FG-06: storyMapRefsForScript lists unique Story Map file portals by path", () => {
    const project = {
      folioMaps: {
        "b.foliomap": {
          title: "",
          nodes: [
            {
              type: "dialogueFile",
              data: { path: "Scripts/Intro.dialogue" },
            },
          ],
        },
        "a.foliomap": {
          title: "Week 1–3 Narrative Arc",
          nodes: [
            {
              type: "dialogueFile",
              data: { path: "Scripts/Intro.dialogue" },
            },
            {
              type: "dialogueFile",
              data: { path: "Scripts/Intro.dialogue" },
            },
          ],
        },
        "c.foliomap": {
          title: "Other",
          nodes: [
            {
              type: "dialogueFolder",
              data: { path: "Scripts/Intro.dialogue" },
            },
          ],
        },
      },
    };
    expect(storyMapRefsForScript(project, "Scripts/Intro.dialogue")).toEqual([
      { path: "a.foliomap", title: "Week 1–3 Narrative Arc" },
      { path: "b.foliomap", title: "b.foliomap" },
    ]);
    expect(storyMapRefsForScript(project, "Scripts/Missing.dialogue")).toEqual(
      []
    );
  });

  it("FG-04: folder counts exclude pending deletes and Default is labelled canonically", () => {
    const files = {
      a: { folderId: "f1", pendingDelete: false },
      b: { folderId: "f1", pendingDelete: false },
      c: { folderId: "f1", pendingDelete: true },
      d: { folderId: "__default__", pendingDelete: false },
    };
    expect(countFolderScripts(files, "f1")).toBe(2);
    expect(countFolderScripts(files, "nope")).toBe(0);
    expect(folderDisplayName({ id: "__default__", name: "Ignored" })).toBe(
      "Default"
    );
    expect(folderDisplayName({ id: "week_1", name: "Week 1" })).toBe("Week 1");
  });
});
