import { z } from "zod";

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen" as const;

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
});

export type VisualContext = z.infer<typeof VisualContextSchema>;
export type IntentInput = z.infer<typeof IntentInputSchema>;
export type ClarificationQuestion = z.infer<typeof ClarificationQuestionSchema>;
export type ClarificationResponse = z.infer<typeof ClarificationResponseSchema>;
export type IntentDecision = z.infer<typeof IntentDecisionSchema>;
export type IntentScope = z.infer<typeof IntentScopeSchema>;
export type IntentContract = z.infer<typeof IntentContractSchema>;
