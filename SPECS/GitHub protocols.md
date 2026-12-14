# Master Script Studio — GitHub Source-of-Truth & Non-Destructive Sync Protocols

**Document ID:** `SPEC-MSS-GIT-005`  
**Core Axiom:** **GitHub is the supreme single source of truth.** The Web App’s Dialogue Tree is a temporary, collaborative authoring workspace—never a destructive overwrite engine.  
**Non-Destructive Guarantee:** If a writer adds 1 choice, edits 2 dialogue lines, or deletes 1 beat in a 400-line `.dialogue` file, **the remaining 397 lines—including formatting, comments, untouched branches, and hand-written GDScript constructs—stay 100% byte-for-byte intact** when merged upstream.

---

## 1. The 8 Core GitHub & Non-Destructive Authoring Protocols

### Protocol 1: GitHub-First Hydration & Ephemeral Workspace Lifecycle
* **Rule:** The Web App never maintains a permanent shadow database that outranks GitHub.
* **Lifecycle:**
  1. **Pull / Hydrate (`INIT`):** On session start (or manual `Sync from GitHub`), the app fetches the exact file tree at `origin/<targetBranch>` and records the immutable `baseCommitSha` + per-file `baseBlobSha`.
  2. **Ephemeral Working State:** All edits live inside an ephemeral CRDT session (`Y.Doc` + local IndexedDB crash-recovery cache) stamped with `baseCommitSha`.
  3. **Commit & Flush (`PUSH`):** Once an upstream push succeeds, the new `HEAD` commit SHA becomes the new `baseCommitSha`, and dirty flags clear immediately. If a writer closes the tab without pushing, their unpushed patch stays queued locally until they publish or discard it.

---

### Protocol 2: Concrete Syntax Tree (CST) & Span-Preserving Patch Engine (Non-Destructive Edits)
To prevent whole-file rewrites (which create noisy Git diffs and risk stripping hand-written `.dialogue` syntax), the parser/compiler operates as a **Lossless CST (Concrete Syntax Tree) with Byte/Line Span Tracking**:

1. **Every Parsed Node Records Its Exact Source Span:**
   ```ts
   export interface SourceSpan {
     startLine: number;       // 0-indexed line in original GitHub blob
     endLine: number;         // Inclusive end line
     rawText: string;         // Exact verbatim substring from GitHub (including \t and trailing spaces)
     dirty: boolean;          // false until a writer explicitly mutates, adds, or deletes this node
   }