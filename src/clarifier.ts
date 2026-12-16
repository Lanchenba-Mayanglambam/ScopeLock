import { ThinkingLevel } from "@google/genai";
import { z } from "zod";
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
  const userPrompt = formatIntentContext(validatedInput, repoContext);

  const response = await generateWithFallback({
    contents: buildGenerateContents(userPrompt, validatedInput.visual?.screenshotBase64),
    config: {
      systemInstruction: CLARIFIER_SYSTEM_INSTRUCTION,
      responseMimeType: "application/json",
      responseSchema: z.toJSONSchema(ClarificationResponseSchema),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const rawResult = parseStructuredResponse(response.text, ClarificationResponseSchema);

  if (!rawResult.needsClarification || rawResult.questions.length === 0) {
    return {
      needsClarification: false,
      inferredContext: rawResult.inferredContext,
      questions: [],
    };
  }

  return {
    needsClarification: true,
    inferredContext: rawResult.inferredContext,
    questions: rawResult.questions.slice(0, 8).map(normalizeQuestionDefault),
  };
}
