#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  cancel,
  intro,
  isCancel,
  log,
  note,
  outro,
  select,
  spinner,
  text,
  type SpinnerResult,
} from "@clack/prompts";
import { analyzeIntent } from "./clarifier.js";
import { CONTRACT_FILENAME, compileIntent } from "./compiler.js";
import { loadEnv } from "./gemini.js";
import { groundRepo } from "./grounder.js";
import type { ClarificationResponse, DesignMode, IntentDecision, IntentInput } from "./schema.js";

type IdeTarget = "gemini" | "claude" | "codex" | "agents" | "all";
type CliCommand = "analyze" | "init" | "remove";

const TARGET_FILE_MAP: Record<IdeTarget, string[]> = {
  gemini: ["GEMINI.md"],
  claude: ["CLAUDE.md"],
  codex: ["AGENTS.md"],
  agents: ["AGENTS.md"],
  all: ["GEMINI.md", "CLAUDE.md", "AGENTS.md"],
};

const SCOPELOCK_START_MARKER = "<!-- scopelock:start -->";
const SCOPELOCK_END_MARKER = "<!-- scopelock:end -->";

function buildWorkflowBlock(designMode: DesignMode): string {
  const modeDirective =
    designMode === "off"
      ? [
          '- **Design Director:** `designMode: "off"` — always pass `designMode: "off"` to `analyze_intent` and `compile_intent` so this project never triggers design scanning or design questions.',
        ]
      : designMode === "on"
        ? [
            '- **Design Director:** `designMode: "on"` — always pass `designMode: "on"` to `analyze_intent` and `compile_intent`.',
          ]
        : [];

  const analyzeStep =
    designMode === "auto"
      ? "1. Call `analyze_intent` on the `scopelock` MCP server with `rawPrompt` and `repoPath`."
      : `1. Call \`analyze_intent\` on the \`scopelock\` MCP server with \`rawPrompt\`, \`repoPath\`, and \`designMode: "${designMode}"\`.`;

  const compileStep =
    designMode === "auto"
      ? `3. Call \`compile_intent\` on the \`scopelock\` MCP server to generate an IntentContract (\`${CONTRACT_FILENAME}\`) before coding.`
      : `3. Call \`compile_intent\` on the \`scopelock\` MCP server with \`designMode: "${designMode}"\` to generate an IntentContract (\`${CONTRACT_FILENAME}\`) before coding.`;

  return [
    SCOPELOCK_START_MARKER,
    "## ScopeLock Workflow",
    "",
    "Before writing code for ambiguous or non-trivial requests, run the `scopelock` MCP workflow:",
    ...modeDirective,
    analyzeStep,
    "2. Resolve any returned clarifying questions with the user (or use smart defaults when instructed).",
    compileStep,
    "4. Stay strictly within the contract's `Allowed Files`, `Locked Files`, `Decisions`, and `Acceptance Criteria`.",
    SCOPELOCK_END_MARKER,
  ].join("\n");
}

interface CliArgs {
  command: CliCommand;
  rawPrompt: string;
  repoPath: string;
  target: IdeTarget;
  targetProvided: boolean;
  designMode: DesignMode;
  help: boolean;
  json: boolean;
}

function parseTarget(value: string): IdeTarget {
  const normalized = value.trim().toLowerCase();
  if (Object.hasOwn(TARGET_FILE_MAP, normalized)) {
    return normalized as IdeTarget;
  }
  throw new Error(
    `Invalid target "${value}". Expected one of: gemini, claude, codex, agents, all.`,
  );
}

