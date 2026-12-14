# Master Script Studio — Comprehensive UI/UX Design System & Interaction Specification

**Document ID:** `SPEC-MSS-UIUX-002`  
**Design Benchmark:** Canva (floating glassmorphic docks, tactile cards, asset-aware pickers) × FigJam / Miro (infinite spatial dot-grid whiteboard, color-coded Bezier connector pills, sticky notes) × Google Docs (distraction-free screenplay sheet, live collaborator cursors, presence avatars, comment threads) × MiraNotes (clean hierarchical board drawers, crisp `1px` card hairlines)  
**Target Workflow:** Two-Way GitHub Repository Initialization → Real-Time Multiplayer Co-Editing → Deterministic `.dialogue` Batch Compilation for Nathan Hoad’s Dialogue Manager (`v4.2+`) × VisualizerN  

---

## 1. Core Design Philosophy & Mental Model

Writers should never feel like they are operating a code editor, a Git terminal, or a cluttered game engine inspector. Every surface in **Master Script Studio** follows five non-negotiable UX principles:

1. **Progressive Disclosure of Logic (Zero Raw GDScript by Default):**
   * Spoken dialogue reads like a clean screenplay; branching logic (`if`, `choice`, `do`, `=>`) appears as human-readable, color-coded tactile pills (`+1 Gab`, `Flag: jas_heard_w1`, `If Trust >= 3`).
   * Raw `.dialogue` preview is always available via a 1-click **"Peek Compiled `.dialogue`"** drawer for technical leads, never forced onto writers.
2. **Spatial Whiteboard + Focused Paper Sheet (Dual-View Harmony):**
   * **Macro Level (FigJam / Miro Canvas):** Writers see the entire narrative architecture—files, `~ title` hubs, conditional branches, and cross-file `=> File/title` portals—connected by wires with **between-node condition pills**.
   * **Micro Level (Google Docs Paper Sheet):** Clicking any `~ title` card slides open a centered `680px` crisp white script page where writers type rapidly with `/` slash commands and keyboard shortcuts.
3. **Multiplayer Presence First (Google Docs Standard):**
   * Live avatars, colored selection rings, active node locks/highlights (`"Alaine is typing in ~ section_1"`), and spatial sticky-note comments eliminate the fear of overwriting a teammate's script.
4. **Frictionless GitHub Sync (Zero Git CLI):**
   * Repository initialization, upstream drift checks, and atomic multi-file commits happen behind plain-English status pills (`Synced with main`, `3 unpublished files`, `Publish to GitHub`).
