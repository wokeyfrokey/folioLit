# Master Script Studio — Critical Engineering Blind Spots & DeepSeek Guardrails

**Document ID:** `SPEC-MSS-BLINDSPOTS-009`  
**Audience:** DeepSeek / OpenCode Implementation Agents  
**Purpose:** Document the **12 real-world browser, GitHub API, Godot 4.7, Yjs CRDT, and React Flow v12 traps** not covered in high-level specs—so the agent avoids silent runtime failures, corrupted UTF-8 scripts, CRDT duplication bugs, and API hallucinations.

---

## 1. Godot 4.7 `*uid://` Autoload Resolution Trap (`gdscript-reflector.ts`)

* **The Blind Spot:** In Godot 4.4–4.7+, `[autoload]` entries in `project.godot` are frequently stored as `StoryState="*uid://<uid_string>"` rather than `*res://Scripts/Autoloads/story_state.gd`[cite: 5]. If `GodotRepoReflector` only parses `*res://` paths, API reflection will fail silently on modern Godot repos.
* **Mandatory Fix:**
  1. When `[autoload]` contains `*uid://<id>`, scan the GitHub tree for all `*.gd.uid` files.
  2. Match the `uid://<id>` string inside the `.gd.uid` file to resolve the exact `.gd` file path (stripping `.uid`).
  3. Support **both** `*res://...` and `*uid://...` seamlessly.

---

## 2. Filenames With Spaces, Apostrophes & Parentheses (`cst-emitter.ts`)

* **The Blind Spot:** Real-world Godot `.dialogue` files often have human names like `Gab's Old Diary (Week1).dialogue` or `Jas's PSP(Week1).dialogue`[cite: 2, 3]. Emitting `=> Gab's Old Diary (Week1)/start` is **invalid Nathan Hoad syntax** and breaks compilation.
* **Mandatory Fix:**
  * Whenever a cross-file jump target filename contains spaces, apostrophes, parentheses, or collides across folders (`WEEK 1 DIALOGUE` vs `WEEK 2 DIALOGUE`), automatically emit an `import` header at the top of the source file with a sanitized `snake_case` alias:
    ```dialogue
    import "res://Resources/Dialogue Scripts/WEEK 1 DIALOGUE/Gab's Old Diary (Week1).dialogue" as gab_s_old_diary_w1
    ```
    and compile the jump as `=> gab_s_old_diary_w1/start`.

---

## 3. Inline Mutations (`[do ...]`) vs. Standalone `do` & `[#tags]`

* **The Blind Spot:** Nathan Hoad’s `DialogueManager` supports inline mid-sentence mutations (`Parent: Fine. [do gab(-1)] Leave it there.`) alongside `[wait=0.5]`, `[speed=0.8]`, `[next=auto]`, and Godot BBCode.
* **Mandatory Fix:**
  * `cst-parser.ts` must ONLY extract `[#...]` tokens into `tags[]`.
  * Preserve inline `[do ...]`, `[set ...]`, `[wait=...]`, `[speed=...]`, `[next=...]`, and BBCode verbatim inside `DialogueLineNode.text`—never strip or misclassify them as presentation tags.

---

## 4. Browser CORS & GitHub OAuth Secret Trap (`github-octokit/auth.ts`)

* **The Blind Spot:** A pure static Vite SPA **cannot** exchange a GitHub OAuth `code` for an access token directly in the browser—`https://github.com/login/oauth/access_token` blocks browser CORS, and embedding `client_secret` in frontend JS leaks credentials.
* **Mandatory Fix:**
  * Ship **Fine-Grained Personal Access Token (PAT)** login as the primary zero-backend auth method (`api.github.com` fully supports browser CORS with PATs).
  * If OAuth is enabled later, route the code exchange strictly through an external serverless endpoint (e.g., PartyKit HTTP handler or Cloudflare Worker)—never place `client_secret` in Vite `import.meta.env`.

---

## 5. GitHub Base64 UTF-8 Corruption (`atob()` Bug)

* **The Blind Spot:** `octokit.rest.git.getBlob()` returns base64 strings containing embedded `\n` line breaks. Calling JavaScript's `atob()` corrupts multi-byte UTF-8 characters (em-dashes `—`, curly quotes `’`, accented letters, and non-English dialogue).
* **Mandatory Fix:**
  * Always decode GitHub blobs with `Uint8Array` + `new TextDecoder("utf-8")`:
    ```ts
    export function decodeGitHubBase64(b64: string): string {
      const clean = b64.replace(/\s/g, "");
      const binary = atob(clean);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      return new TextDecoder("utf-8").decode(bytes);
    }
    ```
  * On push, pass `encoding: "utf-8"` directly to `octokit.rest.git.createBlob()` so multi-byte characters never corrupt.

---

## 6. GitHub Secondary Rate Limits & Portrait Bandwidth Flooding

