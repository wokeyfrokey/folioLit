# Master Script Studio — UI/UX Design & Visual Language Specification

**Design Benchmark:** Canva (floating toolbars & tactile cards) × FigJam / Miro (infinite spatial whiteboard & color-coded connectors) × Google Docs (distraction-free page editor & live collaborator presence) × MiraNotes (clean hierarchical boards & subtle soft borders)  
**Core UX Goal:** Zero learning curve. A writer opening the app should feel like they are working inside a calm, modern creative workspace—never a cluttered IDE or programmer's node graph.

---

## 1. Visual Identity & Design Tokens (Light-First, Airy & Tactile)

Unlike dark, neon-heavy game engine UIs, **Master Script Studio** uses a **warm, daylight-first canvas** inspired by FigJam, Canva, and MiraNotes so writers can read and write for hours without eye strain (with an optional clean Slate Dark mode toggle).

### 1.1 Color Palette
| Token | Hex | Visual Role |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F8F9FB` | Infinite whiteboard background with subtle `#E5E7EB` dot-grid (`24px` spacing, FigJam style). |
| `--bg-surface` | `#FFFFFF` | Floating toolbars, screenplay page sheets, and dialogue node cards. |
| `--bg-subtle` | `#F1F3F7` | Inactive pills, hover states, and input wells. |
| `--border-hairline` | `#E4E7EC` | Crisp `1px` card borders (MiraNotes / Linear clarity). |
| `--text-primary` | `#111827` | High-contrast ink for spoken dialogue and section titles. |
| `--text-secondary` | `#6B7280` | Speaker metadata, line counts, and timestamps. |
| `--accent-primary` | `#4F46E5` | Primary action buttons (`Push to GitHub`), active selection rings, and focus states. |
| `--pill-choice` | `#7C3AED` / `#F3E8FF` | Player choice branches (Violet text on soft lavender pill). |
| `--pill-condition` | `#D97706` / `#FEF3C7` | `if / elif / else` logic gates (Amber text on warm cream pill). |
| `--pill-stat-pos` | `#059669` / `#D1FAE5` | Positive mutations (`+1 Gab`, `Flag Set`) in soft emerald. |
| `--pill-stat-neg` | `#E11D48` / `#FFE4E6` | Negative mutations (`-1 Jas`, `Mistake`) in soft rose. |

### 1.2 Typography & Spacing Scale
* **UI Chrome & Labels:** `Inter` or `Plus Jakarta Sans` (`13px–14px`, medium weight, tight tracking).
* **Screenplay / Dialogue Prose:** `Inter` or `Newsreader` (`16px`, `1.6` line-height) inside a centered `680px` Google Docs–style reading column so long conversations feel like a real script, not code.
* **Logic / Condition Expressions:** `JetBrains Mono` (`12px`) only inside compact rounded pills—never as walls of raw text.
* **Elevation & Radii:** Generous rounded corners (`12px` for cards/sheets, `8px` for buttons, `999px` for status/logic pills) with soft ambient shadows (`0 4px 20px rgba(17, 24, 39, 0.06)`).

---

## 2. Spatial Layout: The "Canva × FigJam × Google Docs" Workspace

Instead of rigid docked panels, the interface uses a **full-bleed infinite canvas** with **floating glassmorphic pills** around the perimeter—maximizing breathing room:

```text
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│  [📄 Project: Across the Table ▾]  [🌿 branch: main ✓]   │  (A)(B) +Invite  [↑ Push (3)] │  <-- Floating Top Bar (Google Docs style)
├──────────────────────────────────────────────────────────────────────────────────────────┤
│                                                                                          │
│  ┌──────────────┐                                                                        │
│  │  FILES &     │            ╭──────────────────────╮                                    │
│  │  SCENES      │            │  ~ section_1         │                                    │
│  │              │            │  Jas_PSP_W1.dialogue │                                    │
│  │ ▸ Week 1     │            ╰──────────┬───────────╯                                    │
│  │   • Jas_PSP  │                       │                                                │
│  │   • Gab_Book │            ╭──────────▼───────────╮      ╭──────────────────────────╮  │
│  │ ▸ Week 2     │            │  Parent (Base)       │      │ ✎ Jas_PSP_W1 — section_1 │  │
│  │   • Jas_iPod │            │  "You've been staring│      │ ──────────────────────── │  │
│  │              │            │   at that screen..." │      │                          │  │
│  │ [+ New File] │            ╰───────┬──────┬───────╯      │ [Portrait] Parent [Base▾]│  │
│  └──────────────┘                    │      │              │ "You've been staring at  │  │
│   (Floating Left             [Choice A]  [Choice B]        │  that screen for an hour."│  │
│    MiraNotes Drawer)            │            │             │                          │  │
│                                 ▼            ▼             │  ↳ Choice 1: Let explain │  │
│                            [+1 Jas]     [-1 Jas]           │    [+1 Jas] [Flag: w1]   │  │
│                            [Flag: w1]   [Mistake]          │                          │  │
│                                                            │  [+ Line] [+ Choice] [If]│  │
│                                                            ╰──────────────────────────╯  │
│                                                              (Floating Google Docs       │
│                    [ ↖ Select | ✋ Pan | 💬 Comment | ▶ Test Logic ]  Slide-Over Sheet)  │
└──────────────────────────────────────────────────────────────────────────────────────────┘
                     (Floating Bottom Canva/FigJam Dock)