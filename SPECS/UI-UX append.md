# Master Script Studio — Whiteboard Navigation & Perceptual Smoothing Addendum

**Document ID:** `SPEC-MSS-UIUX-003`  
**Appends To:** `UI_UX_DESIGN_SYSTEM.md` (`SPEC-MSS-UIUX-002`)  
**Design Benchmark:** FigJam / Miro (effortless infinite whiteboard physics) × Canva (buttery micro-interactions & floating docks) × Linear / Apple (spring-damped camera easing & zero visual harshness)  
**Core Goal:** Make navigating 100+ dialogue nodes feel weightless and intuitive—and engineer every surface, contrast ratio, and camera transition with optical smoothing so writers can work for hours with zero eye strain or spatial disorientation.

---

## 1. Effortless Whiteboard Navigation (FigJam / Miro Ergonomics)

Writers shouldn't have to think about how to move around the script board. Every navigation gesture works identically to FigJam, Miro, and Figma:

### 1.1 Multi-Modal Camera Controls (Zero-Friction Input)
* **Trackpad-Native Gestures:**
  * Two-finger scroll pans smoothly in any direction with momentum inertia.
  * Pinch-to-zoom zooms directly toward the cursor focal point (`zoom-to-pointer`, never snapping to the canvas center).
* **Mouse + Keyboard Ergonomics:**
  * **Spacebar + Left-Drag** (from anywhere, even while editing text outside an active input) temporarily switches to the `✋ Hand` tool and pans smoothly.
  * **Middle-Mouse Drag** pans immediately without switching tools.
  * **Ctrl/Cmd + Scroll Wheel** zooms smoothly toward the mouse pointer (`0.25x` to `2.0x` range).
