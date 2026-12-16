import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GoogleGenAI,
  type ContentListUnion,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from "@google/genai";
import dotenv from "dotenv";
import { z } from "zod";
import { DEFAULT_GEMINI_MODEL, type IntentInput } from "./schema.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let envLoaded = false;

/**
 * Loads environment variables quietly without emitting anything to stdout
 * (safe for MCP stdio transport). Checks cwd/.env first, then package root .env.
 */
export function loadEnv(): void {
  if (envLoaded) {
    return;
  }
  envLoaded = true;

  dotenv.config({ quiet: true });

  if (!process.env.GEMINI_API_KEY) {
    dotenv.config({ path: path.join(PACKAGE_ROOT, ".env"), quiet: true });
  }
}

export function getGeminiClient(): GoogleGenAI {
  loadEnv();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "Missing GEMINI_API_KEY. Set GEMINI_API_KEY in your environment or .env file (see .env.example).",
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 25_000,
      retryOptions: {
        attempts: 1,
      },
    },
  });
}

function isRetryableFallbackError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return /\b(?:429|503|504)\b|resource_exhausted|unavailable|deadline_exceeded|timeout|timed out|aborted/i.test(
      String(error),
    );
  }

  const errObj = error as {
    status?: unknown;
    name?: unknown;
    message?: unknown;
    cause?: unknown;
  };

  if (errObj.status === 429 || errObj.status === 503 || errObj.status === 504) {
    return true;
  }

  const name = typeof errObj.name === "string" ? errObj.name : "";
  if (name === "AbortError" || name === "TimeoutError") {
    return true;
  }

  const message = typeof errObj.message === "string" ? errObj.message : String(error);
  if (
    /\b(?:429|503|504)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|high demand|overloaded|timed out|timeout|aborted/i.test(
      message,
    )
  ) {
    return true;
  }

  if (errObj.cause !== undefined && errObj.cause !== error) {
    return isRetryableFallbackError(errObj.cause);
  }

  return false;
}

export function getModelFallbackChain(): string[] {
  const candidates = [
    process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    DEFAULT_GEMINI_MODEL,
  ];
  return Array.from(new Set(candidates.filter(Boolean)));
}

function summarizeErrorReason(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const singleLine = raw.replace(/\s+/g, " ").trim();
  return singleLine.length > 160 ? `${singleLine.slice(0, 157)}...` : singleLine;
}

/**
 * Calls `ai.models.generateContent` across an ordered, deduplicated fallback chain of models.
 * Automatically tries the next model on 429/RESOURCE_EXHAUSTED, 503/UNAVAILABLE, or timeout errors.
 */
export async function generateWithFallback(
  params: Omit<GenerateContentParameters, "model">,
  models?: string[],
): Promise<GenerateContentResponse> {
  const ai = getGeminiClient();
  const chain = Array.from(
    new Set((models ?? getModelFallbackChain()).map((m) => m.trim()).filter(Boolean)),
  );

  if (chain.length === 0) {
    throw new Error("Model fallback chain cannot be empty.");
  }

  for (let i = 0; i < chain.length; i++) {
    const model = chain[i];
    try {
      return await ai.models.generateContent({
        model,
        ...params,
      });
    } catch (error) {
      const nextModel = chain[i + 1];
      if (!nextModel || !isRetryableFallbackError(error)) {
        throw error;
      }

      console.error(
        `[scopelock] Model "${model}" unavailable (${summarizeErrorReason(error)}); trying "${nextModel}".`,
      );
    }
  }

  throw new Error("Exhausted model fallback chain without a response.");
}

function parseBase64Image(raw: string): { data: string; mimeType: string } {
  const match = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: "image/png", data: raw };
}

/**
 * Formats prompt, optional activeFiles/visual metadata, and repository context
 * consistently across clarification and compilation calls.
 */
export function formatIntentContext(input: IntentInput, repoContext: string): string {
  const sections: string[] = [
    "### Developer Prompt",
    input.rawPrompt,
  ];

  if (input.activeFiles && input.activeFiles.length > 0) {
    sections.push(
      "",
      "### Active Files",
      ...input.activeFiles.map((file) => `- \`${file}\``),
    );
  }

  if (input.visual) {
    sections.push(
      "",
      "### Visual Context",
      `- **DOM Selector:** \`${input.visual.domSelector}\``,
    );
    if (input.visual.componentFile) {
      sections.push(`- **Component File:** \`${input.visual.componentFile}\``);
    }
    if (input.visual.computedStyles && Object.keys(input.visual.computedStyles).length > 0) {
      sections.push(`- **Computed Styles:** \`${JSON.stringify(input.visual.computedStyles)}\``);
    }
    if (input.visual.screenshotBase64) {
      sections.push("- **Screenshot:** Attached as image input.");
    }
  }

  sections.push("", repoContext);
  return sections.join("\n");
}

/**
 * Builds text or multimodal contents for generateContent, attaching an optional
 * base64 screenshot when provided in visual context.
 */
export function buildGenerateContents(
  promptText: string,
  screenshotBase64?: string,
): ContentListUnion {
  if (!screenshotBase64) {
    return promptText;
  }
  const { data, mimeType } = parseBase64Image(screenshotBase64);
  return [
    { text: promptText },
    { inlineData: { data, mimeType } },
  ];
}

/**
 * Parses and validates a structured JSON text response from generateContent.
 */
export function parseStructuredResponse<T>(
  rawText: string | undefined,
  schema: z.ZodType<T>,
): T {
  const trimmed = rawText?.trim();
  if (!trimmed) {
    throw new Error("Gemini returned an empty response.");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse Gemini JSON output: ${message}`);
  }

  return schema.parse(parsedJson);
}
