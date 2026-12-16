# ScopeLock

[![npm version](https://img.shields.io/npm/v/scopelock-mcp)](https://www.npmjs.com/package/scopelock-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> Ground vague coding prompts in your repository, ask only the necessary clarifying questions, and compile a strict `# Intent Contract` before AI agents touch your code.

---

## Key Features

- **Repo-Aware Grounding:** Inspects `package.json` dependencies and a shallow directory tree (up to 3 levels) so agents never ask about stack details already visible in your project.
- **Design Director Mode (`--design` / `--no-design`):** Automatically activates for UI/frontend prompts (or stays opt-in/opt-out via `auto` | `on` | `off`), detects whether your repo is `greenfield` (establishes semantic design tokens first with a 2-step build order) or `existing` (reuses detected Tailwind/CSS tokens and UI primitives), and compiles designer-grade UI craft specs instead of generic AI layouts.
- **Dynamic Questioning (0–8 Questions):** Skips Q&A completely when a prompt is already unambiguous, or asks up to 8 targeted multiple-choice questions with smart defaults when critical unknowns remain.
- **Strict `# Intent Contract` Compilation:** Synthesizes your prompt, repo context, and chosen decisions into `.scopelock-contract.md` with explicit **Goal**, **Allowed Files**, **Locked Files**, **Decisions**, and **Acceptance Criteria**.
- **Multi-IDE Auto-Triggering:** Injects idempotent workflow blocks (`<!-- scopelock:start -->` / `<!-- scopelock:end -->`) into `GEMINI.md`, `CLAUDE.md`, and `AGENTS.md` via `scopelock init` and cleans them up with `scopelock remove`.
- **CLI + MCP Server:** Use interactively in the terminal, headlessly in scripts with `--json`, or over stdio via the `scopelock-mcp` MCP server (`analyze_intent` and `compile_intent`).
- **BYOK (`GEMINI_API_KEY`):** Runs directly with your Gemini API key (plus optional `GEMINI_MODEL` override) and built-in model fallback on transient errors or rate limits.

---

## Quick Start

**Prerequisite:** **Node.js 18+** and a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).

### Global Install (Recommended)

```bash
npm install -g scopelock-mcp
scopelock --help
scopelock init
```

### One-Off Run (Without Installing)

```bash
npx -p scopelock-mcp scopelock --help
```

Set your Gemini API key in your shell (or in a local `.env` file):

```bash
export GEMINI_API_KEY="your_gemini_api_key_here"
```

---

## MCP Setup for AI IDEs

### Antigravity (`mcp_config.json`)

Add `scopelock` to your Antigravity `mcp_config.json`:

```json
{
  "mcpServers": {
    "scopelock": {
      "command": "npx",
      "args": ["-y", "scopelock-mcp"],
      "env": {
        "GEMINI_API_KEY": "your_gemini_api_key_here"
      }
    }
  }
}
```

> If you installed globally (`npm install -g scopelock-mcp`), you can set `"command": "scopelock-mcp"` directly and omit `"args"`.

### Claude Code

```bash
claude mcp add scopelock -e GEMINI_API_KEY=your_gemini_api_key_here -- npx -y scopelock-mcp
```

### OpenAI Codex

```bash
codex mcp add scopelock --env GEMINI_API_KEY=your_gemini_api_key_here -- npx -y scopelock-mcp
```

> **MCP Tool Parameters:** Both `analyze_intent` and `compile_intent` accept an optional `designMode` parameter (`"auto" | "on" | "off"`, default `"auto"`). Pass `"off"` to bypass Design Director scanning, design questions, and `## Design System & Craft Spec`.

---

## CLI Usage

```bash
# Interactive intent analysis & contract compilation (writes .scopelock-contract.md)
scopelock "add dark mode"

# Explicitly enable or disable Design Director mode (default: auto)
scopelock --design "build a billing settings screen"
scopelock --no-design "update the button label on the settings page"

# Target a specific repository
scopelock --repo /path/to/repo "add rate limiting to /api/login"

# Non-interactive JSON mode (auto-accepts smart defaults, prints JSON to stdout, errors as JSON to stderr)
scopelock --json "add a --json flag to the CLI"
```

### Multi-IDE Instruction Files (`init` / `remove`)

```bash
# Inject ScopeLock MCP workflow instructions into GEMINI.md (default target: gemini)
scopelock init

# Target a specific IDE file or all supported IDEs
scopelock init --target gemini   # -> GEMINI.md
scopelock init --target claude   # -> CLAUDE.md
scopelock init --target codex    # -> AGENTS.md
scopelock init --target agents   # -> AGENTS.md
scopelock init --target all      # -> GEMINI.md, CLAUDE.md, AGENTS.md

# Opt out of Design Director mode project-wide in the injected workflow block
scopelock init --target all --no-design

# Remove injected ScopeLock block (deletes the file if no other content remains)
scopelock remove --target all
```

### Options Reference

| Flag | Description |
| --- | --- |
| `-r, --repo <path>` | Target repository path (defaults to current working directory) |
| `-t, --target <name>` | IDE target for `init` / `remove`: `gemini`, `claude`, `codex`, `agents`, or `all` (default: `gemini`) |
| `--design` | Force Design Director mode on (`designMode: "on"`) for CLI execution or `init` workflow block |
| `--no-design` | Disable Design Director mode (`designMode: "off"`) for CLI execution or `init` workflow block |
| `--json` | Non-interactive mode; prints structured JSON to `stdout` and JSON errors to `stderr` |
| `-h, --help` | Print CLI usage help |

---

## How It Works

1. **`analyze_intent`:** Grounds your raw prompt in the target repo (`package.json` + file tree) and returns `inferredContext` plus `0`–`8` clarifying multiple-choice questions with smart defaults.
2. **User Decisions:** You pick answers interactively in the CLI/IDE (or `--json` auto-accepts the recommended defaults).
3. **`compile_intent` → Locked Execution:** Compiles a strict `# Intent Contract` (`.scopelock-contract.md`) specifying **Goal**, **Allowed Files**, **Locked Files**, **Decisions**, **Acceptance Criteria**, and (when Design Director is active) **Design System & Craft Spec**:

```markdown
# Intent Contract
## Goal
Build a billing settings view using semantic CSS tokens and an asymmetric split layout.
## Allowed Files / Locked Files
- Allowed: `src/app/globals.css`, `src/app/settings/billing/page.tsx` | Locked: `package.json`, `src/auth/*`
## Decisions
- **Theme mode?** -> Dark | **Layout composition?** -> Asymmetric split
## Acceptance Criteria
- [ ] Define semantic tokens in `src/app/globals.css` before building components; verify `npm run build`.
## Design System & Craft Spec
- **Typography & Hierarchy:** `Inter` + `JetBrains Mono`, sentence-case headings, no uppercase eyebrow kickers.
- **Color & Surface Architecture:** `--bg-canvas`, `--bg-surface`, `--border-subtle`, `--accent-primary` reserved for CTAs; no unrequested gradients.
- **2-Step Build Order (Greenfield):** 1) Define tokens in `globals.css`. 2) Build UI strictly with those tokens.
```

---

## License

[MIT](LICENSE)
