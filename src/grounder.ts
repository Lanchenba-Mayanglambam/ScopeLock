import fs from "node:fs";
import path from "node:path";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "coverage",
]);

const MAX_TREE_DEPTH = 3;
const MAX_TREE_LINES = 120;

interface PackageSummary {
  name?: string;
  dependencies: string[];
  devDependencies: string[];
  malformed?: boolean;
}

function formatDependencyMap(deps: unknown): string[] {
  if (!deps || typeof deps !== "object" || Array.isArray(deps)) {
    return [];
  }
  return Object.entries(deps as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pkg, version]) => (typeof version === "string" ? `${pkg}@${version}` : pkg));
}

function readPackageSummary(rootDir: string): PackageSummary | null {
  const pkgPath = path.join(rootDir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(pkgPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { dependencies: [], devDependencies: [], malformed: true };
    }
    const pkg = parsed as Record<string, unknown>;
    return {
      name: typeof pkg.name === "string" ? pkg.name : undefined,
      dependencies: formatDependencyMap(pkg.dependencies),
      devDependencies: formatDependencyMap(pkg.devDependencies),
    };
  } catch {
    return { dependencies: [], devDependencies: [], malformed: true };
  }
}

function buildFileTree(rootDir: string): string[] {
  const lines: string[] = ["."];
  let truncated = false;

  function walk(currentDir: string, prefix: string, depth: number): void {
    if (depth > MAX_TREE_DEPTH || truncated) {
      return;
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    const visible = entries
      .filter((entry) => !(entry.isDirectory() && IGNORED_DIRS.has(entry.name)))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) {
          return a.isDirectory() ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      });

    for (let i = 0; i < visible.length; i++) {
      if (lines.length >= MAX_TREE_LINES) {
        truncated = true;
        return;
      }

      const entry = visible[i];
      const isLast = i === visible.length - 1;
      const connector = isLast ? "└── " : "├── ";
      const suffix = entry.isDirectory() ? "/" : "";
      lines.push(`${prefix}${connector}${entry.name}${suffix}`);

      if (entry.isDirectory() && depth < MAX_TREE_DEPTH) {
        const nextPrefix = prefix + (isLast ? "    " : "│   ");
        walk(path.join(currentDir, entry.name), nextPrefix, depth + 1);
        if (truncated) {
          return;
        }
      }
    }
  }

  walk(rootDir, "", 1);

  if (truncated) {
    lines[MAX_TREE_LINES - 1] = "... (truncated at 120 lines)";
  }

  return lines;
}

/**
 * Inspects a local repository's package metadata and shallow directory structure
 * and returns a concise Markdown summary for LLM grounding.
 */
export function groundRepo(repoPath: string): string {
  const resolvedRoot = path.resolve(repoPath);

  if (!fs.existsSync(resolvedRoot)) {
    throw new Error(`Repository path does not exist: ${resolvedRoot}`);
  }
  const stat = fs.statSync(resolvedRoot);
  if (!stat.isDirectory()) {
    throw new Error(`Repository path is not a directory: ${resolvedRoot}`);
  }

  const pkg = readPackageSummary(resolvedRoot);
  const treeLines = buildFileTree(resolvedRoot);

  const sections: string[] = [
    "## Repository Context",
    `- **Root:** \`${resolvedRoot}\``,
  ];

  if (pkg === null) {
    sections.push("- **Package:** No `package.json` found");
  } else if (pkg.malformed) {
    sections.push("- **Package:** `package.json` present (could not be parsed)");
  } else {
    sections.push(`- **Package:** \`${pkg.name ?? path.basename(resolvedRoot)}\``);
    sections.push(
      pkg.dependencies.length > 0
        ? `- **Dependencies (${pkg.dependencies.length}):** ${pkg.dependencies.map((d) => `\`${d}\``).join(", ")}`
        : "- **Dependencies:** None",
    );
    sections.push(
      pkg.devDependencies.length > 0
        ? `- **Dev Dependencies (${pkg.devDependencies.length}):** ${pkg.devDependencies.map((d) => `\`${d}\``).join(", ")}`
        : "- **Dev Dependencies:** None",
    );
  }

  sections.push(
    "",
    "### File Tree (up to 3 levels, max 120 lines)",
    "```text",
    ...treeLines,
    "```",
  );

  return sections.join("\n");
}
