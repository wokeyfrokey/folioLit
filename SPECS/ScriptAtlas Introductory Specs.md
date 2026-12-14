# Master Script Studio — Web App Architecture (v2: Two-Way GitHub Sync + Live Co-Editing)

**Mission:** Let narrative writers initialize directly from an existing GitHub repository—loading all `.dialogue` scripts into a visual dialogue tree—collaborate in real time like Google Docs, and push clean batched `.dialogue` files back upstream to **Nathan Hoad’s Dialogue Manager** + **VisualizerN** without Godot or Git CLI installed.

---

## 1. End-to-End Two-Way & Multiplayer Pipeline

```text
                ┌──────────────────────────────────────────┐
                │   GitHub Repository (`main` / branch)    │
                │   `Resources/Dialogue Scripts/*.dialogue`│
                └──────────────▲───────────────────────────┘
           (1) Initial Pull /  │  (4) Atomic Batch Push
               Re-sync         │      (Commit / PR)
                ┌──────────────┴───────────────────────────┐
                │        Master Script Studio (Web)        │
                │                                          │
                │  ┌────────────────────────────────────┐  │
                │  │  Parser / Decompiler               │  │
                │  │  (`.dialogue` -> Dialogue Tree)    │  │
                │  └─────────────────┬──────────────────┘  │
                │                    ▼                     │
                │  ┌────────────────────────────────────┐  │
                │  │  CRDT Live Room (Yjs / PartyKit)   │  │
                │  │  Writer A ◄──► Live Cursors ◄──► B │  │
                │  └─────────────────┬──────────────────┘  │
                │                    ▼                     │
                │  ┌────────────────────────────────────┐  │
                │  │  Deterministic Compiler & Linter   │  │
                │  │  (Dialogue Tree -> `.dialogue`)    │  │
                │  └────────────────────────────────────┘  │
                └──────────────────────────────────────────┘
                                     │
                                     ▼ (Auto-reimport on `git pull`)
                        [ Godot 4 + VisualizerN ]