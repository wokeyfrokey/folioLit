# Changelog

All notable changes to FolioLit (Master Script Studio) are documented here.
Versions follow semantic release numbering; GitHub is the source of truth for
issue threads.

## v3.2.2 — Stability & Reliability Release (2026-12-31)

### Fixed — Week Flow Story Map Rendering
- **Detached map wires.** Map socket handles now resolve edge anchors on their exact
  visible dot (10px layout box) while keeping the 32px desktop / 44px touch hit area on
  a transparent `::before` halo, so wires dock onto every dot with zero gap.
- **Backward-looping wires.** Loop-back edges are drawn as clean below-the-tracks
  dashed curves that start and end exactly on their handles and never cut through card
  bodies; the Week Template starter layout is re-seeded strictly left-to-right
  (`Week Start → Gab/Jas Done → Not done / Week Done` on the 16px grid) so gate hubs
  sit left of their consumers.
- **Crescent left borders & mismatched card shapes.** Milestone cards use a uniform
  `12px` radius / `1.5px` border / `10×14px` padding with a 3px inner accent bar
  (replacing the pinched `border-left: 4px` crescents); the `Not done` hub is a dashed
  rounded card and rollup labels use muted ink tokens.
- **Labeled Week Flow palette.** Every palette row leads with a distinct icon and label
  and its `+` button carries a unique accessible name (`Add <label> to map`).

### Added — Refresh-Safe Local Draft Persistence
- **IndexedDB autosave (`src/core/workspace-draft.ts`, `src/drivers/storage/workspace-draft-db.ts`, `src/studio/useWorkspaceDraftPersistence.ts`).**
  Uncommitted workspace edits (scripts, notes, cast, tags, maps, formulas + the clean
  HEAD baseline) autosave after a 600ms debounce into `foliolit_workspace_drafts`, keyed
  per `owner/repo::branch` (`local-sandbox` offline). `Ctrl/Cmd+S` flushes immediately;
  tab hide / `pagehide` flush pending writes; a refresh restores the exact unpublished
  diff with a non-blocking toast. Autosave is suspended while a scope's hydration read
  is pending, and corrupt / blocked / quota-exceeded storage degrades cleanly.
- **Atomic "Discard all changes / Revert to HEAD" (`ChangesPopover`).**
  Two-step confirmation (`Discard all changes` → `Revert all to HEAD`) restores every
  tracked `.dialogue`, folder, `.folionote`, `characters.foliocast`, `*.foliomap`, and
  `thought_formulas.folioformula` from the synced baseline, clears all undo/redo stacks
  (Redo cannot resurrect discarded edits), re-selects a surviving script/map, and
  deletes the branch's saved draft. Drafts are also removed on successful push, clean
  pull, undo-to-clean, and confirmed Discard & Switch.

### Added — Reliability Suite
- **`tests/e2e/workspace-draft-recovery.spec.ts`** — DR-01 refresh preserves
  uncommitted dialogue + Story Map draft, DR-02 atomic revert with Redo immunity and
  draft deletion, DR-03 Week Template anchors non-overlapping, palette uniquely
  labeled, zero overflow at 1440/390.
- **`tests/workspace-draft.test.ts`** — pure draft model: scope keys, validation,
  dirty comparison, snapshot isolation, atomic revert invariants.
