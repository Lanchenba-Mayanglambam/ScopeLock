#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { analyzeIntent } from "./clarifier.js";
import { CONTRACT_FILENAME, compileIntent } from "./compiler.js";
import { loadEnv } from "./gemini.js";
import { groundRepo } from "./grounder.js";
import {
  ClarificationResponseSchema,
  IntentDecisionSchema,
  IntentInputSchema,
} from "./schema.js";

const AnalyzeIntentInputSchema = IntentInputSchema;

const CompileIntentInputSchema = IntentInputSchema.extend({
  decisions: z
    .array(IntentDecisionSchema)
    .describe("Clarifying decisions chosen by the user (or defaults accepted)."),
});

function formatToolError(toolName: string, error: unknown): {
  content: Array<{ type: "text"; text: string }>;
  isError: true;
} {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[scopelock] ${toolName} failed:`, error);
  return {
    content: [{ type: "text", text: `Error: ${message}` }],
    isError: true,
  };
}

function createServer(): McpServer {
  const server = new McpServer({
    name: "scopelock",
    version: "1.0.0",
  });

  server.registerTool(
    "analyze_intent",
    {
      title: "Analyze Intent",
      description:
        'Grounds a developer\'s messy prompt in the local repository and returns inferred context plus a dynamic set of fast multiple-choice clarifying questions (0 to 8) with smart defaults. Supports designMode ("auto" | "on" | "off", default "auto") to enable or bypass Design Director mode.',
      inputSchema: AnalyzeIntentInputSchema,
      outputSchema: ClarificationResponseSchema,
    },
    async (args) => {
      try {
        const repoContext = groundRepo(args.repoPath);
        const analysis = await analyzeIntent(
          {
            ...args,
            designMode: args.designMode ?? "auto",
          },
          repoContext,
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(analysis, null, 2),
            },
          ],
          structuredContent: analysis,
        };
      } catch (error) {
        return formatToolError("analyze_intent", error);
      }
    },
  );

  server.registerTool(
    "compile_intent",
    {
      title: "Compile IntentContract",
      description:
        `Compiles the original prompt, local repository context, and user-chosen clarifying decisions into a strict, machine-readable IntentContract Markdown block (written to ${CONTRACT_FILENAME} by the CLI). Supports designMode ("auto" | "on" | "off", default "auto").`,
      inputSchema: CompileIntentInputSchema,
    },
    async (args) => {
      try {
        const repoContext = groundRepo(args.repoPath);
        const { markdown } = await compileIntent(
          {
            rawPrompt: args.rawPrompt,
            repoPath: args.repoPath,
            activeFiles: args.activeFiles,
            visual: args.visual,
            designMode: args.designMode ?? "auto",
          },
          repoContext,
          args.decisions,
        );
        return {
          content: [
            {
              type: "text",
              text: markdown,
            },
          ],
        };
      } catch (error) {
        return formatToolError("compile_intent", error);
      }
    },
  );

  return server;
}

function main(): void {
  loadEnv();

  const handle = serveStdio(() => createServer(), {
    onerror: (error) => {
      console.error("[scopelock] MCP stdio transport error:", error);
    },
  });

  console.error("[scopelock] MCP server running on stdio");

  const shutdown = () => {
    void handle.close().finally(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main();
