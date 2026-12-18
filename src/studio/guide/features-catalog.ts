/**
 * Interactive Features & Guide catalog.
 *
 * PURE static data — it has no imports at all (no core, driver, react-flow, or
 * realtime deps). Browsing this page never touches the CST/AST and never persists
 * to any web storage; "explored" progress lives only in React component state for
 * the session. Every item is standalone (no scripted Next/Prev ordering).
 *
 * Each entry documents one shipped folioLit capability or one Nathan Hoad
 * Dialogue Manager v4.2.0 syntax construct.
 */

export type FeatureCategoryId =
  | "canvas"
  | "authoring"
  | "interleaved"
  | "safety"
  | "inspection"
  | "godot";

export interface FeatureCategory {
  id: FeatureCategoryId;
  label: string;
}

export interface BeforeAfter {
  before: string;
  after: string;
}

export interface FeatureItem {
  id: string;
  category: FeatureCategoryId;
  title: string;
  /** Short pill shown on the row (e.g. the DM construct or "v4.2.0"). */
  badge?: string;
  /** Keyboard combo rendered as a keycap. */
  shortcut?: string;
  summary: string;
  howToTry: string;
  /** Copyable `.dialogue` / GDScript snippet. */
  syntaxExample?: string;
  /** Mini before → after diff preview. */
  beforeAfter?: BeforeAfter;
  /** Optional affordance that acts on the live workspace (e.g. focus a node). */
  actionLabel?: string;
}

export const FEATURE_CATEGORIES: readonly FeatureCategory[] = [
  { id: "canvas", label: "Canvas & Navigation" },
  { id: "authoring", label: "Dialogue & Branch Authoring" },
  { id: "interleaved", label: "Interleaved Functions & Comments" },
  { id: "safety", label: "Safe Refactoring & History" },
  { id: "inspection", label: "Inspection, Diffs & GitHub Sync" },
  { id: "godot", label: "Nathan Hoad DM (v4.2.0) Syntax" },
] as const;

