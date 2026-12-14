<!-- ========================================================================= -->
<!-- FILE: docs/phases/PHASE_0_SCAFFOLD_AND_PORTS.md                           -->
<!-- ========================================================================= -->

# Phase 0 — Repository Scaffold & Hexagonal Port Contracts

**Phase ID:** `MSS-PHASE-0`  
**Depends On:** `SPEC-MSS-MEGA-MASTER-001`  
**Objective:** Bootstrap the Vite + React 19 + TypeScript (`strict: true`) + Tailwind + Radix UI + Vitest workspace and lock all engine-, addon-, and platform-agnostic AST models and Hexagonal Port interfaces in `src/core/`.

---

## 1. Deliverables Checklist

1. **Project Initialization:**
   * `package.json` with pinned dependencies: `react`, `react-dom`, `vite`, `typescript`, `tailwindcss`, `@xyflow/react`, `@radix-ui/react-*`, `zustand`, `zod`, `vitest`, `@octokit/rest`, `yjs`, `y-indexeddb`, `y-partykit`.
   * `tsconfig.json` with `"strict": true`, `"noUncheckedIndexedAccess": true`, path aliases (`@core/*`, `@drivers/*`, `@studio/*`).
2. **Universal Narrative AST (`src/core/ast/`):**
   * `source-span.ts`: `SourceSpan { startLine, endLine, rawText, dirty, indentUnit, lineEnding }`.
   * `folder-model.ts`: `DEFAULT_FOLDER_ID = "__default__"`, `ScriptFolder` interface, `ensureDefaultFolder()`, `sanitizeFolderSlug()`.
   * `narrative-ast.ts`: `NarrativeProjectAST`, `ScriptFileAST`, `TitleSectionNode`, `DialogueLineNode`, `ChoiceHubNode`, `ConditionNode`, `FunctionCallNode`, `PortalJumpNode`, `EndTerminalNode`, `CommentTriviaNode`, `RawBlockNode`, `SemanticUid`.
   * `schema-contract.ts`: Zod schemas for `ProjectSchema`, `ReflectedFunction`, `ReflectedVariable`, `ReflectedApiContract`, `CharacterPortraitRule`.
3. **Hexagonal Port Contracts (`src/core/ports/`):**
   * `dialect-driver.port.ts` (`DialectDriver`)
   * `repository-driver.port.ts` (`RepositoryDriver`)
   * `realtime-driver.port.ts` (`RealtimeDriver`)
   * `asset-driver.port.ts` (`AssetDriver`)
4. **Runtime Driver Registry (`src/core/registry/driver-registry.ts`):**
   * `registerDialect()`, `detectDialect(filePaths)`, `getActiveDialect()`, `registerRepository()`, `registerRealtime()`, `registerAsset()`.

---

## 2. Hard Invariants

* Zero imports from `src/drivers/`, `@octokit/rest`, `yjs`, or `@xyflow/react` anywhere inside `src/core/`.
* Zero `any` types in `src/core/`.

---

## 3. Exit Verification Gate

```bash
npx tsc --noEmit
npm run build
npx vitest run