- **Production-bundle smoke check** — the reliability and Thought Connections
  (React #185) specs verified against the minified `dist/` build via `vite preview`.

## v3.2.1 — Final Stability Release (2026-12-30)

### Fixed — Thought Connections Canvas Crash (React #185)
- **Assigning a word to Slot A or Slot B no longer crashes the studio.**
  Pick/click/drop into a mix card's slot previously triggered an endless React Flow
  `setNodes` oscillation (`Maximum update depth exceeded`, React #185, thrown inside
  `<StoreUpdater>`): the RF `select` change landed in local node state while the
  derived graph rebuilt its `selected` flags from a stale id array, so the sync effect
  overwrote the store selection and `SelectionListener` reported the previous ids
  again, forever. Node/edge `select` changes are now applied to
  `selectedNodeIds` / `selectedEdgeIds` in the same batch as React Flow's local node
  state (`onNodesChangeWithSelection` / `onEdgesChangeWithSelection` in
  `ThoughtConnectionsWorkspace.tsx`), and the `SelectionListener` reconciliation uses
  order-insensitive `sameIdSet`. The derived graph selection and the React Flow store
  can no longer be one render out of sync.

### Added — Recovery & Guard Rails
- **`FormulaErrorBoundary` (`src/studio/recipes/FormulaErrorBoundary.tsx`).** Local
  class error boundary around the Thought Connections workspace that shows the exact
  error message with a **Recover / Reset View** action (remounts the workspace) instead
  of white-screening the whole studio shell.
- **`TIER_STYLE` fallback (`src/studio/recipes/FormulaNodes.tsx`).** Unexpected/stale
  tier values on a mix card fall back to the Draft badge style rather than
  dereferencing an undefined style entry.

### Tests
- **Slot guard-rail unit tests (`tests/thought-formulas.test.ts`).** Partial slots
  (`slotA`-only, `slotB`-only, blank values) across `deriveTier`, `canonicalizeSlots`,
  `lintThoughtFormulas`, `emitAllTresFiles`, `evaluateThoughtPair` and the Sugiyama
  adapter; all four mix pairings (`thought+thought`, `thought+category`,
  `category+thought` canonicalisation, `category+category`) with draft rows
  interleaved; `FormulaErrorBoundary` state normalisation.
- **Live E2E (`tests/e2e/thought-connections-slot.spec.ts`).** TC-01 Slot A first +
  drag-drop, TC-02 Slot B first + drag-drop, TC-03 Tier-2 live canonical swap
  (`#Category` into Slot A → `Thought` into Slot B reorders both pills and flips the
  badge to `T2 · Hybrid`) and `×` clear back to Draft — all asserting zero
  console/page errors.

## v3.2.0 — Thought Connections, 1:1 Godot Benchmark & Consolidated Mobile Studio (2026-12-30)

### Added — Thought Connections Word-Mixing Engine & Godot 4.7 `.tres` Emitter
- **Git-tracked JSON sidecar (`thought_formulas.folioformula`, `schema_version: 1`).**
  Stored deterministically at the repo root and hidden from the `.dialogue` script
  list, with non-destructive parse-error guards so malformed JSON never overwrites
  data on push.
- **Pure domain engine (`src/core/thought-formulas.ts`).** Implements `{ kind, value }`
  slot pills, canonical slot ordering, Tier 1/2/3/Draft derivation, explicit
  in-tier priority reordering, cross-question ID/tag rename cascades, shadowing and
  coverage analysis, `MISSING_START_TITLE` / `REPLY_SUMMARY_BBCODE_BRACKETS` /
  `THOUGHT_TAG_NAME_COLLISION` linting, and deterministic Godot 4.7 `format=3`
  `.tres` emission preserving existing `uid://` headers and safely pruning only
  FolioLit-generated files.
- **3-column Sugiyama authoring workspace (`src/studio/recipes/`).** Question
  Anchor → Mix Cards → Dialogue Branch Portals with floating sidecar notes,
  collapsible/resizable Words & Categories table, shared viewport-aware
  `SlotPillPicker`, `.tres` Preview & Export Settings drawer, and isolated
  undo/redo history (`useThoughtFormulasHistory`).

### Added — Playable 1:1 Godot Gameplay Benchmark Simulator
- **Exact runtime replica (`src/core/thought-simulator.ts`,
  `ThoughtBenchmarkSimulator.tsx`).** Shares `compileQuestionReferenceTiers`
  verbatim with the `.tres` emitter and mirrors `ThoughtsBubble`,
  `ThoughtUIManager`, `ThoughtSystemManager`, and `QuestionReference` — including
  chip conservation, `left_input` / `right_input` drop/tap/right-click return,
  `EventBus.hovered_thought` telemetry, `Patched (Symmetric)` vs.
  `Legacy (Left=ID, Right=Tag)` Tier 2 toggle, execution trace, N×N Pair Coverage
  Matrix, and direct Play Reply Branch integration with `SimulatorDrawer`.

### Changed — Consolidated 2-Tier Workspace UI & Smartphone/Tablet Ergonomics
- **Single-row TopBar (`Script | Map | Thoughts`).** Moved contextual Script layout
  modes (`Diagram | Split | Debug` desktop, `Diagram | Split` tablet) into a
  floating frosted sub-mode pill (in-flow strip in `Debug`), collapsed secondary
  utilities (`Features & Guide`, `Refresh API`, `Copy Writer Invite Link`,
  `Disconnect Repository`, plus compact `Theme` / `Debug`) into the `⋯` overflow
  menu, and preserved the `Sandbox Mode (Local Only)` indicator.
- **Mutually-exclusive overlay coordinator (`StudioOverlayProvider`).** Routes
  mobile and tablet drawers/sheets through a single `activeOverlay` state so
  opening the Left Sidebar, Words Bank, Simulator, Linter, Changes, Branch, or
  Functions sheet automatically dismisses any sibling.
- **Chrome-aware `BottomSheet` system (`dockBetweenChrome`).** Workspace tool
  sheets dock cleanly between the 48px mobile TopBar and 56px 5-slot thumb bar
  (`Script | Map | Thoughts` + contextual actions), keeping navigation tappable
  in 1 tap, while modals/pickers cover the full viewport.
- **Smartphone Vertical Recipe Stack & 1-tap touch parity.** Thought Connections
  opens in a grouped `T1` / `T2` / `T3` / `Draft` Vertical Recipe Stack on
  `< 768px` with a 1-tap `Graph` toggle; sidebar expanded to 4 segmented mobile
  tabs (`Files | Cast | Thoughts | Maps`) with touch-visible `⋯` action sheets;
  and every drag/hover/right-click workflow has a `≥ 44px` tap equivalent
  (`DialogueBranchPickerSheet`, `SlotPillPicker` sheet, tap-to-return benchmark
  chips, Map `+ Add` / `Tools` sheets, floating Undo/Redo pill, `Open ↗` teleport).

### Included since v3.1.0
- Full Story Map (`.foliomap`) graph-editing tools, multi-edge parallel offsets,
  Cut Connection mode (`X`), copy/paste/duplicate, isolated map undo/redo, and
  hardening pass (`c0ec918`).
- Team-readiness hardening, touch UX, and smart dialogue folder auto-detection
  (`ce870bf`).

## v3.1.0 — Canvas Performance & Authoring UX (2026-12-19)

### Performance — Canvas pan/zoom (measured, not guessed)
- A scripted CDP performance probe (production build, real space+drag pan and
  ctrl+wheel zoom) classified the gesture cost before anything was changed:
  panning ran at ~30fps and was **42.8% scripting**, not React Flow internals.
  Two viewport subscriptions were the culprits.
- **Edges no longer re-render per frame.** `TransitionEdge` subscribed to the
  whole viewport just to decide label-pill fade-out and counter-scaling — so
  every visible wire rebuilt its SVG path, hit-band and drop plumbing on every
  pan/zoom tick. The label now lives in a dedicated memoized pill layer that
  subscribes to only the zoom factor: a pure pan re-renders nothing, and a
  zoom re-renders a two-div label portal instead of the whole edge.
- **The canvas brain no longer re-renders per frame.** The viewport hook in
  `WhiteboardCanvas` fed exactly two leaves (the zoom widget and the dot-grid
  fade gate); both now subscribe to the zoom slice themselves, so camera
  ticks touch ~40px of chrome instead of the ~2,800-line canvas component.
- **Gesture paint relief.** While the camera moves, frosted glass overlays
  drop their `backdrop-filter` blur (re-blurring the moving canvas behind
  them every frame was the dominant paint cost), and infinite ambient
  animations (socket beacons, active-wire dash flow, drop glow) pause until
  the gesture settles ~140ms later. Zero React state involved — an
  imperative class on the canvas host.
- **Scoped layout recalculations.** `contain: layout style` on flow nodes
  keeps style/layout recalculation inside the edited card (paint containment
  deliberately not used: perimeter sockets must stay visible past card
  edges).
- Measured result (identical headless probe, before → after): pan median
  frame 33.3ms → 16.7ms, pan scripting time −71%, zoom scripting −65%, and
  zoom gestures now complete with **zero** frames over 20ms (was ~19% of
  frames stuttering).

### Added — Story Map authoring ergonomics (`.foliomap`)
- **Sidebar drops land where you point.** Portal drops convert screen
  coordinates through React Flow's `screenToFlowPosition` (raw wrapper pixels
  ignored pan/zoom before, so cards landed elsewhere), center the card under
  the cursor, snap onto the dot grid (16px) and step aside (`+28,+28`) while a
  card already sits there — drops can no longer stack into one pile.
