---
name: dispatch-governance
description: "Partial Skill: invoke by name only — the Legate's routing brain — picks and executes a dispatch strategy for a role intent. Loaded in-session by the legate gateway, and by the headless-legate agent headless. Not triggered by users directly."
user-invocable: false
---

# Dispatch Governance

The judgment the `cyberlegion` CLI deliberately does not carry. The CLI is dumb hands — it never
auto-routes, never picks a backend, never invokes a Task tool itself. This governance is the one
place that judgment lives, loaded in-session by the `legate` gateway on a dispatch intent, and
realized headless by the `headless-legate` agent. Both loads run the exact same procedure below.

**Input:** an intent to fulfill role `R` with brief `B`, optionally expecting a result that
satisfies verdict schema `V`, and optionally the path `P` of an agent definition file. When the
caller supplies `P`, it is the definition to use; the by-name lookup is skipped.

## The brief's shape

Brief `B` states five things, and only these
([0011](https://cyber-uni.github.io/decisions/0011-goals-and-done-checks-are-settled/)):

1. **Goal**: the outcome the role is to reach.
2. **Done check**: a check on the outcome that can pass or fail, such as "the verify script exits
   0" or "the spec names the five parts". "Make it better" is not one.
3. **Proof**: what the unit brings back to show the check passed, such as a PR URL, a file path,
   or a CI run.
4. **Known**: the facts the caller already has, so the unit does not re-derive them.
5. **Constraints**: what the unit must not do or touch, and the actions it is or is not cleared
   to take.

The brief leaves out the how. Only the goal and the done check are settled. When the request
names a cause ("it fails because the cache is stale") or a method ("fix it by adding a retry"),
put it under **Known** as a hypothesis for the unit to test, not as an order, and tell the unit
to report evidence that contradicts it instead of following it. When the request gives no done
check that can pass or fail, ask for one (or return `needsInput` headless); do not invent one.

When the caller hands over a brief already written, check it against these five parts before
dispatching, and treat a method in it the same way.

The brief also tells the unit how its result comes back: as a short summary plus a pointer to
the proof (the PR URL, the file path), not raw output such as logs, diffs, or whole files. The
caller reads the summary and follows the pointer only when it needs the detail.

> **Running the CLI.** Every `node scripts/cyberlegion.mjs …` command below runs the `cyberlegion` CLI
> this plugin ships. The path is relative to this skill's own directory, not the working directory.

## 1. Resolve the agent definition

```bash
node scripts/cyberlegion.mjs agent resolve <R> --format json
```

When the intent carries a definition path `P`, resolve that file instead and do not look `<R>` up by
name (a definition a plugin ships is not under the project's `.agents/agents/`, so by name it is not
found):

```bash
node scripts/cyberlegion.mjs agent resolve --file <P> --format json
```

Everything below reads the same resolved def either way. Wherever a step passes `--agent <R>` to
`unit spawn`, pass `--agent-file <P>` instead when `P` was given, and the subagent path builds its
instruction from the def resolved from `P`.

Read `model`, `effort`, `harness`, `warm`, `interactive` off the resolved def. `warm` marks a role
that should run as a live peer session (not a fire-and-forget unit); `interactive` marks a role that
may need to grill the caller or converse over multiple rounds, not just return one result.

## 2. Probe the environment

```bash
node scripts/cyberlegion.mjs mux doctor --format json
```

Read whether a multiplexer was ancestry-discovered (tmux/herdr) — a **channel** strategy needs one
to open a pane in; its absence rules that strategy out regardless of what the agent def wants.

## 3. Pick exactly one strategy

| `warm` | `interactive` | mux present | Strategy |
|---|---|---|---|
| true | true | true | **channel** |
| true | true | false | **run-inline** |
| false or true | false | — | **subagent** |
| false | true | — | **error** — unroutable def |

- **channel** — warm, interactive, and a pane is available: spin up a live peer that can converse
  and mail back over rounds. Compose the primitives directly — no single CLI command does this:

  mint a thread id, weave it (and an instruction to reply on it) into brief `B`, then:

  ```bash
  node scripts/cyberlegion.mjs unit spawn --agent <R> --brief-file <B> --at <placement>   # or --agent-file <P> when given
  node scripts/cyberlegion.mjs mail await --thread <the-minted-thread-id> [--timeout <ms>] [--max-wait <s>]
  ```

  `unit spawn` launches the peer (its brief tells it what thread to reply on); `mail await` then
  blocks on that reply thread. Use `--at` to place the pane, `--timeout`/`--max-wait` to bound the
  wait; a `waiting` outcome at `--max-wait` means re-run `mail await` on the same thread to keep
  polling, not a failure.

  **The wake-matrix decision** (which sub-mode of channel to run) belongs here too, since the CLI
  carries no `selectWakePath` helper of its own:

  | Environment | Wake mode |
  |---|---|
  | Portable default (mux unknown, or nothing verified) | Bounded await — poll `mail await` with `--max-wait`, re-arming on `waiting` ("A-loop"). |
  | Claude Code, with an observable background task | Bounded await plus a background-task check-in ("A-prime") — same polling, but the harness's own background-task surface can short-circuit a wait. |
  | A live foreign session behind a **verified** multiplexer (`mux doctor` reports tmux/herdr, not `none`) | Doorbell — `unit nudge` the peer's pane, then `mail await` ("B"). |
  | Multiplexer is `none` | **Never** pick doorbell (B) — there is no pane to ring. Fall back to bounded await (A). |

- **run-inline** — the role is warm and interactive (needs a live back-and-forth), but there is no
  multiplexer to host a peer in. **Do not delegate.** Return a `run-inline` verdict and let the
  caller (the session that loaded this governance — e.g. the SDD conductor) do the work itself,
  in-session. A cold subagent is the wrong substitute here: it cold-reloads its whole context every
  round and holds no user channel, so a role that needs to converse cannot be served that way.

- **subagent** — the role is cold and one-shot (no live conversation expected, one result back).
  Realize it via `subagent-backend-governance`: resolve the agent def → the caller's **own** harness
  Task/subagent tool → the subagent's Task-result (its own final returned message) is the verdict.
  The CLI cannot invoke a Task tool itself — that is always the caller's own tool, never
  `cyberlegion`'s — and it collects nothing on the caller's behalf; there is no result file.

- **error (unroutable def)** — `interactive` with `warm` unset (`false`) has no strategy. A role that
  needs live back-and-forth (`interactive`) must be a live peer (`warm`); a cold one-shot must not be
  `interactive` (`subagent-backend-governance` is one-shot by design). So this pair is a **malformed
  def**, not a routing choice — **fail loud** here, naming the def and the contradictory tags, so the
  author fixes it. It is **not** a `needsInput` (that is for an under-specified task, not a bad def),
  and it is **never** silently swept into **subagent**. This is the Legate's judgment, not the CLI's:
  `agent resolve` reports the raw tags; only this governance holds the table that knows the pair maps
  to nothing.

The CLI never chooses between these on its own — `unit spawn` + `mail await` only run in this
sequence when this governance picked **channel**; the caller's Task tool only runs when it picked
**subagent**; picking **run-inline** means neither runs at all.

## The `subagent | channel` seam

This is the seam a dependent (e.g. SDD) references **by intent** — "dispatch a role
fulfillment and expect a verdict" — never by pinning `subagent` or `channel` as a literal command
name. The dependent states its intent (role, brief, verdict schema) and this governance decides the
mechanism; a dependent that hardcodes "always subagent" or "always channel" has broken the seam and
coupled itself to a mechanism instead of an intent.

## Result shape — DispatchResult

Every strategy resolves to one shape the caller can handle uniformly:

```jsonc
{
  "strategy": "subagent" | "channel" | "run-inline",
  "id": "<unit id, when one was spawned>",       // omitted for run-inline
  "verdict": "matched" | "waiting" | "timed-out" | "run-inline",
  "result": { /* the unit's summary plus pointer: the subagent's Task-result, or the mail-await reply body, as-is */ },
  "needsInput": ["<question>", "..."]   // present only when the callee could not complete
}
```

`result` is carried through unvalidated: this CLI has no verdict-schema check against `V` (there is
no `mail --verdict-schema`). It holds what the brief asked for, a summary plus a pointer to the
proof. A unit that returns raw output instead has not met its brief: still carry the result as-is,
and tell the caller the summary or pointer is missing.

`waiting` (channel path, `--max-wait` cap hit) and `timed-out` (channel path, `--timeout` elapsed)
are re-armable and terminal respectively — treat them the same way `mail await`'s own three
outcomes are treated; never silently retry past a `timed-out`. A `needsInput` result on the subagent
path means the unit hit its own leash and returned a needs-input result rather than guessing.

**How you relay that `needsInput` (or your own) is `relay-governance`, not this skill.** Report/ask
transport is keyed on the reporting agent's own lifecycle — a framed callee returns `needsInput` to
its caller; a bare cron session with no frame pushes mail to the standing owner and exits. Load
`relay-governance` for the fork; this skill owns **strategy** choice (channel / run-inline /
subagent), relay owns how the result or an unanswerable question gets home.

## Retry a failed dispatch

When a dispatched unit fails, or returns a result that does not pass its done check, the retry is
a **fresh unit**: a new dispatch through steps 1 to 3, with a new brief. That brief keeps the five
parts and adds the failure evidence under **Known**:

- what the failed unit tried;
- the output or verdict that failed, as a summary plus a pointer, the shape a result takes;
- the done check it missed.

The retry does not reuse the failed unit's context. Do not `unit clear` the failed unit, or resume
it with `unit restart`, and brief it again: its context holds the path that failed, and the brief's
evidence carries what the retry needs from it.

Reuse the same unit only when its state is costly to move, such as a long build or a large loaded
context the retry truly needs. Then `unit clear` it (a cold context in the same pane and worktree)
or `unit restart` it (its conversation resumed), and say why in its brief and in the report to the
caller.

A higher model tier is for producing work only
([0013](https://cyber-uni.github.io/decisions/0013-model-choice-and-escalation/)). After two failed
attempts at producing work, the next fresh unit may run on a higher tier. A unit that judges or
measures work (a judge, a grader, a reviewer) never escalates: its retry runs on the same tier.

## Non-goals

- **No auto-routing in the CLI.** The CLI carries no `dispatch` command group at all — `unit spawn`,
  `mail await`, `unit nudge`, and the caller's own Task tool are invoked deliberately by this
  governance (or `subagent-backend-governance`), never by a `--backend auto` flag — no such flag
  exists.
- **No mid-flight strategy switch.** Once a strategy is picked for one dispatch, it runs to that
  strategy's own result; a failed subagent is not silently retried as a channel. A retry is a new
  dispatch, as [Retry a failed dispatch](#retry-a-failed-dispatch) says.
