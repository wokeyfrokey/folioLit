# Master Script Studio — Live Diagram ↔ Debug & GitHub Diff Mode Specification

**Document ID:** `SPEC-MSS-DEBUG-010`  
**Appends To:** `SPEC-MSS-COMPLETE-001` (Mega Master Blueprint)  
**Core Mission:** Give writers and technical leads a 1-click toggle between the **Live Diagram (Canva × FigJam Whiteboard)** and **Debug Mode**—displaying the **exact compiled Nathan Hoad `.dialogue` file** alongside **GitHub-style green (`+`) addition and red (`-`) deletion diffs**, inline word-level change highlights, linter gutter diagnostics, and surgical per-hunk revert controls—without exposing a raw code editor that could let writers break GDScript or `.dialogue` syntax.

---

## 1. Mode Switcher Architecture (Top Bar Segmented Pill)

Placed in the center-left of the Floating Top Bar (`52px`), right beside the active `.dialogue` filename and GitHub sync badge:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  [ ◈ Live Diagram ]  [ </> Debug & Diff  +4 -2 ]   [ ◫ Split ]          │
└─────────────────────────────────────────────────────────────────────────┘