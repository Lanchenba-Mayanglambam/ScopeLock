# ScopeLock

> Ground vague coding prompts in your repository, ask only the necessary clarifying questions, and compile a strict `# Intent Contract` before AI agents touch your code.

---

## Key Features

- **Repo-Aware Grounding:** Inspects `package.json` dependencies and a shallow directory tree (up to 3 levels) so agents never ask about stack details already visible in your project.
- **Dynamic Questioning (0–8 Questions):** Skips Q&A completely when a prompt is already unambiguous, or asks up to 8 targeted multiple-choice questions with smart defaults when critical unknowns remain.
- **Strict `# Intent Contract` Compilation:** Synthesizes your prompt, repo context, and chosen decisions into `.scopelock-contract.md` with explicit **Goal**, **Allowed Files**, **Locked Files**, **Decisions**, and **Acceptance Criteria**.
- **Multi-IDE Auto-Triggering:** Injects idempotent workflow blocks (`<!-- scopelock:start -->` / `<!-- scopelock:end -->`) into `GEMINI.md`, `CLAUDE.md`, and `AGENTS.md` via `scopelock init` and cleans them up with `scopelock remove`.
- **CLI + MCP Server:** Use interactively in the terminal, headlessly in scripts with `--json`, or over stdio via the `scopelock-mcp` MCP server (`analyze_intent` and `compile_intent`).
- **BYOK (`GEMINI_API_KEY`):** Runs directly with your Gemini API key (plus optional `GEMINI_MODEL` override) and built-in model fallback on transient errors or rate limits.

---

## Quick Start (Local Install)

```bash
git clone https://github.com/Lanchenba-Mayanglambam/ScopeLock.git
cd ScopeLock
npm install
npm run build
npm link
```

Configure your Gemini API key:

```bash
cp .env.example .env
# Edit .env and set GEMINI_API_KEY=your_gemini_api_key_here
```

Or export it in your shell:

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
      "command": "scopelock-mcp",
      "env": {
        "GEMINI_API_KEY": "your_gemini_api_key_here"
      }
    }
  }
}
```

> If you did not run `npm link`, set `"command": "node"` and `"args": ["/absolute/path/to/ScopeLock/dist/mcp.js"]`.

### Claude Code

```bash
claude mcp add scopelock -e GEMINI_API_KEY=your_gemini_api_key_here -- scopelock-mcp
```

### OpenAI Codex

```bash
codex mcp add scopelock --env GEMINI_API_KEY=your_gemini_api_key_here -- scopelock-mcp
```

---

## CLI Usage

```bash
# Interactive intent analysis & contract compilation (writes .scopelock-contract.md)
scopelock "add dark mode"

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

# Remove injected ScopeLock block (deletes the file if no other content remains)
scopelock remove --target all
```

### Options Reference

| Flag | Description |
| --- | --- |
| `-r, --repo <path>` | Target repository path (defaults to current working directory) |
| `-t, --target <name>` | IDE target for `init` / `remove`: `gemini`, `claude`, `codex`, `agents`, or `all` (default: `gemini`) |
| `--json` | Non-interactive mode; prints structured JSON to `stdout` and JSON errors to `stderr` |
| `-h, --help` | Print CLI usage help |

---

## How It Works

1. **`analyze_intent`:** Grounds your raw prompt in the target repo (`package.json` + file tree) and returns `inferredContext` plus `0`–`8` clarifying multiple-choice questions with smart defaults.
2. **User Decisions:** You pick answers interactively in the CLI/IDE (or `--json` auto-accepts the recommended defaults).
3. **`compile_intent` → Locked Execution:** Compiles a strict `# Intent Contract` (`.scopelock-contract.md`) specifying **Goal**, **Allowed Files**, **Locked Files**, **Decisions**, and **Acceptance Criteria** so coding agents execute within verified boundaries.

---

## License

[MIT](LICENSE)
