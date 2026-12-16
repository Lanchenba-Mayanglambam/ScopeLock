import { ThinkingLevel } from "@google/genai";
import { z } from "zod";
import {
  formatDesignContextNote,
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
  ClarificationResponseSchema,
  IntentInputSchema,
  type ClarificationQuestion,
  type ClarificationResponse,
  type IntentInput,
} from "./schema.js";

const CLARIFIER_SYSTEM_INSTRUCTION = `You are ScopeLock, a senior technical architect sitting between a developer's messy prompt and their AI coding agent.

Your task is to inspect the developer's prompt alongside the repository context (package.json, dependencies, file layout, optional active files and visual metadata) and ask only the exact number of questions required to eliminate genuine ambiguity and execute the task accurately.

Rules:
1. Infer everything already obvious from the repository context (language, framework, styling system, test runner, folder conventions, package manager). NEVER ask about facts already visible in package.json or the file tree.
2. Identify ONLY genuine ambiguities where guessing wrong would cause the coding agent to build the wrong thing. Cover every critical unknown (architecture, UI/styling, edge cases, data flow, responsive/error states) needed to do the work cleanly.
3. If the prompt is already unambiguous given the repository context, return needsClarification: false and 0 questions (questions: []).
4. Otherwise, return needsClarification: true with as many crisp multiple-choice questions as needed (up to 8). Do NOT pad with filler questions, and do NOT skip important decisions just to stay under 2–3 questions.
5. Each question must have a short snake_case id, a concise question string, 2 to 4 mutually exclusive options, and a smart defaultOption that matches one of the options verbatim.`;

function normalizeQuestionDefault(question: ClarificationQuestion): ClarificationQuestion {
  if (question.options.includes(question.defaultOption)) {
    return question;
  }

  const normalizedTarget = question.defaultOption.trim().toLowerCase();
  const fuzzyMatch = question.options.find(
    (opt) => opt.trim().toLowerCase() === normalizedTarget,
  );

  return {
    ...question,
    defaultOption: fuzzyMatch ?? question.options[0],
  };
}

function buildClarifierInstruction(dna?: DesignDna): string {
  if (!dna) {
    return CLARIFIER_SYSTEM_INSTRUCTION;
  }

  const designDirectorRules =
    dna.designState === "greenfield"
      ? `

Design Director Mode (Active — designState: "greenfield"):
- The repository has no custom design system yet (or only starter boilerplate).
- Mention designState ("greenfield") and any inspected styling/font findings in inferredContext.
- Within the 0–8 total question budget, ask 3–4 concise, opinionated design foundation questions with smart defaults covering:
  1. Aesthetic archetype (e.g., "Precision Utility", "Warm Editorial Minimal", "Bold Tactile").
  2. Theme mode ("Light", "Dark", or "System").
  3. Primary accent direction (e.g., specific restrained accent hue/role).
  4. Layout composition (e.g., "Sidebar workspace", "Asymmetric split", "Single-column editorial flow").
- Add functional/architectural questions only if genuine ambiguity remains, never exceeding 8 total questions.`
      : `

Design Director Mode (Active — designState: "existing"):
- The repository already has custom design tokens and/or UI primitives (see Design DNA in context).
- Explicitly include designState ("existing") and the detected tokens/UI primitive folders in inferredContext.
- SKIP foundation questions (do NOT ask about aesthetic archetype, theme mode, or inventing a new primary accent). Anchor directly to the existing tokens.
- Ask 0–2 targeted UI questions ONLY if layout or information density is genuinely ambiguous (plus functional questions only if needed), staying strictly within 0–8 total questions.`;

  return `${CLARIFIER_SYSTEM_INSTRUCTION}${designDirectorRules}`;
}

function ensureDesignContextInInferred(inferredContext: string, dna?: DesignDna): string {
  if (!dna) {
    return inferredContext;
  }
  const note = formatDesignContextNote(dna);
  const hasState = inferredContext.toLowerCase().includes(dna.designState);
  const firstToken = dna.cssVariables[0]?.split(":")[0] ?? dna.tailwindTokens[0];
  const hasToken = !firstToken || inferredContext.includes(firstToken);

  if (hasState && hasToken) {
    return inferredContext;
  }
  return `${inferredContext.trim()} ${note}`;
}

/**
 * Analyzes an ambiguous developer prompt against local repository context
 * and returns a dynamic number of multiple-choice clarifying questions (0 to 8)
 * with smart defaults.
 */
export async function analyzeIntent(
  input: IntentInput,
  repoContext: string,
): Promise<ClarificationResponse> {
  const validatedInput = IntentInputSchema.parse(input);
  const designCtx = resolveDesignContext(validatedInput);
  const effectiveRepoContext = designCtx.active
    ? `${repoContext}\n\n${formatDesignDnaSection(designCtx.dna)}`
    : repoContext;
  const userPrompt = formatIntentContext(validatedInput, effectiveRepoContext);
  const systemInstruction = buildClarifierInstruction(designCtx.active ? designCtx.dna : undefined);

  const response = await generateWithFallback({
    contents: buildGenerateContents(userPrompt, validatedInput.visual?.screenshotBase64),
    config: {
      systemInstruction,
      responseMimeType: "application/json",
      responseSchema: z.toJSONSchema(ClarificationResponseSchema),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const rawResult = parseStructuredResponse(response.text, ClarificationResponseSchema);
  const inferredContext = ensureDesignContextInInferred(
    rawResult.inferredContext,
    designCtx.active ? designCtx.dna : undefined,
  );

  if (!rawResult.needsClarification || rawResult.questions.length === 0) {
    return {
      needsClarification: false,
      inferredContext,
      questions: [],
    };
  }

  return {
    needsClarification: true,
    inferredContext,
    questions: rawResult.questions.slice(0, 8).map(normalizeQuestionDefault),
  };
}
