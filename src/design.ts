import fs from "node:fs";
import path from "node:path";
import type { DesignMode, DesignState, IntentInput } from "./schema.js";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "coverage",
  ".scopelock",
]);

const TAILWIND_CONFIG_NAMES = new Set([
  "tailwind.config.js",
  "tailwind.config.ts",
  "tailwind.config.mjs",
  "tailwind.config.cjs",
]);

const STYLESHEET_NAMES = new Set([
  "globals.css",
  "global.css",
  "index.css",
  "app.css",
  "styles.css",
  "main.css",
  "theme.css",
  "tokens.css",
]);

const FONT_ENTRY_NAMES = new Set([
  "layout.tsx",
  "layout.jsx",
  "layout.ts",
  "layout.js",
  "_app.tsx",
  "_app.jsx",
  "_document.tsx",
  "_document.jsx",
  "index.html",
  "main.tsx",
  "main.jsx",
  "app.tsx",
  "app.jsx",
]);

const UI_PRIMITIVE_REL_DIRS = [
  "src/components/ui",
  "components/ui",
  "app/components/ui",
  "src/ui",
  "packages/ui/src",
  "packages/ui",
];

const BOILERPLATE_STARTER_VARS = new Set([
  "--background",
  "--foreground",
  "--font-sans",
  "--font-mono",
]);

const UI_PROMPT_REGEX =
  /\b(ui|ux|frontend|front-end|layout|page|screen|view|dashboard|landing|sidebar|navbar|nav|header|footer|modal|dialog|drawer|popover|tooltip|card|table|form|button|input|select|dropdown|tabs|theme|dark\s*mode|light\s*mode|color|palette|accent|font|typography|spacing|css|tailwind|scss|sass|style|styling|styled|design|redesign|responsive|mobile|animation|transition|component|widget|mockup|wireframe|hero|pricing|onboarding|settings\s+page|profile\s+page|kanban|chart|toast|badge|avatar|skeleton|empty\s+state)\b/i;

const UI_FILE_EXTENSION_REGEX = /\.(?:tsx|jsx|css|scss|sass|less|vue|svelte|html)$/i;

export interface DesignDna {
  designState: DesignState;
  cssVariables: string[];
  tailwindTokens: string[];
  fontImports: string[];
  uiPrimitiveDirs: string[];
  inspectedFiles: string[];
}

export type ResolvedDesignContext =
  | { active: false; designMode: DesignMode }
  | { active: true; designMode: DesignMode; dna: DesignDna };

function collectMatchingFiles(
  rootDir: string,
  targetNames: Set<string>,
  maxDepth: number,
): string[] {
  const results: string[] = [];

  function walk(currentDir: string, depth: number): void {
    if (depth > maxDepth) {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          walk(path.join(currentDir, entry.name), depth + 1);
        }
        continue;
      }
      if (entry.isFile() && targetNames.has(entry.name.toLowerCase())) {
        results.push(path.join(currentDir, entry.name));
      }
    }
  }

  walk(rootDir, 0);
  return results.sort();
}

function readFileSafe(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function extractCssVariables(cssContent: string): {
  tokens: string[];
  hasThemeBlock: boolean;
  nonBoilerplateCount: number;
} {
  const hasThemeBlock = /@theme\b/.test(cssContent);
  const tokens: string[] = [];
  const seenNames = new Set<string>();
  let nonBoilerplateCount = 0;

  const varRegex = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;{}\n]+);/g;
  for (const match of cssContent.matchAll(varRegex)) {
    const name = match[1].trim();
    const value = match[2].trim();
    if (name.startsWith("--tw-") || seenNames.has(name)) {
      continue;
    }
    seenNames.add(name);
    if (!BOILERPLATE_STARTER_VARS.has(name)) {
      nonBoilerplateCount++;
    }
    tokens.push(`${name}: ${value}`);
  }

  return {
    tokens,
    hasThemeBlock,
    nonBoilerplateCount,
  };
}

function extractBalancedBlock(source: string, openBraceIdx: number): string | null {
  let depth = 0;
  for (let i = openBraceIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return source.slice(openBraceIdx + 1, i);
      }
    }
  }
  return null;
}