- **Drag feedback.** Dragging a script/folder over the map now paints an
  accent dashed drop outline with a "Drop to place a portal here" caption and
  a proper `copy` OS cursor. Only FolioLit payloads trigger it; unrelated
  drags are ignored.
- **Visible connection sockets.** Note and portal cards show left/right edge
  dots (accent circle, card-bg ring, brightens and swells on hover) — the map
  reused the whiteboard's invisible 32px handle hit zones, so nothing invited
  wiring before. Connections use Loose mode: drag from either side of any
  card to any other, and duplicate A↔B wires collapse instead of stacking.
- **Readable portal cards.** The name no longer double-prints its extension:
  `Intro.dialogue` renders as `Intro` plus a muted `.dialogue` badge, clips
  with a clean ellipsis and carries the full name as a tooltip. Cards widened
  to 240px with roomier padding.

### Changed — Dialogue card UX
- **Speaker dropdown affordance.** The floating 9px triangle became a proper
  26px-tall chevron button (lucide `ChevronDown`) tucked against the name:
  muted at rest, sharpens on hover/focus, highlights while the menu is open,
  with a visible focus ring — a far bigger click target, while the speaker
  field itself stays freely typeable.
- **Eye toggle is now a 3-state BBCode cycle.** The card's BBCode button
  cycles **raw → rendered → stripped**: raw edits the tags, rendered previews
  them LIVE inside the card using the exact same segment renderer + CSS
  keyframes as the sparkles popover (bold, shake, tornado, fade… all animate
  on-card), and stripped shows naked text. Rendered and stripped are strictly
  read-only — click, focus or Enter returns to the raw textarea auto-focused,
  and no preview text ever enters the commit path, so script tags stay
  structurally untouchable while previewing. The sparkles indicator dot
  remains lit in every state, and reduced-motion users get the same views
  without character animation.

