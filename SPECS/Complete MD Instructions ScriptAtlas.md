# MASTER SCRIPT STUDIO — COMPLETE ARCHITECTURE, PHASES, AUDITS & BUG TEST BLUEPRINT

**Document ID:** `SPEC-MSS-COMPLETE-001`  
**Version:** `1.0.0`  
**Status:** Authoritative Single-File Engineering & AI Agent Execution Blueprint  
**Flagship Target Ecosystem:** Godot 4.3 – 4.7+ × Nathan Hoad’s `DialogueManager` (`v4.2.0`) × `VisualizerN`  
**Core Mission:** Build a daylight-first, **Canva × FigJam × Google Docs × MiraNotes** collaborative narrative web app that initializes directly from a GitHub repository, reflects programmer-authored Godot functions as read-only drag-and-drop tools, lets multiple writers co-edit branching dialogue in real time across custom folders (`Default` + `WEEK 1..5 DIALOGUE`), and pushes **non-destructive, span-preserving, atomic `.dialogue` commits** back upstream to GitHub—architected on a **platform-, addon-, and engine-agnostic hexagonal core**.

---

## PART I — AI AGENT EXECUTION CONSTITUTION (READ FIRST)

Any AI coding agent (OpenCode, Claude Code, Cursor, DeepSeek, etc.) implementing this repository **MUST** obey these 10 non-negotiable invariants:

1. **GitHub Is the Supreme Source of Truth:** Never build a permanent proprietary database that outranks GitHub. The web app hydrates from GitHub (`baseCommitSha`), stages edits ephemerally in `Y.Doc` + IndexedDB, and commits back to GitHub.
2. **Non-Destructive Patching Only (Zero Whole-File Rewrites):** Every parsed `.dialogue` node retains its exact `SourceSpan { startLine, endLine, rawText, dirty }`. Untouched nodes (`dirty === false`) emit `rawText` byte-for-byte verbatim. Editing 1 line in a 400-line file MUST produce a `+1 / -1` line Git diff.
3. **Zero Repo Pollution:** Never inject `# @viz_layout`, JSON metadata, node coordinates, or writer sticky notes into `.dialogue` files or the GitHub repo. Canvas layout and sticky notes stay strictly inside `Y.Doc` / IndexedDB.
4. **Strict Code-vs-Script Separation:** The Godot repository’s `.gd` files and `project.godot` are the immutable code source of truth. Writers **cannot** type, invent, or alter game functions in the web app—only wire reflected functions via drag-and-drop pills and typed dropdowns.
5. **Hexagonal Isolation (`src/core/` & `src/studio/` Never Import Drivers):** `src/core/` and `src/studio/` MUST NEVER import `@octokit/rest`, `yjs`, or Nathan Hoad `.dialogue` regexes directly. All external integrations pass strictly through the 4 Port interfaces in `src/core/ports/`.
6. **Indestructible Singleton Default Folder:** `folderId === "__default__"` (`Default`) MUST always exist, MUST never be renamed, deleted, or duplicated, and maps to root `targetDialogueDir` when no custom folders are used.
7. **Lossless Round-Trip Fallback (`raw_block`):** Any unfamiliar GDScript expression, `while` loop, or `#` comment in an existing `.dialogue` file MUST be preserved verbatim inside `RawBlockNode` or `CommentTriviaNode`—never dropped or corrupted.
8. **Zero TypeScript Shortcuts:** Strict TypeScript (`strict: true`, `"noUncheckedIndexedAccess": true`, zero `any` in `src/core/` and `src/drivers/`). Every AST node, port, and schema contract is validated with Zod at runtime.
9. **Test-First Engine Mandate:** Do NOT begin UI components (Phase 4) until the CST Parser, Non-Destructive Emitter, Linter, and all **18 Nathan Hoad Edge-Case Tests** pass 100% in Vitest.
10. **Atomic Phase Delivery:** Execute strictly in order (Phase 0 → Phase 5). After each phase, run the required verification gates and adversarial audit checks before advancing.

---

## PART II — SYSTEM ARCHITECTURE, STACK & HEXAGONAL MODULARITY