function extractTopLevelKeys(blockBody: string): string[] {
  const keys: string[] = [];
  let depth = 0;
  let token = "";

  for (let i = 0; i < blockBody.length; i++) {
    const ch = blockBody[i];
    if (ch === "{" || ch === "[" || ch === "(") {
      depth++;
      token = "";
      continue;
    }
    if (ch === "}" || ch === "]" || ch === ")") {
      depth = Math.max(0, depth - 1);
      token = "";
      continue;
    }
    if (depth === 0) {
      if (ch === ":") {
        const cleaned = token.trim().replace(/^['"]|['"]$/g, "");
        if (cleaned && /^[a-zA-Z0-9_-]+$/.test(cleaned)) {
          keys.push(cleaned);
        }
        token = "";
      } else if (ch === "," || ch === "\n") {
        token = "";
      } else {
        token += ch;
      }
    }
  }

  return keys;
}

function extractTailwindTokens(configContent: string): string[] {
  const tokens: string[] = [];
  const sectionRegex = /\b(colors|fontFamily)\s*:\s*\{/g;
  for (const match of configContent.matchAll(sectionRegex)) {
    const sectionName = match[1];
    const braceIdx = (match.index ?? 0) + match[0].length - 1;
    const body = extractBalancedBlock(configContent, braceIdx);
    if (!body) {
      continue;
    }
    const keys = extractTopLevelKeys(body);
    for (const key of keys) {
      tokens.push(`${sectionName}.${key}`);
    }
  }
  return Array.from(new Set(tokens));
}

function extractFontImports(content: string): string[] {
  const found: string[] = [];

  const nextFontRegex =
    /import\s*\{([^}]+)\}\s*from\s*["']next\/font\/(?:google|local)["']/g;
  for (const match of content.matchAll(nextFontRegex)) {
    const imports = match[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .join(", ");
    if (imports) {
      found.push(`next/font: ${imports}`);
    }
  }

  const fontSourceRegex = /["'](@fontsource\/[^"']+)["']/g;
  for (const match of content.matchAll(fontSourceRegex)) {
    found.push(match[1]);
  }

  const googleFontsRegex = /https:\/\/fonts\.googleapis\.com\/css2?\?[^"')\s]+/g;
  for (const match of content.matchAll(googleFontsRegex)) {
    const familyMatches = Array.from(match[0].matchAll(/family=([^&:]+)/g)).map((m) =>
      decodeURIComponent(m[1]).replace(/\+/g, " "),
    );
    found.push(
      familyMatches.length > 0 ? `Google Fonts: ${familyMatches.join(", ")}` : match[0],
    );
  }

  return Array.from(new Set(found));
}

function inspectUiPrimitiveDirs(rootDir: string): string[] {
  const results: string[] = [];

  for (const relDir of UI_PRIMITIVE_REL_DIRS) {
    const absDir = path.join(rootDir, relDir);
    if (!fs.existsSync(absDir)) {
      continue;
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(absDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) {
      continue;
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }

    const components = entries
      .filter((e) => e.isFile() && /\.(?:tsx|jsx|ts|js|vue|svelte)$/i.test(e.name))
      .map((e) => e.name)
      .sort();

    if (components.length > 0) {
      const preview = components.slice(0, 12).join(", ");
      const suffix = components.length > 12 ? `, +${components.length - 12} more` : "";
      results.push(`${relDir} (${preview}${suffix})`);
    }
  }

  return results;
}

/**
 * Scans a repository for Tailwind configs, global CSS tokens, font imports,
 * and UI primitive folders to classify whether it has an existing design system
 * or is greenfield.
 */
export function scanDesignDna(repoPath: string): DesignDna {
  const resolvedRoot = path.resolve(repoPath);
  const inspectedFiles: string[] = [];
  const cssVariables: string[] = [];
  const tailwindTokens: string[] = [];
  const fontImports: string[] = [];

  let hasCustomThemeBlock = false;
  let nonBoilerplateCssVarCount = 0;

  const tailwindFiles = collectMatchingFiles(resolvedRoot, TAILWIND_CONFIG_NAMES, 2);
  for (const file of tailwindFiles) {
    const rel = path.relative(resolvedRoot, file);
    inspectedFiles.push(rel);
    const content = readFileSafe(file);
    if (content) {
      tailwindTokens.push(...extractTailwindTokens(content));
    }
  }

  const cssFiles = collectMatchingFiles(resolvedRoot, STYLESHEET_NAMES, 3);
  for (const file of cssFiles) {
    const rel = path.relative(resolvedRoot, file);
    inspectedFiles.push(rel);
    const content = readFileSafe(file);
    if (!content) {
      continue;
    }
    const parsedCss = extractCssVariables(content);
    cssVariables.push(...parsedCss.tokens);
    nonBoilerplateCssVarCount += parsedCss.nonBoilerplateCount;
    if (parsedCss.hasThemeBlock && parsedCss.tokens.length > 0) {
      hasCustomThemeBlock = true;
    }
    fontImports.push(...extractFontImports(content));
  }

  const fontFiles = collectMatchingFiles(resolvedRoot, FONT_ENTRY_NAMES, 3);
  for (const file of fontFiles) {
    const rel = path.relative(resolvedRoot, file);
    if (!inspectedFiles.includes(rel)) {
      inspectedFiles.push(rel);
    }
    const content = readFileSafe(file);
    if (content) {
      fontImports.push(...extractFontImports(content));
    }
  }

  const uiPrimitiveDirs = inspectUiPrimitiveDirs(resolvedRoot);

  const uniqueCssVars = Array.from(new Set(cssVariables)).slice(0, 30);
  const uniqueTailwindTokens = Array.from(new Set(tailwindTokens)).slice(0, 25);
  const uniqueFontImports = Array.from(new Set(fontImports)).slice(0, 15);

  const hasExistingDesignTokens =
    nonBoilerplateCssVarCount >= 3 ||
    hasCustomThemeBlock ||
    uniqueTailwindTokens.length > 0 ||
    uiPrimitiveDirs.length > 0;

  return {
    designState: hasExistingDesignTokens ? "existing" : "greenfield",
    cssVariables: uniqueCssVars,
    tailwindTokens: uniqueTailwindTokens,
    fontImports: uniqueFontImports,
    uiPrimitiveDirs,
    inspectedFiles: inspectedFiles.slice(0, 20),
  };
}

/**
 * Determines whether a prompt is UI/frontend/styling-related when designMode is "auto".
 */
export function isUiFrontendPrompt(input: IntentInput): boolean {
  if (input.visual) {
    return true;
  }
  if (UI_PROMPT_REGEX.test(input.rawPrompt)) {
    return true;
  }
  if (
    input.activeFiles?.some((file) => UI_FILE_EXTENSION_REGEX.test(file)) &&
    /\b(add|build|create|update|fix|improve|make|refactor|change|show|render)\b/i.test(
      input.rawPrompt,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves whether Design Director mode should run for the given IntentInput,
 * performing repo Design-DNA scanning only when active.
 */
export function resolveDesignContext(input: IntentInput): ResolvedDesignContext {
  const mode: DesignMode = input.designMode ?? "auto";

  if (mode === "off") {
    return { active: false, designMode: mode };
  }

  const shouldActivate = mode === "on" || isUiFrontendPrompt(input);
  if (!shouldActivate) {
    return { active: false, designMode: mode };
  }

  return {
    active: true,
    designMode: mode,
    dna: scanDesignDna(input.repoPath),
  };
}

/**
 * Formats extracted Design-DNA metadata into a concise Markdown block for LLM grounding.
 */
export function formatDesignDnaSection(dna: DesignDna): string {
  const lines: string[] = [
    "## Design DNA",
    `- **designState:** \`${dna.designState}\``,
    `- **CSS Variables:** ${
      dna.cssVariables.length > 0
        ? dna.cssVariables.map((v) => `\`${v}\``).join(", ")
        : "None detected"
    }`,
    `- **Tailwind Theme Tokens:** ${
      dna.tailwindTokens.length > 0
        ? dna.tailwindTokens.map((t) => `\`${t}\``).join(", ")
        : "None detected"
    }`,
    `- **Font Imports:** ${
      dna.fontImports.length > 0
        ? dna.fontImports.map((f) => `\`${f}\``).join(", ")
        : "None detected"
    }`,
    `- **UI Primitive Folders:** ${
      dna.uiPrimitiveDirs.length > 0
        ? dna.uiPrimitiveDirs.map((d) => `\`${d}\``).join(", ")
        : "None detected"
    }`,
  ];

  if (dna.inspectedFiles.length > 0) {
    lines.push(
      `- **Inspected Styling Files:** ${dna.inspectedFiles.map((f) => `\`${f}\``).join(", ")}`,
    );
  }

  return lines.join("\n");
}

/**
 * Returns a single-line summary of designState and extracted tokens for inferredContext.
 */
export function formatDesignContextNote(dna: DesignDna): string {
  const tokenParts: string[] = [];
  if (dna.cssVariables.length > 0) {
    tokenParts.push(`CSS vars: ${dna.cssVariables.slice(0, 8).join(", ")}`);
  }
  if (dna.tailwindTokens.length > 0) {
    tokenParts.push(`Tailwind: ${dna.tailwindTokens.slice(0, 8).join(", ")}`);
  }
  if (dna.fontImports.length > 0) {
    tokenParts.push(`Fonts: ${dna.fontImports.slice(0, 4).join(", ")}`);
  }
  if (dna.uiPrimitiveDirs.length > 0) {
    tokenParts.push(`UI primitives: ${dna.uiPrimitiveDirs.join("; ")}`);
  }

  const tokenSummary =
    tokenParts.length > 0 ? tokenParts.join(" | ") : "no custom design tokens found";
  return `Design DNA (designState: ${dna.designState}): ${tokenSummary}.`;
}