## v3.0.0 — Narrative Architecture View (2026-12-19)

### Added — Character Speaker Constants (`.foliocast`)
- **Workspace cast.** Recurring speakers are now first-class constants stored
  in `characters.foliocast` at the dialogue root — pulled, edited, diffed,
  published and rebased like scripts, but never merged into any `.dialogue`
  text (scripts still carry plain `Name:` strings).
- **Sidebar Characters section.** Collapsible list with counts, inline rename
  (with an honest "also update N dialogue lines?" prompt — the bulk rewrite is
  undoable per file), validated create, and always-confirm delete that warns
  how many lines still use the name.
- **Speaker combobox on every dialogue row.** The datalist is gone: a ▾ menu
  lists cast entries first (with color dots), one-off names under
  *In this script*, and a `+ Add new character…` flow that registers into the
  cast and selects it in one step. Free-typing a speaker still works.
- **Sync clarity.** Cast edits surface in the Changes popover, the
  "N unpublished changes" badge and the push plan; speaker picks keep flowing
  through the existing beat-mutation pipeline, so undo, diff and CST emit are
  untouched.

### Changed — Top bar layout (single row, grouped clusters)
- **No more wrapping.** The bar is one non-wrapping row at ≥640px: fixed 32px
  control heights, `whitespace-nowrap` on every pill/button, and the repo title
  truncates (`min-w-0 truncate`) so long slugs can never push Push onto a
  second line.
