# Master Script Studio — Folder & Dialogue Tree Architecture

**Document ID:** `SPEC-MSS-DIR-006`  
**Core Mission:** Allow writers to organize their narrative into custom folders (e.g., `WEEK 1 DIALOGUE` through `WEEK 5 DIALOGUE`, or `ACT 1` / `CHAPTER 1`), where each folder houses its own whiteboard Dialogue Tree canvas and multiple Nathan Hoad `.dialogue` files—while guaranteeing that **one sole Default Folder (`Default`) always exists as an immutable, indestructible root workspace** when no custom folders are used, and **every active folder syncs cleanly upstream to GitHub**.

---

## 1. Core Folder & Hierarchy Rules

1. **Two-Tier Structural Hierarchy (Folders → `.dialogue` Files → Dialogue Tree):**
   * **Tier 1 — Script Folder (`ScriptFolder`):** A logical & physical container (e.g., `WEEK 1 DIALOGUE`, `WEEK 2 DIALOGUE`, …, `WEEK 5 DIALOGUE`, or `Default`) representing an Act, Week, Route, or Chapter.
   * **Tier 2 — Dialogue Resource File (`ScriptFile`):** Standard Nathan Hoad `.dialogue` files inside that folder (e.g., `Jas_PSP.dialogue`, `Gab_Diary.dialogue`, `Dinner_Opening.dialogue`).
   * **Tier 3 — Dialogue Tree Canvas:** Each folder opens as a dedicated **Whiteboard Board** displaying all `.dialogue` files inside that folder, their `~ title` hubs, internal branches, and **cross-folder portal pills** (`=> WEEK 2 DIALOGUE/Jas_iPod/start`).
2. **The Sole Immutable & Indestructible Default Folder (`Default`):**
   * Every initialized workspace contains **exactly one** system-managed root folder (`id: "__default__"`, display label: `Default` / `General Dialogue`).
   * **Immutability & Indestructibility Contract:**
     * Cannot be deleted, trashed, or archived (`deletable: false`).
     * Cannot be renamed or have its system ID altered (`immutable: true`).
     * Cannot be duplicated (`singleton: true` — there is only ever **one** Default folder per repository).
   * **Zero-Folder Fallback Behavior:**
     * If writers create **no custom folders** (or delete all custom folders), every `.dialogue` file resides in `Default` and pushes directly into the repository's base `targetDialogueDir` (e.g., `Resources/Dialogue Scripts/*.dialogue`) with zero extra subdirectory nesting[cite: 2].
     * Once custom folders like `WEEK 1 DIALOGUE` are created, writers can keep global/shared scripts (like `Shared_Endings.dialogue`) in `Default` while organizing episodic scripts inside their respective Week folders.
3. **1:1 GitHub Directory Mirroring (Everything Pushes Upstream):**
   * Every folder created in the studio maps directly to a real subdirectory inside `schema.github.targetDialogueDir` on GitHub—and every folder pulled from GitHub hydrates back into a studio folder on initialization.

---

## 2. GitHub Repository Directory Mapping

### Case A: No Custom Folders Used (Default Folder Only)
When writers work purely inside the indestructible `Default` folder, files compile directly to the base target directory configured in `ProjectSchema` (matching existing Godot projects out of the box)[cite: 2]:

```text
Resources/Dialogue Scripts/                 <-- Maps to [Default] (Immutable Root)
├── Dinner_Intro.dialogue
├── Gab_Diary.dialogue
└── Jas_PSP.dialogue