function parseArgs(argv: string[]): CliArgs {
  let command: CliCommand = "analyze";
  let repoPath = process.cwd();
  let target: IdeTarget = "gemini";
  let targetProvided = false;
  let designMode: DesignMode = "auto";
  let hasDesignFlag = false;
  let hasNoDesignFlag = false;
  let help = false;
  let json = false;
  const promptParts: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--design") {
      hasDesignFlag = true;
      designMode = "on";
      continue;
    }
    if (arg === "--no-design") {
      hasNoDesignFlag = true;
      designMode = "off";
      continue;
    }
    if (arg === "--repo" || arg === "-r") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(`${arg} requires a directory path.`);
      }
      repoPath = next;
      i++;
      continue;
    }
    if (arg.startsWith("--repo=")) {
      const value = arg.slice("--repo=".length);
      if (!value) {
        throw new Error("--repo= requires a non-empty directory path.");
      }
      repoPath = value;
      continue;
    }
    if (arg === "--target" || arg === "-t") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(`${arg} requires a target name (gemini, claude, codex, agents, all).`);
      }
      target = parseTarget(next);
      targetProvided = true;
      i++;
      continue;
    }
    if (arg.startsWith("--target=")) {
      const value = arg.slice("--target=".length);
      if (!value) {
        throw new Error("--target= requires a non-empty target name.");
      }
      target = parseTarget(value);
      targetProvided = true;
      continue;
    }
    if (command === "analyze" && promptParts.length === 0 && (arg === "init" || arg === "remove")) {
      command = arg;
      continue;
    }
    promptParts.push(arg);
  }

  if (hasDesignFlag && hasNoDesignFlag) {
    throw new Error("Cannot combine --design and --no-design.");
  }
  if (command !== "analyze" && promptParts.length > 0) {
    throw new Error(`Unexpected argument(s) for "${command}": ${promptParts.join(" ")}`);
  }
  if (command === "analyze" && targetProvided) {
    throw new Error('--target is only supported with the "init" and "remove" commands.');
  }
  if (command === "remove" && (hasDesignFlag || hasNoDesignFlag)) {
    throw new Error('--design and --no-design are only supported with the main command and "init".');
  }

  return {
    command,
    rawPrompt: promptParts.join(" ").trim(),
    repoPath: path.resolve(repoPath),
    target,
    targetProvided,
    designMode,
    help,
    json,
  };
}

function printUsage(): void {
  console.log(
    [
      "Usage:",
      '  scopelock [--repo <path>] [--design | --no-design] [--json] "<prompt>"',
      "  scopelock init [--repo <path>] [--target <gemini|claude|codex|agents|all>] [--design | --no-design]",
      "  scopelock remove [--repo <path>] [--target <gemini|claude|codex|agents|all>]",
      "",
      "Commands:",
      "  init                  Inject ScopeLock workflow instructions into IDE instruction file(s)",
      "  remove                Remove ScopeLock workflow instructions from IDE instruction file(s)",
      "",
      "Options:",
      "  -r, --repo <path>     Target repository path (defaults to current directory)",
      "  -t, --target <name>   IDE target for init/remove: gemini, claude, codex, agents, all (default: gemini)",
      "      --design          Force Design Director mode on (scan design DNA, ask design questions, emit craft spec)",
      "      --no-design       Disable Design Director mode (or mark designMode: \"off\" in init workflow block)",
      "      --json            Output JSON (non-interactive)",
      "  -h, --help            Show this help message",
      "",
      "Examples:",
      '  scopelock "add dark mode"',
      '  scopelock --design "build a billing settings screen"',
      "  scopelock init --target all",
      "  scopelock init --target claude --no-design",
      "  scopelock remove --target claude",
    ].join("\n"),
  );
}

function formatFullError(error: unknown): string {
  if (error instanceof Error) {
    const details: string[] = [];
    if (error.name === "AbortError" || error.name === "TimeoutError") {
      details.push(
        `Gemini API request timed out (${error.name}: ${error.message}). The model may be experiencing high demand — please retry.`,
      );
    } else {
      details.push(error.message || error.name);
    }
    if ("status" in error && typeof error.status === "number") {
      details.push(`Status: ${error.status}`);
    }
    if ("cause" in error && error.cause !== undefined) {
      const causeMsg =
        error.cause instanceof Error ? error.cause.message : String(error.cause);
      if (causeMsg && causeMsg !== error.message) {
        details.push(`Cause: ${causeMsg}`);
      }
    }
    return details.join("\n");
  }
  return String(error);
}

function failSpinner(s: SpinnerResult, error: unknown): never {
  s.stop("Failed");
  log.error(formatFullError(error));
  process.exit(1);
}

function isAbortOrCancelChoice(choice: string): boolean {
  const normalized = choice.trimStart().toLowerCase();
  return normalized.startsWith("abort") || normalized.startsWith("cancel");
}

async function promptForMissingIntent(): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error(
      'No prompt provided. Pass a prompt as an argument, e.g. scopelock "add dark mode".',
    );
  }

  const entered = await text({
    message: "What do you want to build or change?",
    placeholder: "e.g. add dark mode",
    validate: (value) => {
      if (!value || value.trim().length === 0) {
        return "Please enter a short description of what you want to build.";
      }
      return undefined;
    },
  });

  if (isCancel(entered)) {
    cancel("Cancelled.");
    process.exit(0);
  }

  return entered.trim();
}