### 1. End-to-End Two-Way & Multiplayer Pipeline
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
```

### 2. Locked Tech Stack
| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Core Web App** | **React 19 + TypeScript + Vite** | Zero-backend static SPA (deployable to Vercel / Netlify / GitHub Pages). |
| **Styling & Primitives** | **Tailwind CSS + Radix UI (shadcn/ui)** | Accessible floating docks, `/` slash menus, popovers, theme variables. |
| **Whiteboard Canvas** | **React Flow (`@xyflow/react`)** | Infinite dot-grid whiteboard, draggable cards, magnetic wire drop zones, minimap. |
| **Real-Time CRDT** | **Yjs (`yjs` + `y-indexeddb` + `y-partykit`)** | Google Docs–style concurrent editing, live spline cursors, offline cache. |
| **GitHub Two-Way Sync** | **Octokit (`@octokit/rest`)** | Tree hydration, upstream drift checks, atomic Git Data API commits & PRs. |
| **State & Validation** | **Zustand + Zod + Vitest + Playwright** | UI state, schema validation, 18-edge-case CST unit tests & E2E tests. |

### 3. Hexagonal Directory Blueprint (Engine- & Addon-Agnostic Core)
Supporting **Dialogic 2**, **Ink**, **Yarn Spinner**, **Ren'Py**, or **GitLab** later requires adding a single folder under `src/drivers/` with **0 lines changed** in `src/core/` or `src/studio/`.

```text
master-script-studio/
├── src/
│   ├── core/                                      # 100% ENGINE-, ADDON- & PLATFORM-AGNOSTIC KERNEL
│   │   ├── ast/
│   │   │   ├── narrative-ast.ts                   # Universal IR: Project -> Folder -> ScriptFile -> Section -> Beat
│   │   │   ├── folder-model.ts                    # DEFAULT_FOLDER_ID ("__default__") & singleton invariants
│   │   │   ├── source-span.ts                     # SourceSpan { startLine, endLine, rawText, dirty, indentUnit, lineEnding }
│   │   │   └── schema-contract.ts                 # Zod-validated ProjectSchema & ReflectedApiContract
│   │   ├── ports/                                 # Strict Hexagonal Port Interfaces
│   │   │   ├── dialect-driver.port.ts             # detectInRepo, parseFile, emitPatch, lintWorkspace, reflectApi
│   │   │   ├── repository-driver.port.ts          # connect, pullWorkspace, checkUpstreamDrift, pushBatch
│   │   │   ├── realtime-driver.port.ts            # joinRoom, bindAst, updatePresence, acquirePushLock
│   │   │   └── asset-driver.port.ts               # resolvePortrait, validateExpressionExists
│   │   ├── merge/
│   │   │   └── three-way-cst-merge.ts             # Section/node 3-way upstream drift reconciliation
│   │   ├── simulator/
│   │   │   └── state-simulator.ts                 # Sandboxed condition evaluator (4-state) & playthrough stepper
│   │   └── registry/
│   │       └── driver-registry.ts                 # Auto-detects dialect & registers active driver packs
│   │
│   ├── drivers/                                   # PLUGGABLE ADAPTERS (ZERO CORE COUPLING)
│   │   ├── dialects/
│   │   │   └── godot-nathan-hoad/                 # ★ FLAGSHIP DRIVER (DialogueManager v4.2.0 × VisualizerN)
│   │   │       ├── index.ts                       # Registers driver (`*.dialogue`)
│   │   │       ├── cst-parser.ts                  # Lossless 2-pass lexer/indentation CST parser
│   │   │       ├── cst-emitter.ts                 # Surgical span-preserving `.dialogue` emitter
│   │   │       ├── dm-linter.ts                   # Tier 1 blockers (DM001-005) & Tier 2 warnings (DM101-104)
│   │   │       ├── gdscript-reflector.ts          # Parses project.godot + StoryState .gd (read-only API)
│   │   │       └── visualizer-n-bridge.ts         # Optional `visualizer_n_schema.json` import/export
│   │   ├── repositories/
│   │   │   ├── github-octokit/                    # ★ FLAGSHIP VCS (Atomic Git Data API + .uid/.gitkeep)
│   │   │   └── local-fs-access/                   # Optional browser File System Access API fallback
│   │   ├── realtime/
│   │   │   ├── yjs-partykit/                      # ★ FLAGSHIP MULTIPLAYER (CRDT + Presence + Push Mutex)
│   │   │   └── local-solo/                        # Offline IndexedDB solo driver
│   │   └── assets/
│   │       └── repo-portrait-resolver/            # ★ Resolves `{speaker}/{expression}` portraits from repo
│   │
│   ├── studio/                                    # ENGINE-AGNOSTIC UI (CANVA × FIGJAM × DOCS × MIRANOTES)
│   │   ├── onboarding/                            # Connect GitHub Repo & Auto-Detect Target Folder Modal
│   │   ├── topbar/                                # Floating Google Docs Bar, Presence Avatars & Publish Modal
│   │   ├── sidebar/                               # MiraNotes Drawer (Pinned Default + Custom Folders)
│   │   ├── whiteboard/                            # Infinite FigJam Canvas, Cards, Bezier Pills, Sticky Notes
│   │   │   ├── nodes/                             # Title, Dialogue (+ Right `+` Menu), Choice, Condition, Function, Portal, End
│   │   │   ├── edges/                             # Smooth Bezier Wire + Magnetic Function Drop Zone + Transition Pill
│   │   │   └── function-dock/                     # Floating Read-Only Draggable Game Function Pill Tray
│   │   ├── screenplay/                            # 680px Google Docs Slide-Over Sheet + `/` Slash Commands
│   │   ├── simulator/                             # Interactive `▶ Test` Playthrough & State Slider Drawer
│   │   └── theme/                                 # Daylight Paper, Warm Cream, Soft Slate Dark tokens
│   │
│   └── App.tsx
└── tests/
    ├── godot-cst-edge-cases.test.ts               # Mandatory 18-Edge-Case Round-Trip & Diff Suite
    ├── folder-invariants.test.ts                  # Default Folder immutability & `.gitkeep` tests
    ├── gdscript-reflector.test.ts                 # `project.godot` + `.gd` API reflection tests
    ├── state-simulator.test.ts                    # Sandboxed 4-state evaluator tests
    ├── github-sync-protocols.test.ts              # 3-way merge, mutex lock & `.uid` cleanup tests
    └── whiteboard-and-collab.spec.ts              # Playwright whiteboard UX + 2-tab Yjs multiplayer tests
