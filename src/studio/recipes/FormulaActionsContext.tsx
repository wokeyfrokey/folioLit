/**
 * Stable action context for Thought Connections custom React Flow nodes/edges.
 * Keeps callbacks out of RF `data` objects so memoized cards stay fast.
 */
import { createContext, useContext } from "react";
import type {
  BranchLinkEntry,
  BranchUsageEntry,
  FormulaLintDiagnostic,
  RecipeSlot,
  ThoughtItem,
} from "@core/thought-formulas";

export const THOUGHT_SLOT_MIME = "application/x-foliolit-thoughtslot";
export const SCRIPT_REF_MIME = "application/x-foliolit-scriptref";

export interface CatalogHighlight {
  kind: "thought" | "category";
  value: string;
}

/** A canonical cast entry from `characters.foliocast` (ASKED BY dropdown). */
export interface CastSpeakerOption {
  name: string;
  /** Optional accent hex from the cast registry (rendered as a dot). */
  color?: string;
  /** Optional StoryState token child mapping (`"gab"` / `"jas"` / null). */
  tokenChildId?: string | null;
}

export interface FormulaActions {
  thoughts: readonly ThoughtItem[];
  canonicalCategories: readonly string[];
  /** Canonical `characters.foliocast` characters available as Question speakers. */
  castSpeakers: readonly CastSpeakerOption[];
  questions: readonly { question_id: string; question_name: string }[];
  branchLinks: Readonly<Record<string, BranchLinkEntry>>;
  branchUsage: Readonly<Record<string, BranchUsageEntry>>;
  existingQuestionIds: ReadonlySet<string>;
  knownDialoguePaths: ReadonlySet<string>;
  highlight: CatalogHighlight | null;
  spotlightRowId: string | null;
  spotlightBranchPath: string | null;
  spotlightBranchLinkPath: string | null;
  lintByRowId: ReadonlyMap<string, FormulaLintDiagnostic[]>;
  lintByQuestionId: ReadonlyMap<string, FormulaLintDiagnostic[]>;
  isCutMode: boolean;
  sidebarDragActive: boolean;
  onUpdateQuestion: (patch: {
    question_id?: string;
    question_name?: string;
    question_text?: string;
    asked_by?: string | null;
  }) => void;
  onUpdateMixSlot: (rowId: string, which: "slotA" | "slotB", value: RecipeSlot | null) => void;
  onUpdateMixSummary: (rowId: string, summary: string) => void;
  /** Persist a combo row's signed relationship token delta (`null` = unscored). */
  onUpdateMixToken: (rowId: string, value: number | null) => void;
  onReorderMix: (rowId: string, direction: "up" | "down") => void;
  onAssignMixDialogue: (rowId: string, dialoguePath: string) => void;
  onClearMixDialogue: (rowId: string) => void;
  onOpenBranchPicker: (rowId: string) => void;
  onCutReplyEdge: (rowId: string) => void;
  onUpdateNoteText: (noteId: string, text: string) => void;
  onOpenScript: (repoPath: string) => void;
  onSetBranchNextQuestion: (
    dialoguePath: string,
    nextQuestionId: string | null
  ) => void;
  onSelectQuestion: (questionId: string) => void;
}

const NOOP: FormulaActions = {
  thoughts: [],
  canonicalCategories: [],
  castSpeakers: [],
  questions: [],
  branchLinks: {},
  branchUsage: {},
  existingQuestionIds: new Set(),
  knownDialoguePaths: new Set(),
  highlight: null,
  spotlightRowId: null,
  spotlightBranchPath: null,
  spotlightBranchLinkPath: null,
  lintByRowId: new Map(),
  lintByQuestionId: new Map(),
  isCutMode: false,
  sidebarDragActive: false,
  onUpdateQuestion: () => {},
  onUpdateMixSlot: () => {},
  onUpdateMixSummary: () => {},
  onUpdateMixToken: () => {},
  onReorderMix: () => {},
  onAssignMixDialogue: () => {},
  onClearMixDialogue: () => {},
  onOpenBranchPicker: () => {},
  onCutReplyEdge: () => {},
  onUpdateNoteText: () => {},
  onOpenScript: () => {},
  onSetBranchNextQuestion: () => {},
  onSelectQuestion: () => {},
};

const FormulaActionsContext = createContext<FormulaActions>(NOOP);

export const FormulaActionsProvider = FormulaActionsContext.Provider;

export function useFormulaActions(): FormulaActions {
  return useContext(FormulaActionsContext);
}
