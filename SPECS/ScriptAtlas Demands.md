# Master Script Studio — Tech Stack, Writer UX & Two-Way GitHub Push Specification

**Target Ecosystem:** Nathan Hoad’s Dialogue Manager (`v4.2+`) × VisualizerN (Godot 4)  
**Core Goal:** Let narrative writers initialize directly from a GitHub repository, co-edit branching dialogue in real time like Google Docs without touching GDScript or Git CLI, and push clean batched `.dialogue` files back upstream into the target Godot folder.

---

## 1. Recommended Tech Stack (Zero-Friction & Modular)

| Layer | Technology | Why It Fits This Workflow |
| :--- | :--- | :--- |
| **Frontend Framework** | **React 19 + TypeScript + Vite** | Fast static SPA deployable for free on Vercel, Netlify, or GitHub Pages; strict TypeScript keeps the `.dialogue` parser/compiler 100% deterministic. |
| **UI & Styling** | **Tailwind CSS + Radix UI (or shadcn/ui)** | Accessible command menus (`/`), popovers, keyboard shortcuts, and clean screenplay typography without fighting CSS bloat. |
| **Dialogue Tree & Flow Canvas** | **React Flow (`@xyflow/react`)** | Renders the macro dialogue tree (files, `~ title` hubs, conditional branches, and `=>` jumps) alongside a focused linear screenplay drawer for rapid writing. |
| **Real-Time Co-Editing (CRDT)** | **Yjs (`yjs` + `y-indexeddb` + `y-partykit`)** | True Google Docs–style conflict-free multiplayer editing across multiple writers, live cursor presence, and automatic offline persistence in IndexedDB. |
| **GitHub Two-Way Sync** | **Octokit (`@octokit/rest`)** | Pure browser-based GitHub API client capable of reading repository trees, parsing `.dialogue` files, and pushing multi-file atomic commits or Pull Requests. |
| **Local State & Validation** | **Zustand + Zod** | Lightweight UI state management (`Zustand`) and runtime validation (`Zod`) for imported `visualizer_n_schema.json` project configs. |

---

## 2. Seamless Writer Interaction Mechanics (Zero-Code UX)

To make sure writers never have to memorize GDScript syntax (`do gab(1)`, `has("...")`), tab indentation rules, or valid portrait folders, the editor is built around **five writer-first interactions**:

### 2.1 Hybrid "Dialogue Tree + Screenplay Beat" View
* **Left / Macro Pane (Dialogue Tree):** Visualizes every `.dialogue` file in the target folder, its `~ title` sections, choice forks, and cross-file `=> File/title` jumps—mirroring `VisualizerN` so writers immediately understand the logic of the game.
* **Center / Writing Pane (Linear Screenplay Beats):** Clicking any `~ title` section opens a clean, distraction-free vertical script editor where writers type naturally instead of dragging tiny boxes for 300 lines of dialogue.

### 2.2 Slash Commands (`/`) & Keyboard-First Flow
Writers never touch raw syntax; typing `/` or pressing hotkeys inserts structured visual blocks:
* **`Enter`** → Creates the next dialogue line automatically alternating or keeping the active speaker.
* **`/choice` (or `Tab`)** → Inserts a player choice option (`- Option text`) with nested consequence pills and follow-up lines.
* **`/gate`** → Opens a plain-English visual condition builder:
  `If [Gabriel Trust (gab_tokens)] [is at least (>=)] [3] ➔ Jump to [Gab_Secret_W3 / start]`
* **`/do` (Consequence Pill)** → Inserts a clickable badge (`+1 Gab`, `-1 Jas`, `Remember Choice: jas_heard_w1`, `Mark Mistake`) underneath a choice or line.

### 2.3 Guardrailed Dropdowns & Live Portrait Preview
* **Portrait-Aware Expression Picker:** Reads `allowedExpressions` from `ProjectSchema` (e.g., `Parent` disables `Happy` automatically because that folder doesn't exist in Godot), displaying a thumbnail preview of the speaker's portrait right beside the line.
* **Global Flag Autocomplete:** Scans all flags across every `.dialogue` file in the repository so writers pick `"jas_heard_w1"` from a searchable dropdown instead of accidentally typing `"jas_heard_week1"`.
* **Live Line-Length Meter:** Subtle character counter (`138 / 180`) turns amber when a line approaches the Godot textbox overflow limit[cite: 1, 2].

### 2.4 Google Docs–Style Real-Time Co-Editing (Yjs Room)
* **Shared Room per Repo/Branch:** Opening `owner/repo` on branch `narrative/live` connects writers to a shared `Y.Doc` room.
* **Conflict-Free Concurrent Edits:** Writer A can edit `Jas_PSP_W1.dialogue` while Writer B edits `Gab_Diary_W1.dialogue`—or both can edit different `~ title` sections inside the same file simultaneously—with zero merge conflicts.
* **Live Presence Indicators:** Colored writer avatars in the top bar and inline node badges (`"Alaine is editing ~ section_2"`) show where teammates are working in real time.

### 2.5 Built-In Interactive Logic Tester (Mini Simulator)
* Writers can open a **Test Logic** drawer with sliders for stats (`gab_tokens`, `jas_tokens`) and checkboxes for flags to step through their script and verify which `if` gates unlock before pushing to GitHub.

---

## 3. Seamless GitHub Repository Initialization & Upstream Push

### 3.1 One-Time Onboarding & Auth (`github-sync/auth.ts`)
1. **Simple Login:** Writers authenticate either via **GitHub OAuth** (1-click "Sign in with GitHub") or by pasting a **Fine-Grained Personal Access Token** scoped strictly to `Contents: Read & Write` on the game repo.
2. **Project Auto-Detection:** User enters `owner/repo` (or picks from a dropdown of their repos). The app automatically scans for:
   * `Resources/Dialogue Scripts/*.dialogue` (or custom configured folder)[cite: 1].
   * Optional `visualizer_n_schema.json` (exported from `VisualizerN` in Godot) to auto-configure characters, stats, flags, and portrait rules.

### 3.2 Step 1: Initial Pull & Tree Hydration (`initFromRepo`)
```text
GitHub (`Resources/Dialogue Scripts/*.dialogue`)
  ──► Fetch file tree & raw text via Octokit (`git.getTree`)
  ──► Parse each `.dialogue` file via `parser.ts` into AST
  ──► Seed shared `Y.Doc` Dialogue Tree + store `baseCommitSha`