- **Conceptual clusters with hairline dividers.** Left: identity + branch/status
  pills + Pull/Push sync pair (Refresh API moved out of the commit loop to the
  right-side utilities next to *Guide*). Center: joined Undo/Redo segmented
  group + view-mode control. Right: Guide, Refresh, Theme/Accent pair, and the
  Invite/Disconnect session pair.
- **Compact labels, full meaning kept.** Visible text shortened (`↓ Pull`,
  `↑ Push N`, `★ Guide`, `🔗 Invite`); complete phrasing stays in aria-labels
  and tooltips ("Push 1 file to main", "Copy Writer Invite Link", …). Long
  forms re-appear at ≥1280px. The status pill now reads `N unpublished` and
  shows the change-scope sentence in its tooltip.
- **Mobile ergonomics preserved.** Below `sm` the bar wraps gracefully and
  every visible control grows to ≥40×40px touch targets (UX-08); all
  `data-testid`s, handlers, popovers and dropdown behavior unchanged.

### Changed — Canvas performance
- **Identity caches, not stale snapshots.** An experiment feeding the
  whole-workspace diff/lint index from a `useDeferredValue` project snapshot
  was tried and reverted: change-highlight chips feed the exact boxes the
  layout engine measures, so a one-commit-lagging index produced phantom card
  overlaps after Rearranger (MN-03). The keystroke path is still protected by
  the existing 160 ms inline-edit debounce.
- **Node/edge identity cache.** Fixed a latent rebuild loop where a
  `.folionote` pending on *any* inactive file forced a full React Flow graph
  rebuild (~every 200 ms), re-rendering every card. Cards for the active file
  are now built once per state signature and reused, with cross-file edits
  pinned to the correct file's mutators.
- **Off-screen paint culling evaluated & rejected.** `content-visibility: auto`
  on `.react-flow__node` was trialed and reverted: culled subtrees lose their
  layout boxes, so clicking a below-fold card's controls becomes impossible
  (hit-test falls through to the canvas pane). Interaction integrity wins over
  paint time; the identity cache and deferred index deliver the keystroke-path
  savings DOM-safe.

### Added — Narrative Architecture View (`.foliomap`)
- **Story maps.** A new **Map** view mode hosts a macro planning canvas backed
  by `story.foliomap` (seeded automatically on first entry; create more —
  e.g. per act — from the sidebar's Story Maps section). Freeform notes plus
  *portal* cards that reference `.dialogue` files and folders **by path only**:
  no script prose is duplicated, so `.dialogue` exports and diffing are
  provably untouched (FM-13).
- **Teleport navigation.** Double-click a file portal to jump straight into
  that script's beat canvas; double-click a folder portal to reveal and pulse
  the folder in the sidebar. Stale references degrade to a `missing` warning
  badge and an inert double-click instead of crashing.
- **Rename/delete safety net.** Script renames cascade into every map (folder
  renames cascade `old/** → new/**` preserving child labels); deletions prune
  the portals *and* their connected edges across all maps, not just the open
  one.
- **GitHub sync.** Maps travel as whole deterministic JSON blobs: pulled on
  connect/branch-switch/pull, listed in the Changes popover as synthetic
  entries, upsert/delete planned by the same push planner, baselines rebased
  after publish — and a last-writer-wins pull guard mirrors the cast's
  "don't clobber unpublished map edits".
- **Feeds.** Drag scripts or folders from the sidebar to drop portals;
  double-click edges to label connections (`leads into`, `mirrors`, …);
  `+ Note` for instant planning sticky notes.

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
