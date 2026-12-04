# AGENTS.md

This file provides guidance to AI coding assistants when working with code in this repository.

## Skill Augmentations

When reading any `SKILL.md` file, always check whether a `SKILL.local.md` exists in the same directory. If it does, treat its contents as additional instructions that extend the base skill. Local augmentations take precedence over the base skill where they conflict.

## Commit Discipline

**Auto-commit rule:** When a unit of work is complete and verified, commit it immediately — do not wait for the user to ask. Batching multiple units into one commit, or finishing all work before committing, are both violations of this rule.

**Unit of work:** one coherent, independently revertable change — one domain's refactor, one feature, one bugfix, one test suite expansion for one concern, one config change. Never two unrelated concerns in the same commit. A TDD red-green-refactor cycle alone is not a commit boundary; commit when the full intended change is complete and tests pass. If the working tree has unrelated changes, leave them unstaged — commit the current unit first, then continue.

- Conventional Commits: `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`
- One concern per commit; never batch unrelated changes
- Stage only files for this unit: `git add <files>`, then verify with `git diff --cached`
- Never use `git add .`, `git add -A`, or `git add -p` (interactive commands agents cannot run)
- Never commit with red tests; run validation commands first

### References

- **`commit-work` skill** — staging, splitting, and message writing when committing

## Development Workflow

Before writing any production code, invoke the `test-driven-development` skill. This applies whether coding starts from a user request or from your own initiative after plan approval.

## Design Discussion

Design here is worked out by argument, not by presenting a finished plan. Proposals get
challenged on specifics, and that is the process working.

- **Recommend, don't enumerate.** Open design questions get prose with a clear
  recommendation and its reasoning. A menu of options pushes the thinking back onto the
  reader; multiple-choice prompts are a poor fit for questions still being framed.
- **Concede the specific point, not the whole position.** When a step in your reasoning
  is shown to be wrong, say which step and why, and keep what still stands. Retracting
  wholesale to end a disagreement destroys the useful part of the proposal and hides
  which claim actually failed.
- **Defend what holds.** Agreement that isn't earned is worse than disagreement — if the
  objection doesn't land, say so and explain why.
- **Explain intent when asked, rather than withdrawing.** "Why did you propose that?"
  is a request for the reasoning, not a signal to drop it.
- **Say which frame you are in.** A decision about how the system is *set up* is not a
  decision about how it *runs*. Carrying momentum from one into the other produces
  designs that answer the wrong question — check the frame before generalising a
  solution into an architecture.
- **Mark what is load-bearing.** Separate decisions that are expensive to unwind from
  ones that can be revisited cheaply, and say which is which.
- **Test each rung of a ladder before proposing it.** A layered scheme is only worth
  proposing if each layer catches what you claim; verify rather than assume, since a
  layer that appears to help while laundering the defect is worse than no layer.

Rejected proposals are recorded with their reasons in `docs/backlog.md` under
*Settled — do not re-derive*. Read it before re-proposing anything in that list.

## System context

