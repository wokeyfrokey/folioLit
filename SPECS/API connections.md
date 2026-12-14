# Master Script Studio — Godot Repository API Reflection & Writer Action Palette Spec

**Document ID:** `SPEC-MSS-API-008`  
**Core Axiom:** **The Godot repository’s GDScript code is the immutable source of truth.** Scriptwriters **cannot** write, edit, or invent game logic functions from the web app—they can **only** compose dialogue and wire existing, programmer-authored game functions (`do ...`) and state queries (`if ...`) discovered directly from the repository.  
**Signature UX:** Every discovered game function and variable appears automatically in two zero-friction places:
1. **The Drag-and-Drop Function Dock** (drop any function pill directly onto a wire between two connected dialogue boxes).
2. **The Right-Edge `+` Quick-Insert Button** on every dialogue box (`Next Dialogue Line`, `Player Choice Branch`, `If / Else Condition Gate`, or `Game Function Call`).

---

## 1. Strict Code-vs-Script Separation Guardrail

| Capability | Programmers (Godot Repo `.gd` / `project.godot`) | Scriptwriters (Web App Dialogue Studio) |
| :--- | :--- | :--- |
| **Define new game functions & variables** | **Allowed** (authoritative owner in `StoryState` / autoloads) | **Strictly Forbidden** (no raw code editor, no custom function typing) |
| **Modify function signatures or game logic** | **Allowed** (pushed via Git) | **Strictly Forbidden** (all `do` / `if` inputs are strictly bound to reflected repo symbols) |
| **Invoke existing game functions (`do ...`)** | Exposes public methods via `state_autoload_shortcuts` | **Allowed** via drag-and-drop pills & `+` menu (with typed argument dropdowns) |
| **Branch on existing state (`if` / `elif` / `else`)** | Exposes public `var`s & `-> bool` getters | **Allowed** via visual condition builder (`[Stat/Flag] [>=] [Value]`) |
| **Write & branch dialogue text / choices** | Consumes compiled `.dialogue` files | **Full Authoring Ownership** |

---

## 2. How the Web App Reads & Reflects the Godot Repository (`GodotRepoReflector`)

When the web app initializes from GitHub (or pulls upstream updates), `GodotRepoReflector` scans the repository tree and extracts the **Godot Game API Contract** in four deterministic steps:

### Step 1: Locate Registered State Autoloads (`project.godot`)
1. Fetches `project.godot` from the GitHub repository root.
2. Parses the `[dialogue_manager]` section for `dialogue_manager/runtime/state_autoload_shortcuts=PackedStringArray("StoryState")` (as well as fallback `[autoload]` singletons configured in `ProjectSchema`).
3. Resolves each singleton name (`StoryState`) to its exact `.gd` script path under `[autoload]` (e.g., `StoryState="*res://Scripts/Autoloads/story_state.gd"`), stripping the leading `*` singleton prefix[cite: 1].

### Step 2: Parse Public Functions & Properties from `.gd` Files (Zero Godot Runtime Required)
`GdScriptAstScanner` parses the target `.gd` files directly from GitHub text:
* **Public Functions (`func <name>(<params>) -> <return_type>:`):**
  * Automatically ignores private/lifecycle methods (`_ready`, `_init`, `_process`, `_physics_process`, `_input`, or any method prefixed with `_`)[cite: 1].
  * Excludes internal lifecycle methods configured in `excludedMethods` (e.g., `reset_run`, `reset`, `clear`) so writers cannot reset playthrough state mid-dialogue[cite: 1].
  * Extracts parameter names, type hints (`String`, `int`, `float`, `bool`), default arguments, and `##` doc-comments above `func` to render writer tooltips.
* **Public State Variables (`var <name>: <type> = <default>`):**
  * Captures typed state variables (`gab_tokens: int`, `jas_tokens: int`, `mistakes: Array[String]`, `flags: Dictionary`) for the `If / Else` condition builder and live simulator sliders[cite: 1, 2].

### Step 3: Harvest Project-Wide Vocabulary & Asset Rules
* **Existing Flag & Event Key Registry:** Scans all `.dialogue` files across `Default` and custom folders (`WEEK 1..5 DIALOGUE`) for string literals passed into `String`-keyed functions (`set_flag("jas_heard_w1")`, `record_mistake("jas_psp_lectured")`) so writers get an instant searchable dropdown of existing keys[cite: 1, 2].
* **Character Portrait & Tag Discovery:** Scans portrait folders (`Graphics/Stage Graphics/Character Portraits/<Speaker>/<Expression>/`) in the GitHub tree to auto-enable valid expressions per speaker and disable missing/empty folders (e.g., `Parent + Happy`)[cite: 1, 3, 6].

