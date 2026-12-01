# dispatch-governance

Partial Skill: invoke by name only — the Legate's routing brain. Not user-invocable — loaded by the `legate` gateway
in-session on a dispatch intent, and by the `headless-legate` agent when there is no user channel.

## When it loads

- The `legate` gateway classified a request as "dispatch work to fulfill a role and expect a
  verdict back."
- The `headless-legate` agent realizes the same flow headless.

## What it does

- Holds brief `B` to five parts (goal, a pass-or-fail done check, proof, what is known,
  constraints) with no how; a cause or method in the request goes in as a hypothesis to test.
  The brief asks for the result as a summary plus a pointer (PR URL, file path), not raw output.
- Resolves the target agent definition's `warm`/`interactive` tags (`cyberlegion agent resolve`).
- Probes the environment for a multiplexer (`cyberlegion mux doctor`).
- Picks exactly one of three strategies — **channel** (warm peer: `unit spawn` + `mail await`),
  **run-inline** (caller does the work itself), or **subagent** (cold, one-shot, via
  `subagent-backend-governance`) — and executes it by composing the `cyberlegion` CLI primitives.
- Folds in the wake-matrix decision (bounded await vs doorbell vs run-inline, gated on a verified
  multiplexer) that the CLI no longer encodes.
- Retries a failed dispatch, or one whose result did not pass, as a fresh unit whose brief
  carries the failure evidence; reuses the failed unit (`unit clear`, `unit restart`) only when
  its state is costly to move, and says why. A higher model tier is for producing work only, after
  two failures, never for judging or measuring it.
- Defines the `subagent | channel` seam a dependent (e.g. SDD) references by intent, never by
  a literal command name.

## What it does not do

- Never lets the CLI auto-route — there is no `--backend auto` flag, and no `dispatch` command
  group at all; `unit spawn`/`mail await`/`unit nudge` are composed here deliberately.
- Never invokes a harness's Task tool directly (that happens inside `subagent-backend-governance`,
  using the caller's own tool).