```

---

## PART III — CORE DOMAIN SPECIFICATIONS

### 1. Folder & Dialogue Tree Architecture (`Default` + Custom Folders)
* **Hierarchy:** `Repository (targetDialogueDir)` → `ScriptFolder` (each opens as its own Whiteboard Board) → `ScriptFile (.dialogue)` → `TitleSection (~ title)` → `Beats`.
* **Sole Immutable & Indestructible `Default` Folder:**
  * `id: "__default__"`, `isDefault: true`, `isImmutable: true`, `slug: ""`, pinned at `order: 0`.
  * Cannot be renamed, deleted, or duplicated (`renameFolder` / `deleteFolder` throw `ImmutableFolderError`).
  * **Zero-Folder Fallback:** When no custom folders exist, all files live in `Default` and push directly to `Resources/Dialogue Scripts/*.dialogue` with zero extra subdirectory nesting.
* **Custom Episode / Week Folders (1:1 GitHub Mirroring):**
  * Writers can create custom folders (`WEEK 1 DIALOGUE` .. `WEEK 5 DIALOGUE`), each mapping 1:1 to `Resources/Dialogue Scripts/WEEK N DIALOGUE/*.dialogue` and pushing upstream in the same atomic commit.
  * Deleting a custom folder offers `"move-to-default"` (zero script loss) or `"delete-files"`.
  * **Empty Folder Preservation:** Empty custom folders commit `.gitkeep`; adding the first `.dialogue` file removes `.gitkeep` automatically.
  * **Cross-Folder Collisions:** If two folders share an identical `.dialogue` filename, cross-folder jumps auto-inject `import "res://.../File.dialogue" as alias` at the top of the file and emit `=> alias/title`.

### 2. Godot Repository API Reflection & Strict Code-vs-Script Guardrail
* **Immutable Code Source of Truth:** Writers **cannot** write, invent, or alter game functions in the web app.
* **Automated 4-Step Reflection (`gdscript-reflector.ts`):**
  1. Reads `project.godot` → `[dialogue_manager]` → `state_autoload_shortcuts` and resolves each singleton’s `.gd` path under `[autoload]` (stripping `*res://`).
  2. Parses `.gd` files in-browser to extract public `func` signatures (including `static func`, param types/defaults, `##` doc-comments for tooltips) and public `var` declarations while filtering `_`-prefixed lifecycle hooks, `PROPERTY_USAGE_CATEGORY`/`GROUP`, and destructive `excludedMethods` (`reset`, `reset_run`, `clear`, `wipe`, `delete`, `erase`).
  3. Scans all `.dialogue` files for existing string flag/mistake keys (global autocomplete) and scans portrait directories (`<Speaker>/<Expression>/`) to disable missing portrait combinations automatically (e.g., `Parent + Happy`).
  4. Classifies reflected symbols into typed writer controls: `numeric-delta`, `keyed-delta`, `flag-action`, `event-action`, `zero-arg-trigger`, and `condition-query`.
* **Dual Writer Insertion Mechanics:**
  * **Drag-and-Drop Function Dock → Magnetic Wire Drop Zones:** Drag any reflected function pill onto a wire between Dialogue Box A & Box B to splice `do ...` (`A -> Func -> B`); drag off or click `×` to remove and heal `A -> B`.
  * **Right-Edge `+` Quick-Insert Menu on Every Dialogue Box:** Clicking `+` spawns `💬 Next Dialogue Line` (auto-alternating speaker), `⑂ Player Choice Branch`, `◇ If / Else Condition Gate` (strictly bound to reflected vars/getters), `ƒ Game Function Call` (live reflected submenu), or `➔ Jump to Section / File / END`.

### 3. Nathan Hoad v4.2.0 CST Engine, 18 Edge Cases & Pre-Push Linter
* **Position-Invariant Semantic UIDs:** `<folderSlug>/<fileName>::<titleScope>::<nodeKind>::<occurrenceIndex>`.
* **Mandatory 18 Edge Cases:**
  1. **Mixed Tabs vs. Spaces:** Preserve untouched indent verbatim; emit `\t` for new/edited blocks.
  2. **Multi-Line Wrapped Dialogue:** Indented non-keyword lines under `Speaker:` attach as `continuationLines`.
  3. **Colons Inside Spoken Text:** Strict speaker regex (`^[A-Za-z0-9_ ]+:(?!=)`) protects timestamps (`7:30 PM`).
  4. **Escaped Characters (`\:`, `\-`, `\[`, `\#`):** Preserve raw escapes; auto-escape leading syntax tokens in prose.
  5. **Narration Lines (No Speaker):** Tag-only/plain lines parse as `DialogueLineNode` with `speaker: ""`.
  6. **`[#tags]` vs. BBCode / `[wait]` / `[speed]`:** Extract ONLY `[#...]` into `tags[]`; leave BBCode & pauses inside `text`.
  7. **Tags With Colons in Values:** Split strictly on the first colon (`[#sfx:audio:slam]` → `key: "sfx"`, `value: "audio:slam"`).
  8. **Conditional Choice Guards (`[if ...]`):** Extract trailing `[if <expr>]` into `guardExpr` (`GUARD` wire pill).
  9. **Cleared Choice Guards:** Emit `[if ...]` ONLY when `guardExpr.trim().length > 0`.
  10. **`if / elif` Without `else`:** Consolidate into one `ConditionNode` and wire an implicit `FALLTHROUGH` edge; `else` has `conditionExpr: ""`.
  11. **Arbitrary Deep Nesting:** Recursive block stack (`indentDepth * "\t"`) for `if -> choice -> if -> do`.
  12. **Weighted Random Lines (`%` / `%3`):** Group contiguous `%` lines into `ConditionNode (RANDOM_WEIGHT)` with `%d%%` wire pills wired to actual outcomes.
  13. **Sentinels (`=> END` / `=> END!`):** Map to `EndTerminalNode` (`hardStop: true` for `END!`).
  14. **Cross-File `import "..." as alias`:** Parse file aliases; resolve `=> alias/title` and `=> File/title`; auto-inject `import` on collisions.
  15. **Branch Convergence:** Shared `nextNodeUid` wires into a single downstream node (zero subtree duplication).
  16. **Loop Back-Edges (`=> current_title`):** Track visited UIDs; mark `targetRank <= sourceRank` as `isBackEdge: true` (curved return arc, excluded from forward ranking).
  17. **Human Comments (`# ...`) & Blank Lines:** Preserve verbatim as `CommentTriviaNode`.
  18. **Exotic GDScript (`while`, `match`, etc.):** Preserve verbatim inside `RawBlockNode`.
* **Pre-Push Linter Gates (`dm-linter.ts`):**
  * **Tier 1 Hard Blockers (Blocks Push):** `DM001` Unresolved `=>` target; `DM002` Duplicate `~ title` in file; `DM003` Empty `- ` choice or orphan `elif`/`else`; `DM004` Unbalanced `[#...]` or `[if ...]` brackets; `DM005` Indentation jump > 1 level.
  * **Tier 2 Soft Warnings (1-Click Fix or Confirm):** `DM101` Missing portrait folder; `DM102` Line > `maxLineLength` (`180` chars); `DM103` Implicit `~ title` fallthrough (offers 1-click **"Add `=> END`"**); `DM104` Unregistered method/var/flag symbol.

### 4. GitHub Source-of-Truth & Non-Destructive Sync Protocols (12 Protocols)
1. **GitHub-First Hydration:** Pull tree from `origin/<branch>`, store `baseCommitSha` + per-file `baseBlobSha`.
2. **Span-Preserving Surgical Patching:** Untouched nodes emit `span.rawText` verbatim; edited/added/deleted nodes splice strictly at `startLine..endLine`.
3. **Path Allowlist & Zero Artifacts:** Writes strictly inside `targetDialogueDir` (`*.dialogue`, `.gitkeep`, optional `visualizer_n_schema.json`).
4. **Optimistic Concurrency & 3-Way CST Merge:** Compare remote `HEAD` vs. `baseCommitSha`; auto-rebase non-overlapping files/sections; open **Conflict Resolver Card** ONLY on same-beat collision.
5. **Atomic Multi-File Git Data API Commits:** `createBlob` → `createTree(base_tree)` → `createCommit` (Conventional Commit + `Co-authored-by` trailers) → `updateRef(force: false)` → broadcast new `baseCommitSha`.
6. **Pre-Push Validation Gate:** Tier 1 linter blockers abort before `createBlob`.
7. **Branch Protection & PR Routing:** Supports `direct` commits and `pull-request` mode (`narrative/studio-batch-YYYY-MM-DD` → `main`).
8. **Granular Revert & Safe Delete:** Right-click any line, section, or file → **"Revert to GitHub Version"**; deleted files stage as `pendingDelete` with Undo until push.
9. **Line-Ending (`LF`/`CRLF`) & Indent Preservation:** Preserve each file's detected line ending on emit.
10. **Single-Publisher Mutex Lock:** Acquire `pushLock` in Yjs awareness during atomic commit.
11. **Least-Privilege Auth:** GitHub OAuth or Fine-Grained PAT (`Contents` + `Pull Requests` on target repo only), stored in memory / encrypted `sessionStorage`.
12. **Godot `.uid` / `.import` Sidecar Hygiene:** New `.dialogue` files commit without `.uid`; deleting a `.dialogue` file removes matching `.dialogue.uid` and `.dialogue.import` in the same atomic commit.

### 5. UI/UX Design System & Perceptual Whiteboard Smoothing
* **3 Eye-Comfort Themes:** **Daylight Paper** (`#F6F7F9` canvas / `#FCFCFD` cards / `#1E2430` ink), **Warm Reading Cream** (`#F5F2EB` / `#FBF9F5`), **Soft Slate Dark** (`#14171F` / `#1C202B`).
* **Semantic Pills (`9999px`):** Choice (`#F3E8FF`/`#6D28D9`), Condition (`#FEF3C7`/`#B45309`), Positive Stat/Flag (`#D1FAE5`/`#047857`), Negative Stat/Mistake (`#FFE4E6`/`#BE123C`), Portal (`#E0F2FE`/`#0369A1`).
* **Whiteboard Smoothing Physics:** Trackpad two-finger pan (`friction: 0.88`), zoom-to-pointer (`0.25x–2.0x`) with `50%` & `100%` magnetic detents, `Spacebar + Drag` pan, magnetic alignment guides, collapsible bottom-right minimap, `cubic-bezier(0.22, 1, 0.36, 1)` easing (`420ms` camera flight + halo pulse, `260ms` Script Sheet slide-over, `120ms` spline collaborator cursors, `180ms` LOD crossfade hiding dot-grid & edge pills `< 45%` zoom and scaling pills `clamp(zoom, 0.65, 1.10)` ONLY on payload wires).
* **Surfaces:** Floating `52px` Google Docs Top Bar, `240px` MiraNotes Left Drawer (pinned `Default` + custom folders), Infinite FigJam Whiteboard (+ pastel sticky notes excluded from export), `680px` Google Docs Slide-Over Script Sheet (`/` slash commands, portrait dropdown, `chars / 180` meter, **"Peek `.dialogue` Code"**), and Floating Bottom Canva Dock (`Select`, `Pan`, `Tidy Layout`, `Sticky Note`, `▶ Test Story Logic`).

---

## PART IV — PHASED IMPLEMENTATION ROADMAP (PHASES 0–5)

### Phase 0 — Repository Scaffold & Hexagonal Port Contracts (`MSS-PHASE-0`)
* **Deliverables:** Initialize Vite + React 19 + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`) + Tailwind + Radix UI + Vitest; create `src/core/ast/*` (`source-span.ts`, `folder-model.ts`, `narrative-ast.ts`, `schema-contract.ts`), `src/core/ports/*` (`dialect-driver`, `repository-driver`, `realtime-driver`, `asset-driver`), and `src/core/registry/driver-registry.ts`.
* **Exit Gate:** `npx tsc --noEmit && npm run build && npx vitest run` exits `0`; `0` driver/vendor imports in `src/core/`.

### Phase 1 — Nathan Hoad v4.2.0 CST Engine, Non-Destructive Emitter & Linter (`MSS-PHASE-1`)
* **Deliverables:** Implement `src/drivers/dialects/godot-nathan-hoad/` (`cst-parser.ts`, `cst-emitter.ts`, `dm-linter.ts`, `visualizer-n-bridge.ts`, `index.ts`) supporting all 18 edge cases, surgical span-preserving patching, and all 9 linter codes (`DM001–DM104`).
* **Exit Gate:** `npx tsc --noEmit && npx vitest run tests/godot-cst-edge-cases.test.ts` passes 100% (all 18 edge cases, byte-identical 400-line round-trip, `+1 / -1` surgical diff, all `DM001–DM104` diagnostics).

### Phase 2 — Folder Invariants, Godot API Reflector & State Simulator (`MSS-PHASE-2`)
* **Deliverables:** Implement `folder-model.ts` (`__default__` immutability, `.gitkeep` tracking, cross-folder `import` alias generation), `gdscript-reflector.ts` (`project.godot` + `.gd` AST scanner + `excludedMethods` + portrait/flag harvesting), and sandboxed 4-state `state-simulator.ts` (`NEUTRAL: 0`, `TRUE: 1`, `FALSE: -1`, `EVAL_ERROR: 2`, zero `eval`/`Function`).
* **Exit Gate:** `npx vitest run tests/folder-invariants.test.ts tests/gdscript-reflector.test.ts tests/state-simulator.test.ts` passes 100%.

### Phase 3 — Two-Way GitHub Driver & Non-Destructive Sync Engine (`MSS-PHASE-3`)
* **Deliverables:** Implement `src/core/merge/three-way-cst-merge.ts`, `src/drivers/repositories/github-octokit/` (`auth.ts`, `pull.ts`, `push.ts` with atomic Git Data API commits, `Co-authored-by`, `direct`/`pull-request` routing, `.gitkeep` lifecycle, `.uid`/`.import` cleanup, `LF`/`CRLF` preservation), and `src/drivers/assets/repo-portrait-resolver/`.
* **Exit Gate:** `npx vitest run tests/github-sync-protocols.test.ts` passes 100%.

### Phase 4 — Canva × FigJam Whiteboard, `+` Menu, Wire Drag-and-Drop & Script Sheet (`MSS-PHASE-4`)
* **Deliverables:** Implement `src/studio/` (`theme/`, `onboarding/`, `topbar/`, `sidebar/`, `whiteboard/nodes/`, `whiteboard/edges/`, `whiteboard/function-dock/`, `screenplay/` `680px` sheet with `/` slash menu, and bottom Canva dock).
* **Exit Gate:** `npx tsc --noEmit && npm run build` exits `0`; zero raw code inputs exposed; wire drag-and-drop splicing and `+` quick-insert menu verified.

### Phase 5 — Yjs Multiplayer Co-Editing, Live Simulator & Publish Modal (`MSS-PHASE-5`)
* **Deliverables:** Implement `src/drivers/realtime/yjs-partykit/` & `local-solo/` (Y.Doc binding, `y-indexeddb`, 120ms spline cursors, presence avatars, `pushLock` mutex, `baseCommitSha` broadcast), `src/studio/simulator/` (`▶ Test` drawer with live wire coloring), and `PublishModal.tsx` (Linter Gate, unified diff preview, 3-Way Conflict Resolver Card, granular Revert).
* **Exit Gate:** `npx tsc --noEmit && npm run build && npx vitest run && npx playwright test` passes 100%.

---

## PART V — ADVERSARIAL AUDIT PROTOCOLS (READ-ONLY CHECKPOINTS)

### Audit 1 — Hexagonal Modularity, Folder Invariants & API Reflection (After Phase 2)
| ID | Invariant | Verification Method | Gate |
| :--- | :--- | :--- | :--- |
| **A1** | Zero vendor/driver imports in `src/core/` | Scan `src/core/**` for `drivers/`, `@octokit`, `yjs`, `@xyflow` | Blocker |
| **A2** | Strict TS & zero `any` in `src/core/` & `src/drivers/` | `npx tsc --noEmit` + grep `: any` / `as any` | Blocker |
| **A3** | Indestructible singleton `Default` folder | Verify `__default__` rejects rename, delete, duplicate | Blocker |
| **A4** | Zero hardcoded game identifiers in core/drivers | Grep banned game-specific tokens outside `tests/` | High |
| **A5** | Destructive GDScript methods filtered out | Confirm `_`-prefixed, `reset`, `reset_run`, `clear`, `wipe`, `delete`, `erase` excluded | Blocker |
| **A6** | `static func` supported & `PROPERTY_USAGE_CATEGORY` skipped | Inspect `gdscript-reflector.ts` | Medium |
| **A7** | `StateSimulator` 100% sandboxed | Grep `eval(` and `Function(` across `src/` (must be `0`) | Blocker |
| **A8** | `StateSimulator` returns `-1` for `FALSE`, `0` for `else` | Inspect `state-simulator.ts` return codes | High |

### Audit 2 — Non-Destructive CST Engine & GitHub Sync Protocols (After Phase 3)
| ID | Protocol Requirement | Verification Method | Gate |
| :--- | :--- | :--- | :--- |
| **G1** | Untouched 400-line `.dialogue` round-trips byte-identical | SHA-256 before parse == SHA-256 after emit | Blocker |
| **G2** | 1-line edit in 400-line file yields exact `+1 / -1` diff | Line-diff counter on surgical edit fixture | Blocker |
| **G3** | Zero `# @viz_layout` or studio metadata in `.dialogue` | Grep emitted output for layout/studio comments | Blocker |
| **G4** | Path allowlist blocks writes outside `targetDialogueDir` | Attempt push targeting `project.godot` -> throws `ScopeViolationError` | Blocker |
| **G5** | `force: false` enforced on `git.updateRef` | Inspect `github-octokit/push.ts` | Blocker |
| **G6** | Upstream drift triggers 3-way CST merge before commit | Mock `remoteHead !== baseCommitSha`; verify rebase & conflict detection | High |
| **G7** | `LF` and `CRLF` preserved per file | Round-trip both `CRLF` & `LF` fixtures with zero line-ending churn | High |
| **G8** | Deleting `.dialogue` removes matching `.uid` & `.import` | Assert atomic Git tree deletes sidecars when present | High |
| **G9** | Empty custom folder writes `.gitkeep`; first file removes it | Assert tree entries across create-empty -> add-file | Medium |
| **G10** | Tier 1 blockers (`DM001–DM005`) abort before `createBlob` | Trigger `DM001`; assert `0` Octokit write calls | Blocker |
| **G11** | All 18 Nathan Hoad edge cases pass | `npx vitest run tests/godot-cst-edge-cases.test.ts` | Blocker |
| **G12** | Auth tokens never stored in plaintext `localStorage` | Inspect `github-octokit/auth.ts` | High |

### Audit 3 — Whiteboard UX, Optical Smoothing & Multiplayer CRDT (After Phase 5)
| ID | Requirement | Verification Method | Gate |
| :--- | :--- | :--- | :--- |
| **U1** | Zero raw GDScript editor exposed by default | Inspect all canvas & sheet inputs | High |
| **U2** | Right-edge `+` quick-insert menu works on every dialogue box | Verify all 5 insertions (`Line`, `Choice`, `If/Else`, `Function`, `Jump`) | Blocker |
| **U3** | Dragging reflected function pill onto wire splices `do ...` | Verify `A -> Func -> B` on drop and `A -> B` on drag-off | Blocker |
| **U4** | Edge pills render ONLY on payload wires (zero `NEXT` noise) | Count visible pills vs. payload edges | High |
| **U5** | Edge pills hide `< 0.45x` zoom & scale `clamp(zoom, 0.65, 1.10)` | Measure at `0.35x`, `1.0x`, `1.5x` | High |
| **U6** | Zero pill/card overlaps at `1.0x` after `Tidy Layout` | Bounding-box overlap check on 25+ node graph | High |
| **U7** | Dot-grid fades `< 45%` zoom; 3 eye-comfort themes clean | Switch Daylight / Warm Cream / Soft Slate Dark | Medium |
| **U8** | Pinned `Default` folder has zero Rename/Delete controls | Inspect MiraNotes sidebar menu | Blocker |
| **U9** | `680px` Script Sheet `/` menu & portrait guardrails | Confirm invalid portrait (`Parent + Happy`) disabled with tooltip | High |
| **U10** | Yjs 2-tab co-editing merges concurrent edits + spline cursors | Simultaneous 2-tab section edit test | Blocker |
| **U11** | `pushLock` mutex prevents dual simultaneous pushes | Trigger Publish in Tab A & B concurrently | Blocker |
| **U12** | Live Simulator colors TRUE (`emerald`), FALSE (`rose`), NEUTRAL (`slate`) | Slide stat across gate threshold; verify live colors | High |

---

## PART VI — MANDATORY BUG TEST SUITES (SUITES 1–4)

### Suite 1 — 18 Nathan Hoad Edge Cases & Linter (`tests/godot-cst-edge-cases.test.ts`)
* `T-CST-01`: Byte-identical SHA-256 round-trip on untouched torture fixture containing all 18 constructs.
* `T-CST-02`: Edit 1 dialogue line in 400-line file → exact `+1 / -1` line diff.
* `T-CST-03`: `Parent: Look at the clock: 7:30 PM!` parses `speaker: "Parent"`.
* `T-CST-04`: `[#sfx:audio:door_slam]` parses `key: "sfx"`, `value: "audio:door_slam"`.
* `T-CST-05`: `[wait=0.5]` and `[shake rate=20]` stay inside `text`, NOT `tags[]`.
* `T-CST-06`: `%2` / `%1` produces 2 `RANDOM_WEIGHT` edges (`67%` / `33%`) wired to actual outcomes (zero orphans, zero bogus `END`).
* `T-CST-07`: `if / elif` without `else` emits implicit `FALLTHROUGH`; explicit `else` has `conditionExpr === ""`.
* `T-CST-08`: Intra-file loop `=> start` sets `isBackEdge === true` and keeps `~ start` at rank `0`.
* `T-CST-09`: Inserting 10 lines in `~ section_1` does NOT change Semantic UIDs in `~ section_2`.
* `T-CST-10`: Linter emits `DM001–DM005` as `ERROR` and `DM101–DM104` (including `~ title` fallthrough) as `WARNING`.

### Suite 2 — Folders, API Reflection & Simulator (`tests/folder-invariants.test.ts`, `gdscript-reflector.test.ts`, `state-simulator.test.ts`)
* `T-DIR-01..03`: `__default__` exists at init (`slug: ""`, `isImmutable: true`); `renameFolder` & `deleteFolder` throw `ImmutableFolderError`.
* `T-DIR-04..05`: No custom folders → root `targetDialogueDir/<File>.dialogue`; `WEEK 1..5 DIALOGUE` → `targetDialogueDir/WEEK N DIALOGUE/<File>.dialogue`.
* `T-DIR-06..08`: Deleting custom folder with `"move-to-default"` preserves all files; duplicate filenames across folders auto-inject `import ... as alias`; illegal OS chars sanitize cleanly.
* `T-API-01..05`: Parses `project.godot` `state_autoload_shortcuts`; exposes public & `static func` + `##` doc-comments while filtering `_ready`, `reset`, `reset_run`; disables empty portrait folders (`Parent/Happy`); harvests global flag keys.
* `T-SIM-01..04`: False gate returns `-1`; true gate returns `1`; `else` returns `0`; hostile `window.alert(1)` returns `2 (EVAL_ERROR)` with zero side effects.

### Suite 3 — GitHub Non-Destructive Sync (`tests/github-sync-protocols.test.ts`)
* `T-GIT-01..02`: Fast-path multi-file atomic commit (`createBlob` → `createTree` → `createCommit` with `Co-authored-by` → `updateRef(force: false)`).
* `T-GIT-03..05`: Upstream drift on different file auto-rebases silently; same file/different `~ title` merges cleanly; exact same line collision pauses push and returns `MergeConflict`.
* `T-GIT-06..09`: `CRLF` preserved; empty custom folder commits `.gitkeep`; first `.dialogue` removes `.gitkeep`; deleting `.dialogue` removes matching `.dialogue.uid` and `.dialogue.import`.
* `T-GIT-10..12`: Write outside `targetDialogueDir` throws `ScopeViolationError`; `DM001` aborts before `createBlob`; `pull-request` mode creates/updates `narrative/studio-batch-YYYY-MM-DD` PR.

### Suite 4 — Whiteboard UX & Yjs Multiplayer (`tests/whiteboard-and-collab.spec.ts`)
* `T-UX-01..03`: Right-edge `+` spawns connected `DialogueLineNode` (alternating speaker), `ChoiceHubNode` (2 options with `+`), and `ConditionNode` (strictly reflected vars/getters + `IF`/`ELSE`).
* `T-UX-04..05`: Dragging reflected `+1 Jas` onto wire splices `do jas(1)` (`A -> Func -> B`); dragging off heals `A -> B`.
* `T-UX-06..10`: Zoom LOD hides dot-grid & pills `< 0.45x` with `0` overlaps at `1.0x`; `680px` sheet `/` menu & portrait guardrail work; sticky notes excluded from `.dialogue` output; right-click `Revert to GitHub Version` restores exact `span.rawText`; all 3 themes switch cleanly.
* `T-CRDT-01..05`: 2-tab simultaneous edits converge `< 300ms`; spline cursors render smoothly; `pushLock` disables peer Publish button during active push; `baseCommitSha` broadcasts on completion; offline edits persist via `y-indexeddb` and sync on reconnect.