5. **Project-Agnostic Modularity:**
   * Every character avatar, valid portrait expression, stat delta pill, and flag chip renders dynamically from `ProjectSchema` (auto-hydrated from the repo's `.dialogue` files and optional `visualizer_n_schema.json`).

---

## 2. Design Tokens & Visual Language

### 2.1 Color System (Daylight-First Studio Palette)
| Category | Token Name | Hex / Value | Usage |
| :--- | :--- | :--- | :--- |
| **Canvas & Surfaces** | `--canvas-bg` | `#F8F9FB` | Infinite whiteboard background |
| | `--canvas-dot` | `#DFE3EB` | `24px × 24px` radial dot-grid pattern (`1.25px` radius) |
| | `--surface-card` | `#FFFFFF` | Dialogue cards, screenplay sheet, floating docks |
| | `--surface-glass` | `rgba(255, 255, 255, 0.88)` | Top header & bottom toolbar (`backdrop-filter: blur(12px)`) |
| | `--surface-muted` | `#F2F4F8` | Secondary input wells, inactive pills, hover rows |
| **Borders & Dividers** | `--border-subtle` | `#E4E7EC` | `1px` crisp MiraNotes card outlines |
| | `--border-strong` | `#CBD5E1` | Focused inputs & active card borders |
| **Typography Ink** | `--ink-primary` | `#111827` | Spoken dialogue prose, section headers, active labels |
| | `--ink-secondary` | `#4B5563` | Descriptions, timestamps, branch summaries |
| | `--ink-muted` | `#9CA3AF` | Placeholders, line counters, disabled options |
| **Brand & Sync** | `--brand-primary` | `#4F46E5` | Primary CTA (`Publish to GitHub`), focus rings, active selection |
| | `--brand-hover` | `#4338CA` | Primary button hover state |
| | `--sync-clean` | `#10B981` | Repository in sync / branch reachable in simulator |
| | `--sync-dirty` | `#F59E0B` | Unpushed local changes / linter warning |
| **Semantic Logic Pills** | `--pill-choice-bg` / `-fg` | `#F3E8FF` / `#6D28D9` | Player choice branches (`CHOICE`) |
| | `--pill-cond-bg` / `-fg` | `#FEF3C7` / `#B45309` | Conditional gates (`IF`, `ELIF`, `ELSE`) |
| | `--pill-pos-bg` / `-fg` | `#D1FAE5` / `#047857` | Positive stat delta (`+1 Gab`) & `Flag Set` |
| | `--pill-neg-bg` / `-fg` | `#FFE4E6` / `#BE123C` | Negative stat delta (`-1 Jas`) & `Mistake` |
| | `--pill-portal-bg` / `-fg` | `#E0F2FE` / `#0369A1` | Cross-file jump (`=> File/title`) |
| **Collaborator Rings** | `--collab-1..6` | `#EC4899`, `#06B6D4`, `#F97316`, `#8B5CF6`, `#14B8A6`, `#EAB308` | Live cursors, avatar rings, active card highlights |

### 2.2 Typography Scale
* **UI & Controls (`Plus Jakarta Sans` / `Inter`):**
  * Header / Modal Title: `16px` SemiBold (`600`), `-0.01em` tracking
  * Body UI / Buttons / Dropdowns: `13.5px` Medium (`500`), `1.4` line-height
  * Micro Badges / Pills / Counters: `11.5px` SemiBold (`600`), `+0.02em` tracking
* **Screenplay / Dialogue Prose (`Inter` or `Newsreader` toggleable):**
  * Spoken Dialogue Text: `16px` Regular (`400`), `1.65` line-height, `65ch` max measure inside the `680px` paper sheet
  * Speaker Nameplate: `13px` Bold (`700`), uppercase tracking `+0.04em`
* **Condition / Code Badges (`JetBrains Mono`):**
  * Logic Expressions inside Pills: `12px` Medium (`500`)

### 2.3 Elevation, Spacing & Radii
* **Spacing Grid:** `4px` base unit (`8px`, `12px`, `16px`, `24px`, `32px`).
* **Corner Radii:**
  * Floating Toolbars & Docks: `14px` (Top bar) / `9999px` (Bottom Canva/FigJam pill dock)
  * Whiteboard Cards & Screenplay Sheet: `12px`
  * Inputs, Dropdowns & Popovers: `8px`
  * Logic, Tag & Presence Pills: `9999px`
* **Shadows:**
  * Resting Whiteboard Card: `0 1px 3px rgba(16, 24, 40, 0.04), 0 1px 2px rgba(16, 24, 40, 0.02)`
  * Floating Toolbar / Slide-Over Sheet: `0 12px 32px -4px rgba(16, 24, 40, 0.08), 0 4px 12px -2px rgba(16, 24, 40, 0.04)`

---

## 3. Full Viewport Anatomy & Component Architecture

```text
┌──────────────────────────────────────────────────────────────────────────────────────────────────┐
│ [❖ Studio] [Across the Table ▾] │ [🌿 main · Synced ✓] │  (AL)(VA)(IV) [+Share] [↑ Publish (3)]  │  <-- 1. Floating Top Bar (52px)
├──────────────────────────────────────────────────────────────────────────────────────────────────┤
│                                                                                                  │
│  ┌─────────────────────┐                                                                         │
│  │ 🔍 Search scripts.. │               ╭─────────────────────────╮                               │
│  │                     │               │ ~ section_1             │                               │
│  │ ▼ Week 1 (3)        │               │ Jas_PSP_W1.dialogue     │                               │
│  │   ● Jas_PSP_W1   •  │               ╰────────────┬────────────╯                               │
│  │   ○ Gab_Diary_W1    │                            │                                            │
│  │   ○ Baby_Rattle_W1  │               ╭────────────▼────────────╮     ╭───────────────────────╮ │
│  │ ▼ Week 2 (2)        │               │ [Avatar] Parent · Base  │     │ 📄 Jas_PSP_W1.dialogue │ │
│  │   ○ Jas_iPod_W2  •  │               │ "You've been staring at │     │    ~ section_1        │ │
│  │   ○ Gab_Phone_W2    │               │  that screen for an..." │     │ ───────────────────── │ │
│  │                     │               ╰──────┬───────────┬──────╯     │ [Parent ▾] [Base ▾]   │ │
│  │ [+ New .dialogue]   │                      │           │            │ You've been staring   │ │
│  │ [⚙ Schema & Flags]  │           ╔══════════╧══╗     ╔══╧══════════╗ │ at that screen...     │ │
│  └─────────────────────┘           ║ CHOICE 1    ║     ║ CHOICE 2    ║ │                       │ │
│   2. Left MiraNotes                ║ Let explain ║     ║ Turn it off ║ │ ↳ Choice: Let explain │ │
│      File Drawer (240px)           ║ [+1 Jas]    ║     ║ [-1 Jas]    ║ │   [+1 Jas] [Flag: w1] │ │
│                                    ╚══════╤══════╝     ╚══════╤══════╝ │                       │ │
│                                           ▼                   ▼        │ [+ Line] [+ Choice]   │ │
│                                    ╭──────────────╮    ╭─────────────╮ │ [If Gate] [=> Jump]   │ │
│                                    │ Jasmine      │    │ Jasmine     │ ╰───────────────────────╯ │
│                                    │ [#Happy]     │    │ [#Upset]    │   4. Google Docs Slide-Over │
│                                    │ "I just..."  │    │ "Forget it."│      Script Sheet (680px)   │
│                                    ╰──────────────╯    ╰─────────────╯                           │
│                                  3. Infinite FigJam Whiteboard Canvas                            │
│                                                                                                  │
│                         ╭──────────────────────────────────────────────────────╮                 │
│                         │  ↖ (V)  │  ✋ (H)  │  ⊞ Tidy  │  📝 Note  │  ▶ Test   │                 │  <-- 5. Bottom Canva Dock
│                         ╰──────────────────────────────────────────────────────╯                 │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