# Master Script Studio — Platform-, Addon- & Engine-Agnostic Modular Architecture

**Document ID:** `SPEC-MSS-MOD-004`  
**Core Mission:** Architect **Master Script Studio** around a strict **Hexagonal / Ports-and-Adapters** core so the collaborative whiteboard, screenplay editor, CRDT co-editing room, and Git sync engine know **nothing** about Godot, `.dialogue` syntax, or GitHub—while shipping with a dedicated, first-class **Godot × Nathan Hoad Dialogue Manager (`v4.2+`) × VisualizerN** plugin pack out of the box.  
**Future-Proofing Guarantee:** Supporting **Dialogic 2**, **Ink (Inkle)**, **Yarn Spinner**, **Ren'Py**, **Naninovel**, or **GitLab / Local Disk** later requires adding a new adapter plugin—zero changes to the editor UI, whiteboard canvas, or multiplayer engine.

---

## 1. Architectural Pattern: Hexagonal Core + Pluggable Driver Packs

```text
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│                           PRESENTATION & COLLABORATION SHELL                             │
│   [ Infinite FigJam Whiteboard ]   [ Google Docs Script Sheet ]   [ Yjs Live Co-Edit ]   │
└────────────────────────────────────────────┬─────────────────────────────────────────────┘
                                             │  (Talks ONLY to Universal Narrative AST)
┌────────────────────────────────────────────▼─────────────────────────────────────────────┐
│                         ENGINE-AGNOSTIC NARRATIVE CORE (`src/core/`)                     │
│                                                                                          │
│   • Universal Narrative AST (`NarrativeProject` -> `ScriptModule` -> `Node` -> `Beat`)   │
│   • Dynamic Schema Registry (`DialectSchema` — characters, assets, variables, actions)   │
│   • Universal Graph Analyzer (reachability, dead-ends, variable bounds simulator)        │
│   • Port Interfaces: `DialectDriver` | `RepositoryDriver` | `RealtimeDriver` | `AssetDriver` │
└──────┬──────────────────────┬───────────────────────┬───────────────────────┬────────────┘
       │                      │                       │                       │
       ▼                      ▼                       ▼                       ▼
┌──────────────┐       ┌──────────────┐        ┌──────────────┐        ┌──────────────┐
│ DIALECT PACK │       │   VCS PACK   │        │REALTIME PACK │        │  ASSET PACK  │
│              │       │              │        │              │        │              │
│ ★ Godot:     │       │ ★ GitHub API │        │ ★ Yjs +      │        │ ★ Repo Raw   │
│   Nathan Hoad│       │   (Octokit)  │        │   PartyKit   │        │   Portraits  │
│   DM v4.2+ & │       │ • GitLab API │        │ • Local-Only │        │ • Local Disk │
│   VisualizerN│       │ • Local FS   │        │ • Supabase   │        │ • S3 / CDN   │
│ • Ink / Yarn │       │   (Browser)  │        │              │        │              │
│ • Ren'Py     │       │              │        │              │        │              │
│ • JSON/Twine │       │              │        │              │        │              │
└──────────────┘       └──────────────┘        └──────────────┘        └──────────────┘
  (★ = Default Active Flagship Stack for Godot 4 + Nathan Hoad Dialogue Manager)