* **The Blind Spot:** Firing `Promise.all()` over 30 `.dialogue` files + 100 portrait `.png`s triggers GitHub's secondary abuse rate limit (`403` / `429`), locking writers out of the repo.
* **Mandatory Fix:**
  1. Use **one** `git.getTree({ recursive: "true" })` call to discover the entire repo structure.
  2. Cache every fetched blob in IndexedDB keyed by `blobSha`—never re-fetch unchanged files.
  3. Cap concurrent GitHub blob fetches with a semaphore queue (`MAX_CONCURRENT = 6`).
  4. Lazy-load portrait images only when a speaker/expression is actually visible in the viewport or Script Sheet.

---

## 7. Yjs Simultaneous First-Hydration Duplication Bug (`yjs-partykit/`)

* **The Blind Spot:** If Writer A and Writer B open the same uninitialized repo room at the same moment and both push parsed `.dialogue` files into `Y.Doc`, every folder, file, and node duplicates 2× inside the CRDT.
* **Mandatory Fix:**
  * Always `await provider.synced` (or IndexedDB `whenSynced`) before checking `yDoc.getMap("meta").get("hydratedCommitSha")`.
  * Wrap initial hydration inside a single `yDoc.transact(() => { ... }, "system:hydrate")` that checks `if (meta.get("hydratedCommitSha")) return;` at the start of the transaction.
  * Store folders and files in `Y.Map` keyed by deterministic IDs (`folderId`, `filePath`) rather than `Y.Array.push()` so even concurrent hydrations are idempotent.

---

## 8. Multiplayer Undo/Redo (`Y.UndoManager`) vs. Local State

* **The Blind Spot:** Using Zustand undo/redo in a multiplayer room causes Writer A pressing `Ctrl+Z` to undo **Writer B’s** dialogue edits.
* **Mandatory Fix:**
  * Tag every local mutation with a unique `LOCAL_ORIGIN` symbol (`yDoc.transact(..., LOCAL_ORIGIN)`).
  * Bind `Ctrl/Cmd + Z` and `Ctrl/Cmd + Shift + Z` strictly to `new Y.UndoManager(yAstRoot, { trackedOrigins: new Set([LOCAL_ORIGIN]) })` so undo/redo affects **only** the local writer's own edits.

---

## 9. React Flow v12 API Traps & Smooth Wire Drop-Zones

* **The Blind Spot:** Agents frequently mix deprecated React Flow v11 APIs (`project()`, `reactflow` package name) with v12 (`@xyflow/react`), define `nodeTypes`/`edgeTypes` inside component render (causing full node remounts on every keystroke), or leave `2px` SVG edge paths impossible to drop function pills onto.
* **Mandatory Fix:**
  1. Import strictly from `@xyflow/react` (v12). Use `screenToFlowPosition()` (never `project()`).
  2. Declare `nodeTypes` and `edgeTypes` as module-level constants outside React components, and wrap every custom node/edge in `React.memo`.
  3. Render an invisible **`24px`-wide hit-target `<path stroke="transparent" strokeWidth={24} />`** over every Bezier edge whenever a writer drags a function pill from the Function Dock, highlighting the wire with a soft teal glow on hover.

---

## 10. Writer Paste Hygiene (Google Docs / Word Artifacts)

* **The Blind Spot:** Writers regularly draft in Google Docs or Word and paste into the Script Sheet—bringing non-breaking spaces (`\u00A0`), Windows `\r\n` inside single lines, or leading `- `, `~ `, `=> `, `# ` characters that silently turn dialogue prose into Nathan Hoad choices or comments.
* **Mandatory Fix:**
  * Normalize `\u00A0` → standard space on paste.
  * In `cst-emitter.ts`, automatically escape leading `- `, `~ `, `=> `, `# ` inside `DialogueLineNode.text` when compiling dirty lines so prose can never break `.dialogue` grammar.

---

## 11. React 19 StrictMode Double-Mount & Tab Unload Safety

* **The Blind Spot:** React 19 `StrictMode` mounts → unmounts → remounts every `useEffect` in dev. Uncleaned Yjs observers or keyboard listeners cause **duplicate node insertions** when clicking `+` or pressing `Enter`.
* **Mandatory Fix:**
  * Every `yDoc.on()`, `awareness.on()`, and `window.addEventListener()` MUST return an exact cleanup function in `useEffect`.
  * Register a `beforeunload` warning whenever `unsyncedFileCount > 0` so writers are alerted before closing a tab with unpushed GitHub edits (while `y-indexeddb` silently preserves drafts as a safety net).

---

## 12. Strict Anti-Fake-Mock & Offline Sandbox Rule

* **The Blind Spot:** When testing without a GitHub token, AI agents often silently stub Octokit calls with fake success responses in production code.
* **Mandatory Fix:**
  * **Never** silently fake GitHub pushes inside `github-octokit/`.
  * Instead, provide an explicit **"Try Offline Sandbox"** button in the Onboarding Modal that activates `LocalSoloRealtimeDriver` + an in-memory `SandboxRepositoryDriver` pre-loaded with a realistic sample multi-folder Godot project (`Default` + `WEEK 1 DIALOGUE` + sample `story_state.gd`)—clearly badged `Sandbox Mode (Local Only)` in the top bar so writers and QA can test every whiteboard, `+` menu, wire drag-and-drop, and simulator feature immediately without a GitHub token.