### Step 4: Automatic Classification into Typed Writer Palette Controls

| Reflected GDScript Signature | Classified Role | Generated Writer UI Control | Compiled `.dialogue` Output |
| :--- | :--- | :--- | :--- |
| `func gab(amount: int)`<br>`func jas(amount: int)` | **Numeric Delta Action** | Compact pill with `[-1]` / `[+1]` quick pills or integer stepper | `do gab(1)` / `do jas(-1)` |
| `func add_tokens(child_id: String, amount: int)` | **Keyed Delta Action** | Dropdown of known first-arg keys (`"gab"`, `"jas"`) + `[-1]` / `[+1]` stepper | `do add_tokens("jas", 1)` |
| `func set_flag(key: String, value: bool = true)`<br>`func flag(key: String)` | **Flag / Memory Action** | Searchable dropdown of existing project flags (or `+ New snake_case flag`) | `do set_flag("jas_heard_w1", true)` |
| `func record_mistake(mistake_id: String)` | **Event / Mistake Action** | Dropdown of existing mistake IDs or auto-suggested `<scene>_<slug>` | `do record_mistake("jas_psp_lectured")` |
| `func trigger_cutscene() -> void` | **Zero-Arg Trigger** | 1-click pill (`Trigger Cutscene`) | `do trigger_cutscene()` |
| `func get_flag(key: String) -> bool`<br>`var gab_tokens: int` | **Condition Query** *(If / Else & Choice Guard)* | Available inside `If / Else` gate builder & `[if ...]` choice guard dropdowns | `if get_flag("jas_heard_w1"):` or `if gab_tokens >= 3:` |

---

## 3. Dual Writer Interaction: Wire Drag-and-Drop + Right-Edge `+` Quick Menu

### Interaction A: Drag-and-Drop Game Functions onto Connected Wires
1. **Floating "Game Functions" Pill Dock:**
   * Displays every reflected function from `StoryState` as a tactile, color-coded draggable pill (`+1 Gab`, `-1 Gab`, `+1 Jas`, `-1 Jas`, `Set Flag`, `Record Mistake`, etc.).
   * Hovering any pill displays its GDScript `##` doc-comment and compiled preview (`do add_tokens("jas", 1)`).
2. **Magnetic Wire Drop Zones:**
   * Dragging a function pill across the whiteboard highlights every connecting wire between two dialogue boxes with a soft teal drop target (`+ Drop function between lines`).
   * **Dropping on a Wire:** Splices a **Function Node (`ƒ`)** (or attaches a between-line **`DO` pill** in Compact Mode) directly between `Dialogue Box A` and `Dialogue Box B`, automatically rewiring `A -> Function -> B`. If the function takes an argument (such as `Set Flag`), an inline Canva-style popover opens right above the pill to select the flag from a dropdown (`jas_heard_w1`).
   * **Dragging Out / Removing from a Wire:** Dragging an attached function pill off a wire (or clicking its `×` badge) cleanly removes the `do ...` statement and reconnects `Dialogue Box A -> Dialogue Box B` without breaking downstream nodes.

### Interaction B: The Right-Edge `+` Quick-Insert Menu on Every Dialogue Box
Hovering or selecting any dialogue box reveals a crisp **`+` circular action button** on its right output handle:

```text
┌─────────────────────────────────────────┐
│ Parent  [#expression:Base]              │
│ "You've been staring at that screen     │──────( + )   <-- Click `+` on right edge
│  for an hour, anak."                    │
└─────────────────────────────────────────┘
                                                   │
                        ┌──────────────────────────┴──────────────────────────┐
                        │  INSERT NEXT STEP                                   │
                        │                                                     │
                        │  💬  Next Dialogue Line             (Enter)         │
                        │      Continue conversation with next speaker beat   │
                        │                                                     │
                        │  ⑂   Player Choice Branch           (/choice)       │
                        │      Add selectable dialogue options (- Option)     │
                        │                                                     │
                        │  ◇   If / Else Condition Gate       (/if)           │
                        │      Branch story using StoryState stats or flags   │
                        │                                                     │
                        │  ƒ   Game Function Call             (/do)           │
                        │      ▸ +1 / -1 Gab Tokens                           │
                        │      ▸ +1 / -1 Jas Tokens                           │
                        │      ▸ Set Story Flag (set_flag)                    │
                        │      ▸ Record Mistake (record_mistake)              │
                        │      ▸ [Any newly added StoryState func...]         │
                        │                                                     │
                        │  ➔   Jump to Section / File         (/jump)         │
                        │      Link to ~ title, another file, or => END       │
                        └─────────────────────────────────────────────────────┘