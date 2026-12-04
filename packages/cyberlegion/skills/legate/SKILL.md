---
name: legate
description: "Reaches other agent sessions: messages peers, reads the inbox, spawns, closes, and dispatches. Use it to send a message to a named peer or \"the pane on the right\", check your inbox, wait for a reply, list peers, spawn or close a peer session, or dispatch work to fulfill a role and get a verdict back."
argument-hint: "[message <peer> | inbox | await <thread> | who | spawn <agent> | close <unit> | dispatch <role> <brief>]"
---

# legate

The Legate — gateway skill for the Legion, the front door to agent session spawning, messaging, and dispatch.
It **classifies** the request and either runs the matching `cyberlegion` CLI call directly or hands
routing judgment to `dispatch-governance`. It is a **thin classifier**: it holds no production
logic, loads no governance except `dispatch-governance` on a dispatch intent, and writes no state of
its own.

> **Running the CLI.** Every `node scripts/cyberlegion.mjs …` command below runs the `cyberlegion` CLI
> this plugin ships. The path is relative to this skill's own directory, not the working directory.

## Doorbell vs mailbox

Two different primitives, never confused: a **nudge** (`unit nudge <ref>`) is a doorbell — by
default it rings a peer's pane with a turn that tells it to check its mail. A message's **payload
always lives in the mailbox** (`mail send`, or the brief file `unit spawn` drops for a new unit) — a
peer that receives a nudge reads its mail to learn *why* it was rung. Never put a message's payload
in a nudge; never skip the mailbox because a nudge already fired. The one exception is a relayed
decision, whose words `unit nudge --message` delivers as the turn itself; that rule belongs to
`relay-governance`, not to this gateway.

## Classification map

| User intent | Handling |
|---|---|
| Send a message to a named peer, "the pane on the right", a claude/cursor peer | `node scripts/cyberlegion.mjs mail send --to <handle>` (or `unit nudge <ref>` first if the peer needs waking, then `mail send`); add `--blocked` only when your work waits on the recipient's answer, as `relay-governance` states |
| Check inbox / read unread mail | `node scripts/cyberlegion.mjs mail inbox` — `mail read <msg-id>` to peek, `mail ack <msg-id>` once handled |
| Spawn a new peer session | `node scripts/cyberlegion.mjs unit spawn --agent <name> ...` — cyberlegion owns worktree creation; pass `--cwd <dir>` only when the caller already has a directory to spawn into (e.g. reusing an existing worktree) |
| Close / tear down a peer session | `node scripts/cyberlegion.mjs unit close <id>` |
| Reset a warm peer's context to cold, keeping its pane | `node scripts/cyberlegion.mjs unit clear <ref>` — tears down nothing; use `unit close` to end the session. Not for retrying failed work: that is a re-dispatch |
| Retry work a dispatched unit failed, or whose result did not pass | **hand off to `dispatch-governance`**, whose retry rule dispatches a fresh unit |
| Wait for a threaded reply | `node scripts/cyberlegion.mjs mail await --thread <id>` |
| Watch mail as it streams in (observer, never acks) | `node scripts/cyberlegion.mjs mail watch` |
| List addressable peers | `node scripts/cyberlegion.mjs unit who` |
| Sweep dead peers | `node scripts/cyberlegion.mjs unit prune` |
| Onboard / set up cyberlegion (register the surfacing hook, bind the main owner pane, first-run setup) | **invoke the `init-cyberlegion` skill** — the interactive onboarding front door over `cyberlegion init` / `unit register --standing` / `attach` |
| Diagnose the environment (harness, multiplexer, pane, hub root) | `node scripts/cyberlegion.mjs mux doctor` |
| Register the surfacing hook by hand (low-level, explicit harness) | `node scripts/cyberlegion.mjs init --agent <harness>` — the `init-cyberlegion` skill wraps this; use directly only when scripting a known harness |
| Dispatch work to fulfill a role with a brief and expect a verdict back (routing judgment needed — which strategy, which agent def, warm vs cold) | **hand off to `dispatch-governance`** — do not compose `unit spawn`/`mail await`/the Task tool yourself |
| No user channel at all (unattended trigger, multi-unit fan-out) | **spawn the `headless-legate` agent** by name — it realizes this same gateway + `dispatch-governance` flow headless |

## Load the handling skill in-session

For an attended session (a user or peer session holds this gateway), classify and act directly —
spawn nothing. The one exception is a **dispatch** intent: routing which strategy to use (warm
channel, cold subagent, or run-inline) is judgment this gateway does not carry — load
`dispatch-governance` in-session and let it decide.

**Headless (no user channel): spawn `headless-legate`.** When this gateway is reached with no live
user or peer channel to relay through — an unattended scheduler, a multi-unit fan-out — spawn the
`headless-legate` agent by name. It is not a separate role: it is this same classify-then-route flow,
realized headless, batching `needs-input` instead of asking live.

## Boundaries

This skill never talks to the filesystem or another session directly — every mechanic is a
`cyberlegion` CLI call. It never chooses a dispatch strategy itself (that is
`dispatch-governance`'s one job) and never invokes a harness's Task/subagent tool (that is the
caller's own tool, used only inside `dispatch-governance`'s subagent path via
`subagent-backend-governance`).
