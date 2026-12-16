import { z } from "zod";

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen" as const;

export const DesignModeSchema = z.enum(["auto", "on", "off"]);
export const DesignStateSchema = z.enum(["existing", "greenfield"]);

export const VisualContextSchema = z.object({
  domSelector: z.string().min(1).describe("CSS or DOM selector for the targeted UI element."),
  componentFile: z.string().min(1).optional().describe("Path to the backing UI component file, if known."),
  computedStyles: z
    .record(z.string(), z.string())
    .optional()
    .describe("Relevant computed CSS styles for the selected element."),
  screenshotBase64: z
    .string()
    .min(1)
    .optional()
    .describe("Optional base64-encoded screenshot of the target UI region."),
});

export const IntentInputSchema = z.object({
  rawPrompt: z.string().trim().min(1, "rawPrompt cannot be empty"),
  repoPath: z.string().trim().min(1, "repoPath cannot be empty"),
  activeFiles: z
    .array(z.string().min(1))
    .optional()
    .describe("Optional list of currently open or active file paths."),
  visual: VisualContextSchema.optional().describe("Optional v2 visual context hook for UI tasks."),
  designMode: DesignModeSchema.optional().describe(
    'Controls Design Director mode: "auto" (default), "on", or "off".',
  ),
});

export const ClarificationQuestionSchema = z.object({
  id: z.string().min(1).describe("Short snake_case identifier for the question."),
  question: z.string().min(1).describe("Crisp, developer-focused clarifying question."),
  options: z
    .array(z.string().min(1))
    .min(2)
    .max(4)
    .describe("2 to 4 distinct, mutually exclusive answer options."),
  defaultOption: z
    .string()
    .min(1)
    .describe("Smart default option; must exactly match one entry in options."),
});

export const ClarificationResponseSchema = z.object({
  needsClarification: z
    .boolean()
    .describe("True only when genuine ambiguity remains that could cause wrong implementation."),
  inferredContext: z
    .string()
    .min(1)
    .describe("Brief summary of facts already inferred from the repository and prompt."),
  questions: z
    .array(ClarificationQuestionSchema)
    .min(0)
    .max(8)
    .describe(
      "0 to 8 clarifying questions based on actual prompt ambiguity; empty when needsClarification is false.",
    ),
});

export const IntentDecisionSchema = z.object({
  question: z.string().min(1).describe("The clarifying question or decision topic."),
  chosen: z.string().min(1).describe("The selected answer or resolved decision."),
});

export const IntentScopeSchema = z.object({
  allowedFiles: z
    .array(z.string().min(1))
    .describe("Repo-relative file or directory paths the coding agent is permitted to create or modify."),
  lockedFiles: z
    .array(z.string().min(1))
    .describe("Repo-relative file or directory paths the coding agent should avoid modifying."),
});

export const DesignSpecSchema = z.object({
  designState: DesignStateSchema.describe(
    'Whether the repository has an "existing" design system or is "greenfield".',
  ),
  typographyAndHierarchy: z
    .string()
    .min(1)
    .describe(
      "Font pairing, clear size/weight contrast, sentence-case headings, and avoiding uppercase letter-spaced eyebrow kickers.",
    ),
  colorAndSurfaceArchitecture: z
    .string()
    .min(1)
    .describe(
      "Semantic roles (--bg-canvas, --bg-surface, --border-subtle, --text-primary, --text-muted, --accent-primary) with one intentional accent for primary actions and no unrequested gradients or glows.",
    ),
  layoutAndNegativeSpace: z
    .string()
    .min(1)
    .describe(
      "Intentional spacing rhythm, alignment, and hairline dividers instead of generic rounded-2xl shadow-lg card wrappers or centered 3-column grids.",
    ),
  microCraftAndStates: z
    .string()
    .min(1)
    .describe(
      "Realistic domain-specific copy, subtle hover/focus states, and intentional empty, loading, and error states.",
    ),
  executionGuidance: z
    .string()
    .min(1)
    .describe(
      "For greenfield: explicit 2-step build order (define semantic tokens first, then build UI using only those tokens). For existing: strict reuse of detected tokens and UI primitives without arbitrary inline hex colors.",
    ),
});

export const IntentContractSchema = z.object({
  summary: z.string().min(1).describe("Concise goal statement describing what to build or change."),
  scope: IntentScopeSchema,
  decisions: z
    .array(IntentDecisionSchema)
    .describe("Resolved architectural, UX, and behavioral decisions."),
  acceptanceCriteria: z
    .array(z.string().min(1))
    .min(1)
    .describe("Concrete, verifiable acceptance criteria for completion."),
  designSpec: DesignSpecSchema.optional().describe(
    "Design Director specification included only when Design Director mode is active.",
  ),
});

export type DesignMode = z.infer<typeof DesignModeSchema>;
export type DesignState = z.infer<typeof DesignStateSchema>;
export type DesignSpec = z.infer<typeof DesignSpecSchema>;
export type VisualContext = z.infer<typeof VisualContextSchema>;
export type IntentInput = z.infer<typeof IntentInputSchema>;
export type ClarificationQuestion = z.infer<typeof ClarificationQuestionSchema>;
export type ClarificationResponse = z.infer<typeof ClarificationResponseSchema>;
export type IntentDecision = z.infer<typeof IntentDecisionSchema>;
export type IntentScope = z.infer<typeof IntentScopeSchema>;
export type IntentContract = z.infer<typeof IntentContractSchema>;
