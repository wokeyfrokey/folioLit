# Changelog

All notable changes to FolioLit (Master Script Studio) are documented here.
Versions follow semantic release numbering; GitHub is the source of truth for
issue threads.

## v1.5.1 — Flagship Bugfix Release (2026-12-18)

A writer-paper-cut release: every item below was field-reported friction in the
authoring loop, plus the GitHub sync clarity work that makes publishing safe to
trust.

### Fixed — BBCode authoring
- **Tag visibility toggle.** A new eye button under the Sparkles BBCode trigger
  hides tags per line via `stripBBCode()` for display only — the raw BBCode in
  the script is structurally untouchable while hidden, and clicking (or
  Enter/Space focus) restores the raw textarea with the caret in place. The
  active `hasBBCode` indicator dot keeps rendering while hidden so you never
  lose track of what is styled.
- **No more stacked tags.** Re-clicking **B** (or any style tag) on an already
  wrapped selection unwraps it instead of producing `[b][b][b]…[/b][/b][/b]`.
  Parameterized tags (`[color=…]`, `[font_size=…]`, `[url=…]`) update their
  attribute in place via the positional-attribute model.
- **Preview selection survives.** Highlighting words inside the
  RichTextPreviewPopover no longer drops the textarea selection when a
  toolbar button is clicked (mousedown ownership is kept by the editor).

### Added — Sticky notes that live with the script (`.folionote`)
- Writer sticky notes now persist to a per-script sidecar,
  `<script>.folionote`, beside its `.dialogue` file: pretty 2-space JSON with
  note text, canvas coordinates, colors and timestamps — nothing is ever
  emitted into the `.dialogue` source (CST emitter verified note-free).
- Corrupt or malformed sidecars fall back safely; serialization is
  deterministic so pushes stay diff-clean.
- Script rename/delete lifecycle syncs the sidecar (renamed with
  `scriptRef` updated, or deleted with its script — including remote
  cleanup); note activity appears in the Unpublished Changes popover, and
  push/pull round-trips notes through the GitHub driver.
- The sidebar hides raw sidecar files behind a per-script note-count badge.

### Added — Forgiving drag-and-drop for Game Functions
- Dragging a ƒ pill from the Game Functions dock now magnetically snaps to the
  nearest insertion slot: transition wire hit-bands widen from 24 px to 56 px
  **only while a pill drag is active**, dialogue card dividers grow invisible
  ±12 px bands, and the gap between two cards accepts drops within a 96 px
  magnetic reach — with single-closest-target hysteresis so the indicator
  never strobes between adjacent slots.
- Feedback is one razor-sharp glowing hairline plus a "ƒ insert here" pill,
  visible only during the drag; the canvas is pixel-identical at rest.
- Drops route through the existing beat-mutation pipeline, so undo/redo,
  live diff and `.dialogue` emission behave exactly as before.

### Added — Connector legibility & jump-edge routing polish
- Every wire now ends in a direction arrowhead that adopts its live colour, and
  corner bends on step/corridor routes round adaptively to the shortest leg.
- `=>` jump wires read at a glance: a muted portal-blue dashed stroke that
  brightens with a soft glow on hover, and hovered/selected wires (with their
  labels) lift above sibling lines.
- Jump wires route through **reserved outer channels**: the trunk is placed
  clear of every card between source and target (never skimming or running
  behind neighbouring nodes), parallel trunks are staggered ≥40px so they never
  visually merge, and label pills keep ≥28px clearance from both horizontal
  runs — far enough from the target handle to never crowd it.
- Edge label pills get an opaque surface (kind tint composited onto the card
  colour) so the underlying wire can never bleed through the text.

### Added — GitHub sync clarity & confidence
- **Pull Activity Console** and the same drawer reused as a **Push Activity
  Console** inside the publish flow: every line maps to a real GitHub API
  milestone (no fake progress), with honest indeterminate phases, a11y log
  announcements and reduced-motion support.
- Branch pill with explicit branch list, protected-`main` guidance, guarded
  branch switching (re-pull + per-file history reset) and Merge & Pull that
  keeps unpublished drafts.
- Sidebar file management: inline rename (validated: extension enforced, path
  characters and same-folder duplicates rejected), always-warn delete
  confirmations with exact impact counts for files and folders, undoable
  pending deletes, and header **+ New File / + New Folder** quick-create.

### Infrastructure
- Per-file undo/redo stacks (`useScriptHistory`) reset cleanly across
  branch switches; stale-conflict detection reconciles published baselines
  including sidecar re-sync after a push.

## v1.0.0
- Initial release of Master Script Studio: whiteboard authoring for Godot
  Dialogue Manager `.dialogue` scripts, CST editor core, dialect/driver
  architecture, GitHub Octokit sync, diff/split views and sandbox mode.