function buildErrorPayload(error: unknown): { error: string; status?: number } {
  const payload: { error: string; status?: number } = {
    error: formatFullError(error),
  };
  if (error && typeof error === "object" && "status" in error && typeof error.status === "number") {
    payload.status = error.status;
  }
  return payload;
}

function assertValidRepoDir(repoPath: string): void {
  if (!fs.existsSync(repoPath)) {
    throw new Error(`Repository path does not exist: ${repoPath}`);
  }
  if (!fs.statSync(repoPath).isDirectory()) {
    throw new Error(`Repository path is not a directory: ${repoPath}`);
  }
}

function findMarkerSpan(content: string, filePath: string): { start: number; end: number } | null {
  const start = content.indexOf(SCOPELOCK_START_MARKER);
  const end = content.indexOf(SCOPELOCK_END_MARKER);

  if (start === -1 && end === -1) {
    return null;
  }
  if (start === -1 || end === -1 || end < start) {
    throw new Error(
      `Malformed ScopeLock marker block in ${filePath}. Expected both ${SCOPELOCK_START_MARKER} and ${SCOPELOCK_END_MARKER}.`,
    );
  }

  return {
    start,
    end: end + SCOPELOCK_END_MARKER.length,
  };
}

function upsertScopelockBlock(filePath: string, designMode: DesignMode): "created" | "updated" {
  const workflowBlock = buildWorkflowBlock(designMode);

  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, `${workflowBlock}\n`, "utf8");
    return "created";
  }

  const existing = fs.readFileSync(filePath, "utf8");
  const span = findMarkerSpan(existing, filePath);

  if (span) {
    const replaced = `${existing.slice(0, span.start)}${workflowBlock}${existing.slice(span.end)}`;
    fs.writeFileSync(filePath, replaced.endsWith("\n") ? replaced : `${replaced}\n`, "utf8");
    return "updated";
  }

  const nextContent =
    existing.trim().length === 0
      ? `${workflowBlock}\n`
      : `${existing.trimEnd()}\n\n${workflowBlock}\n`;
  fs.writeFileSync(filePath, nextContent, "utf8");
  return "updated";
}

function removeScopelockBlock(filePath: string): "not_found" | "no_block" | "updated" | "deleted" {
  if (!fs.existsSync(filePath)) {
    return "not_found";
  }

  const existing = fs.readFileSync(filePath, "utf8");
  const span = findMarkerSpan(existing, filePath);

  if (!span) {
    return "no_block";
  }

  const before = existing.slice(0, span.start).replace(/\s+$/, "");
  const after = existing.slice(span.end).replace(/^\s+/, "");

  if (before === "" && after === "") {
    fs.unlinkSync(filePath);
    return "deleted";
  }

  const nextContent = before && after ? `${before}\n\n${after}\n` : `${before || after}\n`;
  fs.writeFileSync(filePath, nextContent, "utf8");
  return "updated";
}

function runInitCommand(
  repoPath: string,
  target: IdeTarget,
  designMode: DesignMode,
  json: boolean,
): void {
  assertValidRepoDir(repoPath);
  const files = TARGET_FILE_MAP[target].map((fileName) => path.join(repoPath, fileName));
  const results = files.map((file) => ({
    file,
    status: upsertScopelockBlock(file, designMode),
  }));

  if (json) {
    console.log(
      JSON.stringify({ command: "init", target, designMode, repoPath, results }, null, 2),
    );
    return;
  }

  intro("ScopeLock");
  for (const res of results) {
    log.success(`${res.status === "created" ? "Created" : "Updated"} ${res.file}`);
  }
  outro(`Initialized ScopeLock instructions (target: ${target}, designMode: ${designMode})`);
}

function runRemoveCommand(repoPath: string, target: IdeTarget, json: boolean): void {
  assertValidRepoDir(repoPath);
  const files = TARGET_FILE_MAP[target].map((fileName) => path.join(repoPath, fileName));
  const results = files.map((file) => ({
    file,
    status: removeScopelockBlock(file),
  }));

  if (json) {
    console.log(JSON.stringify({ command: "remove", target, repoPath, results }, null, 2));
    return;
  }

  intro("ScopeLock");
  for (const res of results) {
    if (res.status === "deleted") {
      log.success(`Removed ScopeLock block and deleted empty ${res.file}`);
    } else if (res.status === "updated") {
      log.success(`Removed ScopeLock block from ${res.file}`);
    } else if (res.status === "no_block") {
      log.info(`No ScopeLock block found in ${res.file}`);
    } else {
      log.info(`Skipped missing ${res.file}`);
    }
  }
  outro(`Removed ScopeLock instructions (target: ${target})`);
}

