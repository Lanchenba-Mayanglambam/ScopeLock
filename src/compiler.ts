import { ThinkingLevel } from "@google/genai";
import { z } from "zod";
import {
  buildGenerateContents,
  formatIntentContext,
  generateWithFallback,
  parseStructuredResponse,
} from "./gemini.js";
import {
  IntentContractSchema,
  IntentDecisionSchema,
  IntentInputSchema,
  type IntentContract,
  type IntentDecision,
  type IntentInput,
} from "./schema.js";

export const CONTRACT_FILENAME = ".scopelock-contract.md";

const COMPILER_SYSTEM_INSTRUCTION = `You are ScopeLock, a specification compiler that turns a developer's prompt, repository context, and resolved clarifying decisions into a strict, actionable IntentContract for an AI coding agent.

Rules:
1. Synthesize the prompt, repository context, and all chosen decisions into a tight, unambiguous execution contract.
2. summary: Write a clear 1-3 sentence Goal grounded in the repo's actual stack and architecture.
3. scope.allowedFiles: List specific repo-relative files or directories grounded in the file tree that the coding agent should create or modify.
4. scope.lockedFiles: List sensitive or unrelated repo-relative files/directories that should NOT be modified (e.g. lockfiles, unrelated routes/configs, auth schemas if out of scope).
5. decisions: Include every resolved decision cleanly so the agent treats them as settled constraints.
6. acceptanceCriteria: Provide concrete, testable, verifiable criteria (2-6 items) covering functionality, edge cases, and verification commands where relevant.`;

/**
 * Formats a validated IntentContract into a clean, copy-paste-ready Markdown block.
 */
export function formatIntentContractMarkdown(contract: IntentContract): string {
  const formatList = (items: string[], emptyLabel: string): string[] =>
    items.length > 0 ? items.map((item) => `- \`${item}\``) : [`- ${emptyLabel}`];

  const decisionLines =
    contract.decisions.length > 0
      ? contract.decisions.map((d) => `- **${d.question}** -> ${d.chosen}`)
      : ["- No additional clarifications required."];

  const criteriaLines = contract.acceptanceCriteria.map((criterion) => `- [ ] ${criterion}`);

  return [
    "# Intent Contract",
    "",
    "## Goal",
    contract.summary,
    "",
    "## Allowed Files",
    ...formatList(contract.scope.allowedFiles, "None specified"),
    "",
    "## Locked Files",
    ...formatList(contract.scope.lockedFiles, "None specified"),
    "",
    "## Decisions",
    ...decisionLines,
    "",
    "## Acceptance Criteria",
    ...criteriaLines,
    "",
  ].join("\n");
}

/**
 * Compiles the developer prompt, repository context, and chosen decisions
 * into a structured IntentContract and formatted Markdown output.
 */
export async function compileIntent(
  input: IntentInput,
  repoContext: string,
  decisions: IntentDecision[],
): Promise<{ contract: IntentContract; markdown: string }> {
  const validatedInput = IntentInputSchema.parse(input);
  const validatedDecisions = z.array(IntentDecisionSchema).parse(decisions);

  const decisionsBlock =
    validatedDecisions.length > 0
      ? validatedDecisions
          .map((d, idx) => `${idx + 1}. **${d.question}**\n   Chosen: ${d.chosen}`)
          .join("\n")
      : "None (prompt was unambiguous).";

  const userPrompt = [
    formatIntentContext(validatedInput, repoContext),
    "",
    "### Clarifying Decisions",
    decisionsBlock,
  ].join("\n");

  const response = await generateWithFallback({
    contents: buildGenerateContents(userPrompt, validatedInput.visual?.screenshotBase64),
    config: {
      systemInstruction: COMPILER_SYSTEM_INSTRUCTION,
      responseMimeType: "application/json",
      responseSchema: z.toJSONSchema(IntentContractSchema),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const contract = parseStructuredResponse(response.text, IntentContractSchema);

  return {
    contract,
    markdown: formatIntentContractMarkdown(contract),
  };
}