* **Smart Zoom Stops (Magnetic Detents):**
  * Subtle detent resistance at `100%` (crisp 1:1 reading scale) and `50%` (macro bird's-eye overview) so writers never overshoot clean typography scales.

### 1.2 Spatial Wayfinding & One-Click Jumps
* **Collapsible Corner Minimap (Bottom-Right, `180px × 120px`):**
  * Frosted translucent radar showing `.dialogue` file clusters as soft color blocks, a draggable viewport frame, and live collaborator dots.
  * Clicking or dragging inside the minimap smoothly glides the camera to that region.
* **Section & Portal Teleportation (`Cmd/Ctrl + K` or Portal Pill Click):**
  * Clicking a cross-file jump pill (`=> Jas_Secret_W2/start`) or picking a `~ title` in the MiraNotes drawer never teleports abruptly—instead, it triggers a **smooth 420ms spring camera glide** directly to the target node and pulses a soft indigo halo around it so the writer immediately sees where they landed.
* **FigJam "Tidy Up" & Smart Alignment Guides:**
  * Dragging any card displays subtle `1px` coral/indigo magnetic alignment lines when edges or centers line up with neighboring cards.
  * Selecting 2+ cards reveals a floating **Canva-style mini-toolbar** right above the selection (`Tidy Spacing`, `Align Top`, `Group into Frame`, `Add Sticky Note`).

---

## 2. Visual & Optical Smoothing (Easy on the Eyes)

Harsh `#000000` on `#FFFFFF` contrast, sharp corners, and instant pop-in UI cause rapid visual fatigue. Every visual layer uses **low-glare luminance calibration** and **fluid motion**:

### 2.1 Low-Glare "Warm Paper" Color Calibration
* **Softened Daylight Contrast (No Pure `#000` or Harsh Glare):**
  * **Canvas Backdrop (`#F6F7F9`):** Neutral warm alabaster that eliminates bright white screen glare.
  * **Dot-Grid (`#DCE0E8`, `1.25px` dots at `24px` intervals):** Fades smoothly out below `45%` zoom so zoomed-out views never shimmer or create moiré patterns.
  * **Card & Sheet Surfaces (`#FCFCFD`):** Soft paper white with diffused multi-layered shadows (`0 2px 8px rgba(15, 23, 42, 0.04), 0 8px 24px rgba(15, 23, 42, 0.04)`) instead of harsh heavy outlines.
  * **Primary Ink (`#1E2430`):** Deep charcoal-slate instead of pure `#000000`, reducing halation and eye fatigue during long dialogue drafting sessions.
* **Optional "Warm Sepia / Evening Paper" & "Soft Slate Dark" Eye-Comfort Modes:**
  * One-click theme pill in the top bar:
    * **Daylight Paper** (`#F6F7F9` canvas / `#FCFCFD` cards)
    * **Warm Reading Cream** (`#F5F2EB` canvas / `#FBF9F5` cards — ideal for late-night writing)
    * **Soft Slate Dark** (`#14171F` canvas / `#1C202B` cards — low-contrast charcoal, zero pure black)

### 2.2 Perceptual Motion & Smoothing Curves
Every transition uses physics-based easing (`cubic-bezier(0.22, 1, 0.36, 1)`) so the workspace feels fluid and alive without feeling sluggish:

| Interaction | Smoothing Behavior & Timing | Visual Benefit |
| :--- | :--- | :--- |
| **Camera Pan & Zoom** | Inertia damping (`friction: 0.88`) + `280ms` exponential zoom interpolation toward cursor | Eliminates jerky frame jumps when scrolling or zooming across large dialogue trees. |
| **Jump-to-Node / Portal Focus** | `420ms` ease-out-quint camera flight + `900ms` soft radial highlight ring on arrival | Preserves spatial orientation—writers see *which direction* they traveled across the board. |
| **Node Drag & Wire Routing** | `60fps` GPU `transform: translate3d()` + elastic Cubic Bezier wire recalculation | Cards glide effortlessly; between-line condition pills (`IF`, `CHOICE`, `+1 Stat`) ride smoothly along the wire midpoint without jitter. |
| **Screenplay Sheet Slide-Over** | `260ms` spring slide-in from right with subtle `rgba(15, 23, 42, 0.08)` canvas dim | Gently shifts focus from the whiteboard to the Google Docs writing sheet without jarring modal blackouts. |
| **Semantic Zoom (LOD Crossfade)** | `180ms` opacity crossfade at zoom thresholds (`< 45%` hides micro-pills; `< 30%` shows file/section title headers only) | Keeps zoomed-out overviews ultra-clean and readable—no microscopic illegible text clutter. |
| **Collaborator Cursors** | `120ms` cubic-spline interpolation between WebSocket/Yjs cursor ticks | Teammate cursors glide smoothly across the whiteboard instead of teleporting frame-to-frame. |

---

## 3. Ready-to-Append Prompt Snippet (For Frontend / UI Generator)

Add this block to your UI generation prompt to enforce the whiteboard physics and eye-comfort smoothing:

```text
### Whiteboard Ergonomics & Visual Smoothing Requirements
- **Effortless Whiteboard Physics:** Implement smooth trackpad two-finger panning with momentum inertia, zoom-to-pointer (`Ctrl/Cmd + Wheel` or trackpad pinch) with subtle magnetic detents at 50% and 100%, `Spacebar + Drag` temporary hand-pan from anywhere, magnetic alignment snap-guides when dragging cards, and a frosted bottom-right minimap with click-to-glide navigation.
- **Eye-Comfort & Low-Glare Palette:** Use a warm alabaster canvas (`#F6F7F9`) with a soft dot-grid (`#DCE0E8`) that fades out below 45% zoom, paper-white cards (`#FCFCFD`) with diffused ambient shadows, and deep charcoal ink (`#1E2430`) instead of pure black. Include a 1-click theme switcher for **Daylight Paper**, **Warm Cream (`#F5F2EB`)**, and **Soft Slate Dark (`#14171F`)**.
- **Fluid Motion & Semantic LOD:** Use `cubic-bezier(0.22, 1, 0.36, 1)` easing for all panel slide-overs (`260ms`), smooth camera flights (`420ms`) when clicking cross-file portal jumps (`=> File/title`), 120ms spline smoothing for live collaborator cursors, and smooth opacity crossfades at zoom thresholds so zoomed-out views stay clean and readable.