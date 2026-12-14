# MASTER SCRIPT STUDIO — MEGA MASTER ARCHITECTURE & AI AGENT EXECUTION BLUEPRINT

**Document ID:** `SPEC-MSS-MEGA-MASTER-001`  
**Version:** `1.0.0`  
**Status:** Authoritative Single-Source Specification for Human & AI Engineering Agents  
**Flagship Target Ecosystem:** Godot 4.3 – 4.7+ × Nathan Hoad’s `DialogueManager` (`v4.2.0`) × `VisualizerN`  
**Core Mission:** Build a daylight-first, **Canva × FigJam × Google Docs × MiraNotes** collaborative narrative web app that initializes directly from a GitHub repository, reflects programmer-authored Godot functions as read-only drag-and-drop tools, lets multiple writers co-edit branching dialogue in real time across custom folders (`Default` + `WEEK 1..5 DIALOGUE`), and pushes **non-destructive, span-preserving, atomic `.dialogue` commits** back upstream to GitHub—architected on a **platform-, addon-, and engine-agnostic hexagonal core**.

---

## 0. AI AGENT EXECUTION CONSTITUTION (READ FIRST)

Any AI coding agent (OpenCode, Claude Code, Cursor, DeepSeek, etc.) implementing this repository **MUST** obey these 10 non-negotiable engineering invariants:

1. **GitHub Is the Supreme Source of Truth:** Never build a permanent proprietary backend database that outranks GitHub. The web app hydrates from GitHub (`baseCommitSha`), stages edits ephemerally in `Y.Doc` + IndexedDB, and commits back to GitHub.
2. **Non-Destructive Patching Only (Zero Whole-File Rewrites):** Every parsed `.dialogue` node retains its exact `SourceSpan { startLine, endLine, rawText, dirty }`. Untouched nodes (`dirty === false`) emit `rawText` byte-for-byte verbatim. Editing 1 line in a 400-line file MUST produce a `+1 / -1` line Git diff.
3. **Zero Repo Pollution:** Never inject `# @viz_layout`, JSON metadata, node coordinates, or writer sticky notes into `.dialogue` files or the GitHub repo. Canvas layout and sticky notes stay strictly inside `Y.Doc` / IndexedDB.
4. **Strict Code-vs-Script Separation:** The Godot repository’s `.gd` files and `project.godot` are the immutable code source of truth. Writers **cannot** type, invent, or alter game functions in the web app—only wire reflected functions via drag-and-drop pills and typed dropdowns.
5. **Hexagonal Isolation (`src/core/` & `src/studio/` Never Import Drivers):** `src/core/` and `src/studio/` MUST NEVER import `@octokit/rest`, `yjs`, or Nathan Hoad `.dialogue` regexes directly. All external integrations pass strictly through the 4 Port interfaces in `src/core/ports/`.
6. **Indestructible Singleton Default Folder:** `folderId === "__default__"` (`Default`) MUST always exist, MUST never be renamed, deleted, or duplicated, and maps to root `targetDialogueDir` when no custom folders are used.
7. **Lossless Round-Trip Fallback (`raw_block`):** Any unfamiliar GDScript expression, `while` loop, or `#` comment in an existing `.dialogue` file MUST be preserved verbatim inside `RawBlockNode` or `CommentTriviaNode`—never dropped or corrupted.
8. **Zero TypeScript Shortcuts:** Strict TypeScript (`strict: true`, zero `any` in `src/core/` and `src/drivers/`). Every AST node, port, and schema contract is validated with Zod at runtime.
9. **Test-First Engine Mandate:** Do NOT begin UI components (Phase 4) until the CST Parser, Non-Destructive Emitter, Linter, and all **18 Nathan Hoad Edge-Case Tests** pass 100% in Vitest.
10. **Atomic Phase Delivery:** Execute strictly in order (Phase 0 → Phase 5). After each phase, run the required verification commands and confirm 0 TypeScript errors and 100% test pass before advancing.

---

## 1. End-to-End System Topology & Tech Stack

### 1.1 Two-Way Collaborative Pipeline
```text
                ┌──────────────────────────────────────────────────────────┐
                │       GitHub Repository (SUPREME SOURCE OF TRUTH)        │
                │  • `project.godot` + `Scripts/Autoloads/*.gd` (Read-Only)│
                │  • `Resources/Dialogue Scripts/**/*.dialogue` (Two-Way)  │
                └────────────▲──────────────────────────────┬──────────────┘
       (5) Atomic Git Data   │                              │ (1) Init / Pull +
           API Batch Push    │                              │     GDScript API
           (Non-Destructive) │                              │     Reflection
                ┌────────────┴──────────────────────────────▼──────────────┐
                │            MASTER SCRIPT STUDIO (Static SPA)             │
                │                                                          │
                │  [ GodotRepoReflector ] ──► Read-Only Function Palette   │
                │  [ Lossless CST Parser] ──► Universal Narrative AST      │
                │  [ Yjs CRDT Room      ] ◄─► Live Co-Editing & Cursors    │
                │  [ Whiteboard + Sheet ] ──► Dual FigJam / Docs Authoring │
                │  [ Span Patch Emitter ] ──► Pre-Push Linter (DM001-104)  │
                └──────────────────────────────────────────────────────────┘
                                            │
                                            ▼ (Team `git pull` -> Auto-Reimport)
                          [ Godot 4 + DialogueManager v4.2.0 + VisualizerN ]