export const FEATURES: readonly FeatureItem[] = [
  /* ------------------------------------------------- Canvas & Navigation */
  {
    id: "movable-nodes",
    category: "canvas",
    title: "Movable Nodes & Rearranger (Tidy Layout)",
    summary:
      "Drag any card to reposition it, or run Tidy Layout to re-flow the whole graph into a clean left-to-right tree.",
    howToTry:
      "Grab a card and drop it wherever you like, then press the Tidy Layout button to snap everything back into an ordered, zero-overlap arrangement.",
  },
  {
    id: "select-lasso",
    category: "canvas",
    title: "Select · Box / Lasso",
    badge: "V cycles mode",
    shortcut: "V",
    summary:
      "Select multiple beats with a rubber-box or a freehand lasso. Press V to toggle between the two selection shapes.",
    howToTry:
      "Press V to switch Box ↔ Lasso, then drag on empty canvas to marquee-select nodes. Hold H to pan the viewport.",
  },
  {
    id: "zen-focus",
    category: "canvas",
    title: "Zen Focus Mode",
    badge: "chrome off",
    shortcut: "Ctrl+\\",
    summary:
      "Slides every panel, rail and dock off-screen so only the conversation remains, with a small return pill to bring the chrome back.",
    howToTry:
      "Press Ctrl+\\ (Cmd+\\ on macOS) to hide the chrome, then click the return pill (or press the shortcut again) to restore it.",
  },
  {
    id: "tactile-sockets",
    category: "canvas",
    title: "Tactile Sockets",
    badge: "32 × 32px",
    summary:
      "Connection points have generous 32×32px hitboxes that wiggle on hover, pulse when a wire snaps in, and shake to reject an invalid drop.",
    howToTry:
      "Hover any node's connector to feel the wiggle, drag a wire onto a valid socket to see the snap-pulse, and onto an invalid one for the reject shake.",
  },
  {
    id: "toc",
    category: "canvas",
    title: "Table of Contents",
    summary:
      "A scrollable outline of every section and beat. Clicking an entry teleports the viewport straight to that node.",
    howToTry:
      "Open the TOC rail on the left and click any section or line to fly the canvas to it.",
  },

  /* --------------------------------------- Dialogue & Branch Authoring */
  {
    id: "quick-insert",
    category: "authoring",
    title: "Quick-Insert (+) & Empty-Space Wire Drop",
    summary:
      "The + handles on every node open a create menu for the next beat; dropping a wire into empty space spawns a new beat at the drop point.",
    howToTry:
      "Click a node's + handle to insert a dialogue/choice/condition/END, or drag a wire out and release it on empty canvas.",
  },
  {
    id: "next-line-extender",
    category: "authoring",
    title: "Bottom '+ next line' Extender",
    summary:
      "Consecutive dialogue lines collapse into one tall, multi-row card. The + at the card's bottom appends a new line that inherits the last speaker.",
    howToTry:
      "Click the + next line control on a dialogue card; a fresh row stacks beneath and stays grouped into the same card.",
  },
  {
    id: "cursor-split",
    category: "authoring",
    title: "Cursor-Split a line",
    badge: "✂ at caret",
    shortcut: "Shift+Enter",
    summary:
      "Splits a single dialogue line into two independent beats exactly at the text cursor, on the nearest grapheme boundary.",
    howToTry:
      "Place the caret mid-sentence and press Shift+Enter (or click the ✂ control) to break the line in two.",
    syntaxExample: "Jas: Dusted off the record, and the needle dropped.",
  },
  {
    id: "card-split-merge",
    category: "authoring",
    title: "Card Split & Merge",
    badge: "✂ / merge",
    summary:
      "Split a multi-row card at any `-------` divider into two cards, or merge two adjacent cards back into one. Undo restores the prior grouping.",
    howToTry:
      "Use the Split Here pill on a card's internal divider to fork it, and Merge on a split boundary to fold rows back together.",
  },
  {
    id: "game-functions-rail",
    category: "authoring",
    title: "Game Functions Rail",
    badge: "do · set · emit",
    summary:
      "The GAME FUNCTIONS tray lists reflected `do` / `set` / `emit` calls from your Godot project. Drag one onto a wire or a card divider to insert it.",
    howToTry:
      "Open the Game Functions dock, drag a function pill onto a node's socket or onto a dialogue card's `-------` divider.",
  },

  /* ------------------------------- Interleaved Functions & Comments */
  {
    id: "interleaved-functions",
    category: "interleaved",
    badge: "v4.2.0",
    title: "do / set / emit between lines",
    summary:
      "A function statement dropped between two consecutive dialogue lines auto-splits the card into Line A → FunctionNode → Line B, so calls interleave cleanly with prose.",
    howToTry:
      "Drag a GAME FUNCTION onto a `-------` divider inside a card, or write it between two lines, and the card re-splits around the call.",
    syntaxExample: [
      "~ start",
      "\tJas: Dusted off the record.",
      "\tdo StoryState.add_tokens(1)",
      "\tJas: Let's play.",
    ].join("\n"),
  },
  {
    id: "interleaved-comments",
    category: "interleaved",
    badge: "v4.2.0",
    title: "# comments between lines",
    summary:
      "`#` author notes between dialogue lines are preserved verbatim as trivia nodes — never dropped or reordered — and deleting the note re-merges the surrounding lines back into one card.",
    howToTry:
      "Add a `# writer note` line between two dialogue beats; it stays in the source on round-trip. Remove it and the two lines regroup.",
    syntaxExample: [
      "~ start",
      "\tJas: Dusted off the record.",
      "\t# remember: this is the calm before the storm",
      "\tJas: Let's play.",
    ].join("\n"),
  },

  /* --------------------------------------- Safe Refactoring & History */
  {
    id: "safe-splice-deletion",
    category: "safety",
    title: "Safe Splice Deletion",
    summary:
      "Deleting a middle beat re-wires its neighbours so A → B → C becomes A → C; the protected `~ start` section can never be deleted out from under you.",
    howToTry:
      "Select an interior beat and delete it — the flow stitches the neighbours together. Try deleting `~ start` to see the guard refuse.",
  },
  {
    id: "ephemeral-staging",
    category: "safety",
    title: "Ephemeral Staged Nodes (Detach)",
    summary:
      "Detach a beat to park it on the staging shelf. Staged nodes live only in memory, never appear in the emitted `.dialogue`, and can be promoted back into the graph.",
    howToTry:
      "Detach a node to the staging area, confirm your draft is unchanged, then drag it back onto a socket to rewire it in.",
  },
  {
    id: "dangling-portal-fix",
    category: "safety",
    title: "Dangling Portal Quick-Fix",
    summary:
      "A `=> target` jump pointing at a missing section is flagged, with a one-click Create ~<target> fix and an unreachable-section info pill.",
    howToTry:
      "Add a jump to a non-existent title; the diagnostic offers Create ~<target> to generate the section in place.",
    syntaxExample: "=> welcome",
  },
  {
    id: "undo-redo",
    category: "safety",
    title: "20-Step Per-File Undo / Redo",
    badge: "per file",
    shortcut: "Ctrl+Z",
    summary:
      "Each file keeps its own coalesced history of up to 20 steps. Undo and Redo walk only the active file's stack.",
    howToTry:
      "Make a few edits, then press Ctrl+Z (Cmd+Z) to step back and Ctrl+Shift+Z (or Ctrl+Y) to step forward.",
  },

  /* ------------------------ Inspection, Diffs & GitHub Sync */
  {
    id: "view-modes",
    category: "inspection",
    title: "Diagram · Split · Debug Views",
    summary:
      "Switch between the node canvas (Diagram), side-by-side (Split), and the raw diff/debug inspector, with high-contrast green/red diff tokens.",
    howToTry:
      "Use the Diagram | Split | Debug toggle in the top bar; edit a line and watch the diff highlight adds and deletes.",
  },
  {
    id: "status-pill-toasts",
    category: "inspection",
    title: "Status Pill & Change Toasts",
    summary:
      "The branch status pill shows `branch · N edited`; every change raises a toast that can teleport you to the affected node, across files.",
    howToTry:
      "Edit any beat and click the resulting toast to jump to it; open the status pill to review the whole change set.",
  },
  {
    id: "folders",
    category: "inspection",
    title: "Folders & Immutable Default Root",
    summary:
      "Organise scripts into folders (e.g. `WEEK 1..5 DIALOGUE`). The `Default` root is immutable and repo `.gitkeep` placeholders are handled.",
    howToTry:
      "Create a folder, drag files into it, and confirm the Default root cannot be renamed or removed.",
  },
  {
    id: "cookie-publish",
    category: "inspection",
    title: "HttpOnly Cookie OAuth & Publish",
    summary:
      "Sign in through an HttpOnly worker-sealed cookie (no token ever reaches the browser), then publish: direct push, new branch, or pull request, with a 409 conflict guard.",
    howToTry:
      "Connect a repo, edit something, open Publish, and choose push vs. branch/PR. A stale base surfaces a 409 rebase prompt.",
  },

  /* ------------------------- Nathan Hoad Dialogue Manager v4.2.0 syntax */
  {
    id: "dm-titles",
    category: "godot",
    title: "Section Titles",
    badge: "~",
    summary:
      "Each block starts with a `~ title` line; `~ start` is the entry section.",
    howToTry: "Add a new section and reference it with a jump.",
    syntaxExample: "~ start",
  },
  {
    id: "dm-speakers",
    category: "godot",
    title: "Speakers & Narration",
    badge: "Name: / bare",
    summary:
      "`Name: text` sets the speaker; a line with no `Name:` is narrator dialogue.",
    howToTry: "Mix a speaker line and a bare narration line in one section.",
    syntaxExample: ["Jas: Dusted off the record.", "The lights dimmed."].join(
      "\n"
    ),
  },
  {
    id: "dm-choices",
    category: "godot",
    title: "Choices & [if …] guards",
    badge: "- / [if]",
    summary:
      "Options start with `-`; a trailing `[if expr]` shows the option only when the expression is true.",
    howToTry: "Add a choice hub and gate one option with a condition.",
    syntaxExample: [
      "- [if StoryState.tokens > 0] Spend a token",
      "- Walk away",
    ].join("\n"),
  },
  {
    id: "dm-if",
    category: "godot",
    title: "if / elif / else",
    badge: "condition",
    summary:
      "Branches the conversation on an inline expression with a dashed ELSE fallthrough.",
    howToTry: "Drop a condition node and add an if/elif/else chain.",
    syntaxExample: [
      "if StoryState.flag_met == true:",
      "\tJas: The flag is lit.",
      "else:",
      "\tJas: Nothing yet.",
    ].join("\n"),
  },
  {
    id: "dm-weighted",
    category: "godot",
    title: "Weighted Random (%)",
    badge: "% / %3",
    summary:
      "Lines prefixed `%` are picked at random; `%n` weights that option n×.",
    howToTry: "Add several % variants and vary the weights.",
    syntaxExample: [
      "% Jas: One.",
      "%3 Jas: Three times as likely.",
    ].join("\n"),
  },
  {
    id: "dm-tags",
    category: "godot",
    title: "[#key:val] tags vs. BBCode",
    badge: "[#]",
    summary:
      "`[#key:value]` inline tags carry structured data; plain BBCode and `[wait]` / `[speed]` / `[next=auto]` are formatting directives.",
    howToTry: "Attach a `[#id:42]` tag and a `[wait 1.0]` directive to one line.",
    syntaxExample: "Jas [#id:42] [wait 1.0]: Careful now.",
  },
  {
    id: "dm-static-id",
    category: "godot",
    title: "Static [ID: …]",
    badge: "[ID]",
    summary:
      "A trailing `[ID:…]` pins a stable, human-readable id to a line for localisation keys.",
    howToTry: "Give a line a fixed ID and confirm it survives edits.",
    syntaxExample: "Jas: Fixed line. [ID:scene1_jas_1]",
  },
  {
    id: "dm-escapes",
    category: "godot",
    title: "Escapes",
    badge: "\\: \\- \\[ \\#",
    summary:
      "Backslash escapes stop a character from being parsed as syntax: `\\:`, `\\-`, `\\[`, `\\#`.",
    howToTry: "Write a line that must begin with `-` or contain a literal `[`.",
    syntaxExample: "narrator: \\- dash at the start, \\[bracket\\] literal.",
  },
  {
    id: "dm-end",
    category: "godot",
    title: "=> END and => END!",
    badge: "=> END",
    summary:
      "`=> END` ends the conversation; `=> END!` is a hard stop that never falls through.",
    howToTry: "Close a section with `=> END`, or use the DM103 quick-fix to add one.",
    syntaxExample: "=> END!",
  },
  {
    id: "dm-import",
    category: "godot",
    title: "import … as alias",
    badge: "import",
    summary:
      "`import \"res://…\" as alias` pulls in another dialogue file so you can jump across it as `alias/title`.",
    howToTry: "Jump to a title in another file; folioLit auto-injects the import header.",
    syntaxExample: 'import "res://dialogue/combat.dialogue" as combat',
  },
  {
    id: "dm-raw-block",
    category: "godot",
    title: "Raw blocks (while / match / …)",
    badge: "raw_block",
    summary:
      "Unrecognised GDScript constructs (`while`, `match`, `func`, …) are preserved verbatim as raw blocks so exotic logic survives round-trips.",
    howToTry: "Add a `while` loop inside a section and confirm it round-trips byte-for-byte.",
    syntaxExample: [
      "while StoryState.tokens > 0:",
      "\tdo StoryState.spend_token()",
    ].join("\n"),
  },
  {
    id: "bbcode-preview",
    category: "godot",
    title: "RichTextLabel BBCode Preview & Toolbar",
    badge: "BBCode",
    summary:
      "A sparkles button on every dialogue line opens a floating preview card: a live animation of the line as Godot's RichTextLabel would render it, plus zero hand-typing mini-tabs (Style, Animate, Layout) that wrap the selected word — or the whole line if nothing is selected — in valid Godot 4 BBCode. Covers the built-in effects wave, tornado, shake, fade, rainbow and pulse (with live per-tag parameter sliders) alongside color, font size, background/outline colour, monospace, link and left/center/right/fill/indent layout tags. Edits flow through the same dialogue mutation as typing, so the `.dialogue` output, live diff and Ctrl+Z all update instantly, and `[wait=…]`, `[do …]` and `[#tag]` Dialogue Manager syntax is never touched. Continuous motion is suppressed under `prefers-reduced-motion`.",
    howToTry:
      "Open the sparkles button on a line, highlight a word (or select nothing to target the whole line), then click Wave / Shake / Color in the Animate and Style tabs and drag the amp / freq sliders to tune the tag in place.",
    syntaxExample:
      "Jas: [shake rate=20 level=5]Careful[/shake] — the [wave amp=50 freq=5]lantern[/wave] is [color=#ff5555]going out[/color]. [wait=0.5]",
  },
  {
    id: "bbcode-clip-tip",
    category: "godot",
    title: "BBCode effects can clip in Godot",
    badge: "tip",
    summary:
      "Position-shifting effects (wave, tornado, shake) move glyphs outside the label's box. In Godot either turn off the RichTextLabel's Clip Contents or add margins / line breaks so the animated characters are not sliced off. folioLit's preview is only an approximation for authoring.",
    howToTry:
      "Preview an animated line in folioLit, then confirm the effect's travel fits your RichTextLabel margins before shipping.",
    syntaxExample:
      "[wave amp=50 freq=5]Bobbing text needs vertical margin[/wave]",
  },
  {
    id: "narrative-architecture-map",
    category: "authoring",
    title: "Narrative Architecture View",
    badge: ".foliomap",
    summary:
      "The Map view is a macro planning canvas stored in `story.foliomap` (add more via the sidebar's Story Maps section). It holds freeform notes plus portal cards that reference `.dialogue` files and folders BY PATH ONLY — no script prose is ever copied into the map, so exports stay untouched. Double-click a file portal to teleport into that script, or a folder portal to reveal it in the sidebar. Renaming or deleting a script/folder rewires every map's portals automatically; anything a map still points at that has vanished shows a `missing` badge instead of breaking. Maps sync through GitHub like the cast: tracked in the changes badge, pushed as whole tiny JSON files.",
    howToTry:
      "Click Map in the toolbar, hit + Note, then drag a script from the left sidebar onto the canvas and double-click the portal you dropped.",
  },
  {
    id: "character-cast",
    category: "authoring",
    title: "Character Speaker Constants",
    badge: ".foliocast",
    summary:
      "Recurring speakers are workspace-wide constants stored in `characters.foliocast` next to your scripts (visible to Git, never merged into `.dialogue` text). The sidebar's Characters section adds, renames — optionally rewriting every dialogue line, undoable per file — and deletes entries with an honest usage warning. Every dialogue row's speaker combobox lists the cast first, then one-off names used in the current script, plus an inline `+ Add new character…` action. Cast edits surface in the changes badge, popover and push plan like any other draft.",
    howToTry:
      "Open Characters in the sidebar, add yourself, then pick the name from a dialogue row's speaker dropdown and watch the unpublished badge count the cast file alongside the script.",
  },
  {
    id: "sticky-notes-sidecar",
    category: "authoring",
    title: "Sticky Notes Save to a Sidecar",
    badge: ".folionote",
    summary:
      "Sticky notes pinned around a script persist to a `<script>.folionote` sidecar file beside the `.dialogue` — deterministic JSON, tracked in Git, and folded into Pull/Push diffing. Notes never leak into the exported script: the `.dialogue` emitter ignores them entirely, and renaming or deleting a script carries its sidecar along.",
    howToTry:
      "Drop a sticky note near a section, push, and confirm GitHub shows a `.folionote` file while the `.dialogue` stays note-free.",
  },
] as const;

export const FEATURE_TOTAL = FEATURES.length;