function writeContractFile(repoPath: string, markdown: string): string {
  const contractPath = path.join(repoPath, CONTRACT_FILENAME);
  fs.writeFileSync(contractPath, markdown, "utf8");
  return contractPath;
}

function getDefaultDecisions(analysis: ClarificationResponse): IntentDecision[] {
  if (analysis.questions.length === 0) {
    return [];
  }
  return analysis.questions.map((q) => ({
    question: q.question,
    chosen: q.defaultOption,
  }));
}

async function runJsonMode(input: IntentInput): Promise<void> {
  const repoContext = groundRepo(input.repoPath);
  const analysis = await analyzeIntent(input, repoContext);
  const decisions = getDefaultDecisions(analysis);
  const compiled = await compileIntent(input, repoContext, decisions);
  const contractPath = writeContractFile(input.repoPath, compiled.markdown);

  console.log(
    JSON.stringify(
      {
        analysis,
        decisions,
        contract: compiled.contract,
        markdown: compiled.markdown,
        contractPath,
      },
      null,
      2,
    ),
  );
}

async function runInteractiveMode(parsed: CliArgs): Promise<void> {
  intro("ScopeLock");

  const rawPrompt = parsed.rawPrompt || (await promptForMissingIntent());
  const input: IntentInput = {
    rawPrompt,
    repoPath: parsed.repoPath,
    designMode: parsed.designMode,
  };

  const s = spinner();
  let repoContext: string;
  let analysis: ClarificationResponse;

  try {
    s.start("Grounding in repository & analyzing prompt...");
    repoContext = groundRepo(input.repoPath);
    analysis = await analyzeIntent(input, repoContext);
    s.stop("Repository grounded and intent analyzed");
  } catch (error) {
    failSpinner(s, error);
  }

  note(analysis.inferredContext, "Inferred Context");

  const decisions: IntentDecision[] = [];

  if (analysis.questions.length > 0) {
    for (const q of analysis.questions) {
      const selected = await select<string>({
        message: q.question,
        initialValue: q.defaultOption,
        options: q.options.map((option) => ({
          value: option,
          label: option,
          hint: option === q.defaultOption ? "default" : undefined,
        })),
      });

      if (isCancel(selected)) {
        cancel(`Cancelled. No ${CONTRACT_FILENAME} was written.`);
        process.exit(0);
      }

      if (isAbortOrCancelChoice(selected)) {
        cancel(`Cancelled ("${selected}"). No ${CONTRACT_FILENAME} was written.`);
        process.exit(0);
      }

      decisions.push({
        question: q.question,
        chosen: selected,
      });
    }
  } else {
    log.success("Prompt is already clear — no clarifying questions needed.");
  }

  if (decisions.some((d) => isAbortOrCancelChoice(d.chosen))) {
    cancel(`Cancelled before compiling. No ${CONTRACT_FILENAME} was written.`);
    process.exit(0);
  }

  let markdown: string;
  try {
    s.start("Compiling IntentContract...");
    const compiled = await compileIntent(input, repoContext, decisions);
    markdown = compiled.markdown;
    s.stop("IntentContract compiled");
  } catch (error) {
    failSpinner(s, error);
  }

  const contractPath = writeContractFile(input.repoPath, markdown);

  console.log(`\n${markdown}`);
  outro(`Saved IntentContract to ${contractPath}`);
}

let jsonMode = process.argv.slice(2).includes("--json");

async function main(): Promise<void> {
  loadEnv();

  const parsed = parseArgs(process.argv.slice(2));
  jsonMode = parsed.json;

  if (parsed.help) {
    printUsage();
    return;
  }

  if (parsed.command === "init") {
    runInitCommand(parsed.repoPath, parsed.target, parsed.designMode, parsed.json);
    return;
  }

  if (parsed.command === "remove") {
    runRemoveCommand(parsed.repoPath, parsed.target, parsed.json);
    return;
  }

  if (parsed.json) {
    if (!parsed.rawPrompt) {
      throw new Error(
        'No prompt provided. Pass a prompt as an argument, e.g. scopelock --json "add dark mode".',
      );
    }
    await runJsonMode({
      rawPrompt: parsed.rawPrompt,
      repoPath: parsed.repoPath,
      designMode: parsed.designMode,
    });
    return;
  }

  await runInteractiveMode(parsed);
}

main().catch((error: unknown) => {
  if (jsonMode) {
    console.error(JSON.stringify(buildErrorPayload(error), null, 2));
  } else {
    log.error(formatFullError(error));
  }
  process.exit(1);
});
