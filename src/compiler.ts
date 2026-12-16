import { ThinkingLevel } from "@google/genai";
import { z } from "zod";
import {
  formatDesignDnaSection,
  resolveDesignContext,
  type DesignDna,
} from "./design.js";
import {
  buildGenerateContents,
  formatIntentContext,
  generateWithFallback,
  parseStructuredResponse,
} from "./gemini.js";
import {
  DesignSpecSchema,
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

const StandardIntentContractSchema = IntentContractSchema.omit({
  designSpec: true,
});

const DesignIntentContractSchema = IntentContractSchema.extend({
  designSpec: DesignSpecSchema,
});

function buildCompilerInstruction(dna?: DesignDna): string {
  if (!dna) {
    return COMPILER_SYSTEM_INSTRUCTION;
  }

  const stateDirective =
    dna.designState === "greenfield"
      ? `- designSpec.designState MUST be "greenfield".
- designSpec.executionGuidance MUST specify an explicit 2-Step Build Order:
  (1) Create/update the semantic token definitions (--bg-canvas, --bg-surface, --border-subtle, --text-primary, --text-muted, --accent-primary, and font tokens) in the global stylesheet / Tailwind config first (ensure that file is in scope.allowedFiles).
  (2) Build the requested UI using only those defined tokens — no arbitrary inline hex colors.
- Also reflect this 2-step token-first build order in acceptanceCriteria.`
      : `- designSpec.designState MUST be "existing".
- designSpec.executionGuidance MUST instruct the coding agent to strictly reuse the detected repository tokens and existing UI primitives (list the detected tokens/primitives) without introducing arbitrary inline hex colors or duplicate utility components.`;

  return `${COMPILER_SYSTEM_INSTRUCTION}

Design Director Spec Rules (Design DNA: ${dna.designState}):
7. Populate designSpec with concrete, opinionated, implementation-ready craft guidance aligned with the user's decisions and repo Design DNA:
- designSpec.typographyAndHierarchy: Specify font pairing, clear size/weight contrast, sentence-case headings, and explicitly forbid uppercase letter-spaced eyebrow kickers.
- designSpec.colorAndSurfaceArchitecture: Define semantic roles (--bg-canvas, --bg-surface, --border-subtle, --text-primary, --text-muted, --accent-primary) with one intentional accent color reserved for primary actions, and forbid unrequested gradients or glow effects.
- designSpec.layoutAndNegativeSpace: Specify intentional spacing rhythm, alignment, and hairline dividers instead of wrapping everything in rounded-2xl shadow-lg cards or generic centered 3-column grids.
- designSpec.microCraftAndStates: Require realistic domain-specific copy (no generic filler like Lorem ipsum or Acme Corp), subtle hover/focus states, and intentional empty, loading, and error states.
${stateDirective}`;
}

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

  const sections: string[] = [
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
  ];

  if (contract.designSpec) {
    const spec = contract.designSpec;
    const guidanceLabel =
      spec.designState === "greenfield"
        ? "2-Step Build Order (Greenfield)"
        : "Token & Primitive Reuse (Existing Design System)";

    sections.push(
      "",
      "## Design System & Craft Spec",
      `- **Design State:** \`${spec.designState}\``,
      `- **Typography & Hierarchy:** ${spec.typographyAndHierarchy}`,
      `- **Color & Surface Architecture:** ${spec.colorAndSurfaceArchitecture}`,
      `- **Layout & Negative Space:** ${spec.layoutAndNegativeSpace}`,
      `- **Micro-Craft & States:** ${spec.microCraftAndStates}`,
      `- **${guidanceLabel}:** ${spec.executionGuidance}`,
    );
  }

  sections.push("");
  return sections.join("\n");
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
  const designCtx = resolveDesignContext(validatedInput);

  const effectiveRepoContext = designCtx.active
    ? `${repoContext}\n\n${formatDesignDnaSection(designCtx.dna)}`
    : repoContext;

  const decisionsBlock =
    validatedDecisions.length > 0
      ? validatedDecisions
          .map((d, idx) => `${idx + 1}. **${d.question}**\n   Chosen: ${d.chosen}`)
          .join("\n")
      : "None (prompt was unambiguous).";

  const userPrompt = [
    formatIntentContext(validatedInput, effectiveRepoContext),
    "",
    "### Clarifying Decisions",
    decisionsBlock,
  ].join("\n");

  const contractSchema = designCtx.active
    ? DesignIntentContractSchema
    : StandardIntentContractSchema;

  const response = await generateWithFallback({
    contents: buildGenerateContents(userPrompt, validatedInput.visual?.screenshotBase64),
    config: {
      systemInstruction: buildCompilerInstruction(designCtx.active ? designCtx.dna : undefined),
      responseMimeType: "application/json",
      responseSchema: z.toJSONSchema(contractSchema),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const contract: IntentContract = parseStructuredResponse(response.text, contractSchema);

  return {
    contract,
    markdown: formatIntentContractMarkdown(contract),
  };
}