This repo is one package of [cyber-civitas](https://cyber-civitas.github.io), the system its sibling packages compose into. The [layer architecture](https://cyber-civitas.github.io/architecture/layers/) and the [cross-package decisions](https://cyber-civitas.github.io/decisions/) are recorded there; a decision inside this repo cites them rather than restating them.

- The runtime may depend on cynapse; cynapse never depends on the runtime. Waking a session (spawn, nudge, doorbell) is this package's job, and the doorbell is an optional integration so runtime-only users never install cynapse ([0001](https://cyber-civitas.github.io/decisions/0001-runtime-depends-on-communication/)).
- Ownership leases and presence live here; advisory coordination claims live in cynapse ([0002](https://cyber-civitas.github.io/decisions/0002-claims-and-leases/)).
- Only the workspace adapter imports cyber-mux's worktree API; everything above it goes through the adapter ([0003](https://cyber-civitas.github.io/decisions/0003-worktrees-through-the-runtime/)).
- A service lease takes an opaque key from its caller and does not know what a project is ([0004](https://cyber-civitas.github.io/decisions/0004-opaque-service-keys/)).

## What This Repo Is

`cyberlegion` — harness-agnostic, MCP-free agent session spawning and messaging over the
filesystem (Claude Code, Cursor, Codex). One npm package, `packages/cyberlegion/` (published as
`cyberlegion`), carries two layers:

- `src/` — the CLI, powered by Commander: pure mechanism, no routing judgment.
- `skills/` and `agents/` — the agent plugin (the **Legate**) that composes the CLI's primitives into routing decisions, plus the `headless-legate` subagent that backs it.

The package root doubles as the plugin root, but the layers stay separate in concept — the CLI is
a general-purpose mechanism a routing layer builds on, and the plugin is one particular consumer
of it. Both layers stay free of `cyberfleet`'s persona names — a dependency does not name its
consumer's personas — and `pnpm cl check:metaphor-free` enforces that over the CLI's `src/` and
`.agents/spec/`, the plugin's `skills/` and `agents/`, and the plugin's project spec
(`.agents/specs/`). The plugin's skills are where cyberlegion's own Legion vocabulary (the Legate,
units) lives. Others bypass the Legate entirely: the
`cyberfleet` plugin's skills shell out to the `cyberlegion` CLI (`unit spawn`, `unit who`, `mail
send`) and reference no cyberlegion skill, because cyberfleet carries its own routing judgment.

It is deliberately **not** an MCP server. Coordination acts on filesystem state under a shared
hub root, through a shell command and skills, not through a remote API or a long-lived process.

### Plugin layout

Everything the plugin needs lives in `packages/cyberlegion/` and must stay listed in its
canonical `plugin.json`, or a client won't discover it, and in `package.json` `files`, or npm
won't ship it.

| Path | Read by |
| --- | --- |
| `plugin.json` | canonical Agent Plugins manifest — edit this one |
| `.claude-plugin/plugin.json` | Claude Code — generated by `universal-plugin plugin build`, never hand-edit |
| `.codex-plugin/plugin.json` | Codex — generated by `universal-plugin plugin build`, never hand-edit |
| `.plugin/pins.json` | the `init-cyberlegion` skill, at runtime (the CLI version it pins) |
| `skills/<name>/SKILL.md` | All of them (fixed location) |
| `agents/<name>.md` | Claude Code (and any client that reads Agent Plugins subagents) |
| `dist/cli.mjs` | `bin/cyberlegion.mjs`, at a source install — committed, see below |
| `bin/cyberlegion` | Claude Code, which puts `bin/` on the Bash PATH — the bare `cyberlegion` command; keep it executable |

After editing `plugin.json`, run `pnpm exec universal-plugin plugin build --root packages/cyberlegion`
and commit what it writes as-is — `biome.json` excludes the generated files, so never reformat them.

claude.ai and Cowork refuse to install a plugin with a top-level `bin/`, including one distributed
through claude.ai organization settings, so this plugin reaches Claude Code and the other harnesses
but not those channels. The skills never rely on `bin/` being on PATH; they run the CLI through their
`scripts/cyberlegion.mjs` forwarders.

`dist/cli.mjs` is the one build output in git. A marketplace install copies the package directory
from the repo, and no harness runs a build after the copy, so the bundled CLI has to be in the
checkout for the installed `bin` to run. `pnpm check:bundle` fails when a build changes the tracked
copy; it runs in `pnpm verify` and in the pre-commit hook, so after a change under `src/` (or a
dependency bump) stage the rebuilt `dist/cli.mjs` with it. Renovate PRs get it rebuilt by the shared
`dep-changeset` gate, called from `.github/workflows/code.yml` (its `rebuild-command` input).

`.claude-plugin/marketplace.json` at the **repo root** lists the plugin with a local directory
source (`./packages/cyberlegion`), so a marketplace install tracks the repo rather than the
last npm release. The build refolds this plugin's entry on every run, so its `keywords` and
`version` come from `plugin.json`; edit `name`, `owner`, `displayName`, `category`, and
`license` in the catalog itself. Version bumps flow from `packages/cyberlegion/package.json` through
`scripts/sync-plugin-version.mjs` into `plugin.json` on `pnpm version`, which then rebuilds the
vendor manifests.

## Commands

```
pnpm test                        # all package tests
pnpm cl test src/message.test.ts  # run one test file
pnpm check:suite                 # SDD spec-gate .feature form check over both spec trees
pnpm verify                      # lint + suite check + build + typecheck + test + plugin check + knip
pnpm build                       # compile to dist/
pnpm cl dev --help                # run the CLI from source (tsx)
pnpm web dev                     # run the docs site locally
```

`pnpm cl <script>` is the root shortcut for `pnpm run --filter=./packages/cyberlegion <script>`.

### The spec gate's suite check

The SDD spec gate's `.feature` form check (Gherkin validity, boolean-`Then` form, scenario
ordering) is the `skills/spec-gate/scripts/check-suite.mjs` engine shipped inside the `cyber-sdd`
package. Before cyber-sdd 0.7.3 it was `check-suite.mts` and imported the `gherkin-cli` parser, so
a skill copy installed with no `node_modules` beside it could not run it — and the gate's
fallback was to hand-check and say nothing, which let a gate read as fully checked when one of its
checks had never executed.

This repo therefore pins `cyber-sdd` as a devDependency and runs the engine itself through
`scripts/check-suite.mjs`, wired into `pnpm verify`. **A spec gate in this repo does not run the
engine out of the installed skill; it runs `pnpm check:suite`.** Every way the check can fail to
run — the package unresolvable, the engine missing from its path, a spec root moved or emptied,
the engine exiting clean without its success marker — is a non-zero exit with a `suite check did
not run` line, never a silent pass. The wrapper sweeps both spec trees (`.agents/specs` and
`packages/cyberlegion/.agents/spec`); a new spec root must be added to its `SPEC_ROOTS`.

## Layout

```
packages/cyberlegion/   the npm package — the CLI (src/) and the agent plugin (skills/, agents/)
apps/web/               Astro + Starlight docs site, deployed to GitHub Pages
docs/adr/               architecture decision records
.research/              background research dossiers behind ADRs and design decisions
scripts/                repo maintenance scripts
```

## Key Conventions

### Agent-friendly output

The CLI follows the [10 agent-CLI principles](https://github.com/kunchenguid/axi#the-10-principles). Keep new commands consistent:

- **Structured output** goes through `src/output.ts` (`emit`, `toonObject`, `toonList`); TOON is the default, `--format json` the escape hatch. Never branch on `process.argv` for format inside a command.
- **Empty states**: `toonList` is definitive on empty — it still emits the `name[0]{...}:` header plus a summary line, never a blank line.
- **Next steps and failures**: use `nextStep` / `fail` from `src/output.ts` to write to stderr; stdout carries only the machine result.
- **Global options**: `--space <path>` isolates the hub root; `--format <format>` selects `toon` (default) or `json`.

### Version

`src/cli.ts` reads the version it gives `.version()` from `packages/cyberlegion/package.json`
at runtime, through `new URL('../package.json', import.meta.url)`, which resolves the same from
`src/` and from the bundled `dist/`. Keep it a runtime read: importing the JSON would let the
bundler inline a copy that goes stale. `src/cli.test.ts` checks that `--version` reports the
manifest's version.

<!-- buddy-agent-harness:begin -->

Skills are canonical in `.agents/skills/` — create and edit them there.
`.claude/skills/` is a generated bridge to it; never write to it directly.
`CLAUDE.md` (and `apps/web/CLAUDE.md`) is a symlink to the `AGENTS.md` beside it, so
shared instructions belong in `AGENTS.md`; editing `CLAUDE.md` edits that file.

<!-- buddy-agent-harness:end -->
