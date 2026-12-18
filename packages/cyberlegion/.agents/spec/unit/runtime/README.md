---
spec-type: behavioral
concept: [cyberlegion]
---

# unit runtime — stop, restart, and rebind a unit's session without losing the unit

## What

A **unit** is durable work: an id, a handle, an inbox, a brief, and usually a git worktree. Its
**runtime** is the live harness session running in a multiplexer pane. Before this node the only
way to end a runtime was `unit close`, which also deletes the worktree, the record, and the stored
brief. A controller that only wanted to replace a crashed or wedged session had to destroy the work
the session represented.

This node splits the two. `unit stop` ends the runtime and keeps the unit. `unit restart` gives the
unit a fresh runtime. `unit rebind` attaches a session a person started by hand. `unit show` reports
where the runtime is, whether it is alive right now, and which controls work on it — read-only, so
any number of clients (a dashboard, a controller, a person) can look without owning anything.
`unit close` stays the one destructive operation (`unit/lifecycle`).

**Why pending mail survives a stop.** A mailbox is keyed by the unit's id, never by its pane.
`stop` changes the pane, not the id, so it makes **no** mail-side change at all: retention follows
from where the mailbox is addressed, not from a special case in `stop`. The one registry rule this
needs is that a stopped unit is never pruned to `exited` (`unit/registry`), because a handle never
resolves to an exited unit.

**Key terms**

- **runtime** — the harness process in a pane, reached through a pane locator (`mux` + pane id).
- **stopped** — the record status meaning "no runtime, on purpose". The record has no pane, keeps
  everything else, stays addressable by handle, and is exempt from pruning.
- **liveness** — what the multiplexer says *now*: `live` (the backend lists the pane), `gone` (the
  backend answered and the pane is not in the list), `unknown` (no pane is recorded, or the backend
  gave no answer), `stopped`, or `exited` (from the recorded status). A standing or service record
  has no runtime and reports `none`.
- **activity** — what a live session is doing *now*: `working` (mid-turn), `idle` (waiting for its
  next prompt), `blocked` (waiting on a person, such as a permission prompt), `done` (finished a turn
  nobody has looked at, herdr's word), or `unknown` (no source reports the session). It is read, never
  recorded, and never guessed: `unknown` is never read as `idle`. See *Activity sources* below.
- **conversation** — the harness's own session id, which its SessionStart hook hands `mail hook` on
  stdin (`session_id`). The hook fires on every session start in the unit's pane — a fresh start, a
  resume, a `/clear` — and records the id on the unit's record, so the record follows the conversation
  the pane is in now.
- **resume** — a restarted session that reopens the unit's recorded conversation, so it keeps its
  context. It is told to continue its work.
- **rebrief** — a restarted session that starts with an empty context. It is told to read its brief
  again, and its pending mail is still in its inbox.

**Non-goals.**

- **Resuming a cursor conversation.** Cursor's hook id is not confirmed to be the chat id
  `cursor-agent --resume` takes, so a cursor unit always restarts fresh and is rebriefed.
- **Resuming without a recorded id.** A harness's "continue the latest conversation in this
  directory" (`claude --continue`, `codex resume --last`) is not used: a `--cwd` unit shares its
  directory with other sessions, and the latest conversation there may not be the unit's.
- **Supervising runtimes.** Nothing here watches a runtime or restarts it on its own. A controller
  decides; these verbs act.
- **A client owner.** No verb records which client is watching. Closing a dashboard therefore
  changes nothing about any runtime.
- **Service ownership.** A service's lease (`service` commands, ADR-0033) is a separate record. A
  stopped unit reads as not live, so a service it owned reads unhealthy; the lease is not changed
  by a stop.

### Backend recovery

| Backend | stop | restart | rebind |
|---|---|---|---|
| tmux | yes — kill the pane, verified by listing panes | yes — fresh window at the unit's cwd | yes — from inside a tmux pane |
| herdr | yes — close the pane, verified by listing panes | yes — fresh workspace or tab at the unit's cwd | yes — from inside a herdr pane |
| no multiplexer | no pane to stop; the record is marked stopped | refused — no backend can open a session | refused — the caller has no pane to bind |

A claude or codex unit whose record carries a conversation resumes it on restart; every other
restart is a fresh session plus a rebrief. A unit whose worktree or cwd is gone cannot be restarted: it needs a new unit
(`unit spawn`) and a new brief.

### Activity sources

Activity is read from the harness itself first, then from the multiplexer. Each source answers only
the sessions it can name; a unit no source names is `unknown`.

| Source | Harnesses | Matched by | Maps |
|---|---|---|---|
| Claude Code's session files, `$CLAUDE_CONFIG_DIR/sessions/<pid>.json` (else `~/.claude/sessions`) | claude, under any multiplexer or none | the unit's recorded conversation (`sessionId`) | `busy` → `working`, `waiting` → `blocked`, `idle` → `idle` |
| herdr's per-pane `agent_status` (`herdr pane list`) | every harness herdr integrates with: claude, codex, cursor, grok | the unit's herdr terminal id, so a moved pane still answers; else its pane id | verbatim |
| cyber-mux's `LivePane.agentStatus`, for any other multiplexer | whatever that multiplexer's feed reports | `<mux>:<pane id>` | verbatim |

A Claude session file outlives its session and its pid is reused, so a file counts only while its
process is the one that wrote it: the same pid namespace (`pidDomain`), the pid alive, and the process
start time the file records (`procStart`) equal to the pid's own. tmux has no agent feed, and Codex,
Cursor, and Grok write no status of their own, so a non-Claude unit on tmux, or in no pane, is
`unknown`.

## Use Cases

**Actors**

- **A controller** (a project coordinator agent, a Command Center action) — wants a wedged or
  crashed runtime replaced while the work continues.
- **A person at the terminal** — wants to stop an agent for now and come back to it, or start the
  harness by hand (for example with its own resume flag) and have it be the same unit.
- **The harness's SessionStart hook** — runs `mail hook` in the unit's pane on every session start,
  and so is what records the unit's conversation.
- **An observing client** (a dashboard, a status view) — wants to show where each unit's runtime is
  and what can be done with it, and to reconnect after it restarts without disturbing anything.
- **Stakeholder: a peer sending mail** — never invokes these verbs, but its mail must not be lost or
  misdelivered because the recipient's runtime changed.
- **Stakeholder: whoever holds an old pane reference** — a stale locator must not reach a different
  session after a restart.

| Actor | Goal | Entry point |
|---|---|---|
| controller, person | end the session, keep the unit | `unit stop` |
| controller | replace the session, keep the unit | `unit restart` |
| person | make a hand-started session be this unit | `unit rebind` |
| observing client | see location, liveness, and controls | `unit show` |
| peer sending mail | mail reaches the unit across a stop | (no verb — `stop` makes no mail change) |
| stale-reference holder | an old pane never reaches the unit | (no verb — `stop`/`restart`/`rebind` drop the old pane pointer) |

### unit stop — end the runtime, keep the unit

- **Actor / goal:** a controller or a person wants the session gone and the work kept.
- **Entry point:** `unit stop <ref>` (id, handle, or worktree branch). It tears down the unit's pane,
  checks the backend no longer lists it, then marks the record `stopped`: no pane, pane pointer
  removed, and the id, handle, inbox, brief, worktree, and last-seen time unchanged. Reports the pane
  it tore down and whether the teardown was verified.
- **Extensions:**
  - the ref resolves to no unit → error; nothing changes.
  - the record is a standing or service record → refused; it has no runtime of its own.
  - the unit is the caller's own session → refused; the teardown would kill the command before it
    recorded anything.
  - the unit is already stopped → reports it as already stopped; nothing changes (safe to repeat).
  - no pane can be resolved for the unit → marked stopped; the result names no pane.
  - the backend still lists the pane after the teardown → error "stop did not take effect"; the
    record keeps its status and pane, so nothing claims a stop that did not happen.
  - the backend gives no pane list after the teardown → marked stopped, reported as **unverified**.
  - the teardown call itself fails but the pane is gone → treated as stopped (already gone).

### unit restart — a fresh runtime for the same unit

- **Actor / goal:** a controller wants a working session for this unit again, after a crash, a
  wedge, or a stop.
- **Entry point:** `unit restart <ref> [--no-wake] [--fresh]`. It stops a still-running session first
  (the same verified stop as above), opens a new session at the unit's cwd with the launch command
  the unit was spawned with (its harness's default when the record has none), binds the record to the
  new pane (status `active`, a new pane pointer, last-seen now), and rings the new session. The
  placement follows spawn's rule: its own workspace for a unit with a worktree, a tab for a `--cwd`
  unit. Reports the previous pane, the new pane, whether the session resumed, and whether the ring
  landed.
- **Resume or rebrief.** When the record carries a conversation and the harness resumes by id, the
  launch resumes it — claude appends `--resume <id>`, codex appends `resume <id>` — and the ring tells
  the session to continue its work, naming the brief in case it finds no earlier conversation.
  Otherwise the session starts empty and the ring tells it to read its brief. The resume runs only
  when the launch's first word is the harness's own command: a wrapper script may not take the
  harness's flags.
- **Surface trace:** `--no-wake` — a controller that will brief the unit by mail itself; skips the
  ring. `--fresh` — a controller replacing a session whose conversation is itself the problem (a
  wedged or overfull context); starts empty and rebriefs even when the conversation could resume.
- **Extensions:**
  - the ref resolves to no unit → error; nothing changes.
  - a standing or service record → refused.
  - the caller's own session → refused.
  - the record's harness is not in the launch map → refused before anything is torn down.
  - the unit's cwd no longer exists → refused before anything is torn down; the unit needs replacing.
  - the running session's stop does not take effect → error; nothing is opened.
  - opening the new session fails → error naming the unit as stopped and asking for a rerun; the
    unit keeps its inbox, brief, and worktree. This is how an **interrupted restart is recovered**: a
    second `unit restart` starts from the stopped unit.
  - the caller dies after the open but before its bind write → the new session binds itself. The
    launch line runs `unit rebind <id>` in the new pane, through the unit's CLI shim, before the
    harness starts. So the pane is never left running unbound, and nothing needs rerunning. The bind
    step needs the shim, so a caller that records no invocation (a library caller, not the CLI) gets
    none and relies on its own bind write.
  - the ring never completes → a warning on the result; the restart still succeeds (same rule as
    spawn's first-turn ring).
  - the unit was `exited` (its session ended without a `unit stop`) → refused before any teardown.
    The multiplexer resumes the agents it restores, so nothing is left for restart to revive, and
    `unit prune` deletes an exited unit with no worktree on disk (`unit/registry`). A session resumed
    by hand rejoins its unit through `rebind`.
  - the harness rejects the resume (the conversation is gone) and exits non-zero → the launch line
    falls back to the plain launch command, so the pane still gets a session. The ring already named
    the brief for this case.
  - the harness never ran the hook (no plugin, no `init`) → the record carries no conversation, and
    restart rebriefs a fresh session as before.

### unit rebind — make a hand-started session be this unit

- **Actor / goal:** a person who started the harness in a pane by hand wants that session to be the
  existing unit, with its inbox and brief, instead of a new one.
- **Entry point:** `unit rebind <ref>`, run inside the new pane. It binds the record to the calling
  pane (status `active`, a pane pointer to this pane, last-seen now) and drops the old pane pointer.
  The calling pane is the one `unit register` resolves: in herdr, the pane `herdr pane current`
  reports on herdr 0.8.2 or later, so a pane that moved is not mistaken for the stale
  `$HERDR_PANE_ID`, which can name another unit's pane; the env id otherwise.
- **Extensions:**
  - the ref resolves to no unit → error; nothing changes.
  - a standing or service record → refused.
  - the caller is in no tmux or herdr pane → refused; there is no pane to bind.
  - the calling pane's pointer names a different unit that is neither stopped nor exited → refused;
    rebind never takes a pane from another unit. A pointer left behind by an exited unit is taken over.
  - that unit is the caller's own, minted by a plain `unit register` (no brief, and no worktree that
    spawn leased), with no unread mail → the session leaves it (#284). This is the duplicate a session
    herdr resumed registers before it can find its unit. The unit it leaves becomes `stopped` with no
    pane and no conversation, so its handle and mail stay addressable and neither the pane nor the
    conversation finds it again; the rebound unit takes the caller's conversation. A unit spawn made,
    or one holding unread mail (or a mailbox that cannot be read), keeps the pane: refused.
  - the unit still has a live pane elsewhere → refused; stop it first, so two sessions never answer
    as one unit. A herdr record that carries its terminal id (`unit/registry`) is live while herdr
    lists that terminal under any pane id, so a unit whose pane moved still reads as live (#272).
  - the calling pane carries the unit's own terminal id → the unit's pane moved here; it is bound to
    this pane, not refused as running elsewhere.
  - in herdr, the bound pane locator records the calling pane's terminal id when herdr reports it.
  - the unit is already bound to the calling pane → success; nothing changes (safe to repeat).

### unit show — where the runtime is, and what works on it

- **Actor / goal:** an observing client wants the runtime's location, current liveness, and the
  controls it supports, and to see the same answer after reconnecting.
- **Entry point:** `unit show <ref>`. Prints the unit's id, handle, harness, recorded status, liveness
  probed now, activity read now (*Activity sources*), pane locator, cwd, worktree, shared worktree (a checkout the unit works in but does
  not own, `-` in TOON and `null` in JSON when it records none), recorded last-seen, and its
  supported controls. Writes
  nothing: the target's record is unchanged, and no client is recorded.
- **Controls are derived from the record and the backend, never from a pane's display name:**
  - `focus`, `nudge`, `read` — only when liveness is `live`;
  - `clear` — when `live` and the harness has an honest reset command;
  - `stop` — when a pane is recorded (`live`, `gone`, or `unknown` with a pane);
  - `restart` — when liveness is not `exited`, the harness is in the launch map, and the cwd exists;
  - `rebind` — when liveness is `stopped`, `exited`, or `gone`;
  - `close` — for any session record. A standing or service record reports no controls.
- **Extensions:**
  - the ref resolves to no unit → error.
  - the pane is gone but the recorded status says `active` → liveness `gone`; the status stays as
    recorded. Show observes; it never rewrites status or last-seen (no invented progress).
  - the backend gives no pane list → liveness `unknown`.

### No verb: mail across a stop

`stop` and `restart` touch nothing mail-side. A peer's pending mail stays unread in the unit's
inbox, a message sent to the unit's handle while it is stopped lands in that same inbox, and a
restarted session reads the same inbox.

## Control Flow

### stop

```mermaid
graph TD
  ST0["unit stop ref"] --> ST1{"ref resolves to a record?"}
  ST1 -- no --> ST1X["throw; nothing changes"]
  ST1 -- yes --> ST2{"standing or service record?"}
  ST2 -- yes --> ST2X["refuse: no runtime of its own"]
  ST2 -- no --> ST3{"the caller's own unit?"}
  ST3 -- yes --> ST3X["refuse: would kill the caller"]
  ST3 -- no --> ST4{"already stopped?"}
  ST4 -- yes --> ST4Y["report already stopped; nothing changes"]
  ST4 -- no --> ST5{"a pane resolved — record, else pane index?"}
  ST5 -- no --> ST9["mark stopped; the result names no pane"]
  ST5 -- yes --> ST6["tear the pane down; a teardown error is swallowed"]
  ST6 --> ST7{"the backend lists panes after the teardown?"}
  ST7 -- "yes, pane still listed" --> ST7X["throw: stop did not take effect; record unchanged"]
  ST7 -- "yes, pane absent" --> ST8["mark stopped, verified"]
  ST7 -- "no list" --> ST8U["mark stopped, unverified"]
```

"Mark stopped" is one write: status `stopped`, pane `null`, the pane pointer removed; the id,
handle, harness, cwd, worktree, brief, and last-seen are kept. Nothing mail-side is written.

### restart

```mermaid
graph TD
  RS0["unit restart ref"] --> RS1{"ref resolves to a record?"}
  RS1 -- no --> RS1X["throw; nothing changes"]
  RS1 -- yes --> RS2{"standing or service record?"}
  RS2 -- yes --> RS2X["refuse"]
  RS2 -- no --> RS3{"the caller's own unit?"}
  RS3 -- yes --> RS3X["refuse"]
  RS3 -- no --> RS3E{"recorded status exited?"}
  RS3E -- yes --> RS3EX["refuse before any teardown: spawn a new unit, or rebind a session resumed by hand"]
  RS3E -- no --> RS4{"harness in the launch map?"}
  RS4 -- no --> RS4X["refuse before any teardown"]
  RS4 -- yes --> RS5{"cwd exists on disk?"}
  RS5 -- no --> RS5X["refuse before any teardown: replace the unit"]
  RS5 -- yes --> RS6{"stopped?"}
  RS6 -- no --> RS7["run the stop flow"]
  RS7 -- "did not take effect" --> RS7X["throw; nothing is opened"]
  RS7 -- stopped --> RS8
  RS6 -- yes --> RS8{"open a session at cwd with the recorded launch — succeeds?"}
  RS8 -- no --> RS8X["throw: unit left stopped, rerun restart"]
  RS8 -- "yes, conversation recorded, harness resumes by id, launch is its own command, no --fresh" --> RS8R["launch resumes the conversation"]
  RS8R -- "the harness rejects the resume" --> RS8F["the plain launch runs: a fresh session"]
  RS8R --> RS9
  RS8 -- yes --> RS9["bind: new pane, status active, new pane pointer, last-seen now"]
  RS8 -- "yes, caller dies before RS9" --> RS8B["the new pane runs unit rebind id before the harness: bound to the new pane"]
  RS9 --> RS10{"--no-wake?"}
  RS10 -- yes --> RS10Y["ring nothing"]
  RS10 -- "no, resumed" --> RS11R["ring: continue, naming the brief"]
  RS11R --> RS11
  RS10 -- no --> RS11{"the brief ring completes?"}
  RS11 -- yes --> RS11Y["rung"]
  RS11 -- no --> RS11N["warning on the result; the restart still succeeds"]
```

The launch is the record's own `launch` when present, else the harness's default command (RS8).
A resumed launch is `<launch> <resume> || <launch>`, each half with its own PATH shim and mux env
prefix, so a rejected resume still opens a session (RS8F).
The typed launch line starts with `unit rebind <id>` through the unit's shim, so the new pane binds
itself whether or not the caller survives to RS9 (RS8B). When both binds run, they write the same pane:
`unit rebind` on a unit already bound to the calling pane changes nothing.

### rebind

```mermaid
graph TD
  RB0["unit rebind ref"] --> RB1{"ref resolves to a record?"}
  RB1 -- no --> RB1X["throw; nothing changes"]
  RB1 -- yes --> RB2{"standing or service record?"}
  RB2 -- yes --> RB2X["refuse"]
  RB2 -- no --> RB3{"the caller is in a tmux or herdr pane?"}
  RB3 -- no --> RB3X["refuse: no pane to bind"]
  RB3 -- yes --> RB4{"the unit is already bound to this pane?"}
  RB4 -- yes --> RB4Y["success; nothing changes"]
  RB4 -- no --> RB5{"this pane belongs to another unit that is not stopped or exited?"}
  RB5 -- yes --> RBL{"it is the caller's own unit, minted by unit register (no brief, no spawn-leased worktree), with no unread mail?"}
  RBL -- no --> RB5X["refuse: never take another unit's pane"]
  RBL -- yes --> RBLY["that unit := stopped, no pane, no conversation; the rebound unit takes the caller's conversation"] --> RBT
  RB5 -- no --> RBT{"the calling pane carries the unit's own herdr terminal id?"}
  RBT -- yes --> RB7
  RBT -- no --> RB6{"the unit has a live pane elsewhere? (by terminal id when the record carries one)"}
  RB6 -- yes --> RB6X["refuse: stop it first"]
  RB6 -- no --> RB7["bind: this pane, status active, pane pointer moved, last-seen now"]
```

### show

```mermaid
graph TD
  SH0["unit show ref"] --> SH1{"ref resolves to a record?"}
  SH1 -- no --> SH1X["throw"]
  SH1 -- yes --> SH2{"standing or service record?"}
  SH2 -- yes --> SH2Y["liveness none; no controls"]
  SH2 -- no --> SH3{"recorded status stopped or exited?"}
  SH3 -- yes --> SH3Y["liveness := that status"]
  SH3 -- no --> SH4{"a pane resolved?"}
  SH4 -- no --> SH4U["liveness unknown"]
  SH4 -- yes --> SH5{"the backend lists panes?"}
  SH5 -- no --> SH4U
  SH5 -- "yes, pane listed" --> SH5L["liveness live"]
  SH5 -- "yes, pane absent" --> SH5G["liveness gone"]
  SH3Y --> SHC["derive controls from liveness, harness, and cwd"]
  SH4U --> SHC
  SH5L --> SHC
  SH5G --> SHC
  SHC --> SHA["read the activity: the claude session file for the recorded conversation, else the multiplexer's feed for the pane, else unknown"]
  SHA --> SHW["print the record's worktree and shared worktree as recorded; write nothing"]
```

## Scenario map

Grouped by use case, 1:1 with [`runtime.feature`](./runtime.feature). `any` in **Path** is a
convergence claim.

### unit stop

| Edge | Path (Given) | Scenario |
|---|---|---|
| `ST8` | a unit with a worktree, a live pane, a stored brief | `stop tears down the session and keeps the unit's record, brief, and worktree` |
| `ST8` pane pointer | a unit whose pane pointer names its pane | `stop removes the unit's pane pointer` |
| `ST8` mail | a unit with unread mail and a live pane | `stop leaves the unit's pending mail unread in its inbox` |
| `ST8` addressability | a stopped unit addressed by handle | `mail sent to a stopped unit's handle lands in its inbox` |
| `ST7 -- pane still listed` | a live pane the backend keeps listing after teardown | `stop fails loud when the backend still lists the pane, leaving the record unchanged` |
| `ST8U` | a live pane, then a backend that gives no pane list | `stop reports an unverified stop when the backend gives no pane list` |
| `ST6` error → `ST8` | a pane whose teardown call fails, absent from the backend's pane list | `stop treats a teardown that fails on an already-gone pane as a verified stop` |
| `ST9` | a unit with no pane locator and no pane pointer | `stop marks a unit with no resolvable pane stopped and names no pane` |
| `ST4Y` | a stopped unit | `stop on an already-stopped unit changes nothing` |
| `ST3X` | the caller's own registered unit | `stop refuses the caller's own session` |
| `ST2X` standing | a standing record | `stop refuses a standing record` |
| `ST2X` service | a service endpoint record | `stop refuses a service endpoint` |
| `ST1X` | a registered unit and an unknown ref | `stop on an unresolvable ref errors and tears nothing down` |

### unit restart

| Edge | Path (Given) | Scenario |
|---|---|---|
| `RS9` from live | a live unit with a worktree | `restart replaces a live session and keeps the unit's id, handle, brief, and worktree` |
| `RS9` from stopped | a stopped unit | `restart opens a session for a stopped unit and binds it to the new pane` |
| `RS3EX` | an exited unit whose cwd exists | `restart refuses an exited unit and tears nothing down` |
| `RS8` recorded launch | a unit whose record carries a launch command | `restart launches with the command the unit was spawned with` |
| `RS8` no launch | a unit whose record carries no launch command | `restart falls back to the harness's default command when none was recorded` |
| `RS9` placement, worktree | a stopped unit with a worktree | `restart opens a unit with a worktree in its own workspace` |
| `RS9` placement, --cwd | a stopped unit spawned with --cwd | `restart opens a --cwd unit in a tab` |
| `RS9` stale reference | a live unit restarted | `after a restart the previous pane no longer resolves to the unit` |
| `RS11Y` | a stopped unit, no --no-wake | `restart rings the new session to read its brief` |
| `RS10Y` | a stopped unit, --no-wake | `restart --no-wake rings nothing` |
| `RS11N` | a stopped unit whose ring never completes | `a restart whose ring never completes still succeeds with a warning` |
| `RS8X` | a stopped unit, the backend's open fails | `a restart whose open fails leaves the unit stopped` |
| `RS8X` then `RS9` | a unit left stopped by a failed open | `a second restart recovers a unit left stopped by a failed restart` |
| `RS8B` | a stopped unit, the caller dies after the open | `a restart that dies after the open leaves the new session bound to the unit` |
| `RS7X` | a live pane the backend keeps listing after teardown | `restart opens nothing when the running session's stop does not take effect` |
| `RS5X` | a live unit whose cwd was deleted | `restart refuses a unit whose cwd no longer exists and tears nothing down` |
| `RS4X` | a live unit whose record names an unmapped harness | `restart refuses a harness outside the launch map and tears nothing down` |
| `RS3X` | the caller's own registered unit | `restart refuses the caller's own session` |
| `RS2X` standing | a standing record | `restart refuses a standing record` |
| `RS2X` service | a service endpoint record | `restart refuses a service endpoint` |
| `RS1X` | a registered unit and an unknown ref | `restart on an unresolvable ref errors and opens nothing` |
| `RS8R` claude | a stopped claude unit with a recorded conversation | `restart resumes a claude unit's recorded conversation` |
| `RS8R` codex | a stopped codex unit with a recorded conversation | `restart resumes a codex unit's recorded conversation` |
| `RS11` no conversation | a stopped unit with no recorded conversation | `restart rebriefs a fresh session when no conversation was recorded` |
| `RS8` cursor | a stopped cursor unit with a recorded conversation | `restart rebriefs a cursor unit even with a recorded conversation` |
| `RS8` wrapper | a stopped unit whose launch is not the harness's own command | `restart resumes nothing when the recorded launch is not the harness's own command` |
| `RS8` --fresh | a stopped unit with a recorded conversation, --fresh | `restart --fresh starts a fresh session despite a recorded conversation` |
| `RS11R` | a stopped unit with a recorded conversation and a brief | `a resumed restart rings the session to continue, naming its brief` |
| `RS8F` | a harness that rejects every resume | `a resume the harness rejects falls back to a fresh session` |

### conversation recording

| Edge | Path (Given) | Scenario |
|---|---|---|
| hook records | a unit bound to the calling pane, a hook input with a session id | `the session-start hook records the harness's conversation id on the calling unit` |
| hook by conversation | the calling pane's pointer naming another unit, a unit carrying the hook's session id (#284) | `the session-start hook never writes its conversation onto another unit's pane pointer` |
| hook ignores | a hook input that is empty, not JSON, or has no session id | `a session-start hook input with no conversation id records nothing` |
| CLI stdin | the CLI hook run with the harness's JSON on stdin | `the session-start hook records the harness's conversation id from its stdin` |

### unit rebind

| Edge | Path (Given) | Scenario |
|---|---|---|
| `RB7` | a stopped unit, a caller in an unbound herdr pane | `rebind binds a stopped unit to the calling pane` |
| `RB7` server | a stopped unit, the caller's env naming its herdr socket | `rebind records the server the calling pane is on` |
| `RB7` old pointer | an exited unit whose old pane pointer remains | `rebind drops the unit's old pane pointer` |
| `RB3Y` herdr | a stopped unit, a herdr pane whose `$HERDR_PANE_ID` is stale and names another unit's pane | `rebind binds the pane herdr reports when the env pane id went stale` |
| `RB4Y` | a unit already bound to the calling pane | `rebind to the pane the unit already holds changes nothing` |
| `RBLY` | the caller's own register-minted unit, no unread mail, holding the pane (#284) | `rebind moves a session off its own register-minted unit with no unread mail and stops that unit` |
| `RBL -- no` mail | the caller's own register-minted unit holding unread mail | `rebind refuses to leave the caller's own unit when that unit holds unread mail` |
| `RBL -- no` spawned | the caller's own unit carrying a brief or a spawn-leased worktree | `rebind refuses to leave the caller's own unit when spawn made that unit` |
| `RB5X` | a caller pane bound to another active unit that spawn made | `rebind refuses a pane that belongs to another unit` |
| `RB5 -- no` | a caller pane whose pointer names an exited unit | `rebind takes over a pane whose previous unit has exited` |
| `RB6X` | a unit whose own pane is still live, a different caller pane | `rebind refuses a unit that still has a live pane` |
| `RB6X` moved | a unit whose herdr terminal is listed under a new pane id, a different caller pane | `rebind refuses a unit whose herdr pane moved and is still live under a new id` |
| `RBT -- yes` | a unit whose herdr pane moved, the caller in that moved pane | `rebind from the pane a unit moved to binds that pane` |
| `RB7` terminal | a stopped unit, a caller in a herdr pane whose terminal id herdr reports | `rebind records the calling pane terminal id herdr reports` |
| `RB3X` | a stopped unit, a caller in no multiplexer pane | `rebind outside any pane refuses` |
| `RB2X` standing | a standing record, a caller in a pane | `rebind refuses a standing record` |
| `RB2X` service | a service endpoint record, a caller in a pane | `rebind refuses a service endpoint` |
| `RB1X` | a caller in a pane, an unknown ref | `rebind on an unresolvable ref errors and binds nothing` |

### unit show

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SH5L` | a unit whose pane the backend lists, harness claude | `show reports a live unit with its pane-driving controls` |
| `SH5G` | a unit recorded active whose pane the backend no longer lists | `show reports a gone pane without rewriting the recorded status` |
| `SH4U` no pane | an active unit with no pane locator and no pointer | `show reports unknown liveness for a unit with no pane` |
| `SHW` shared worktree | a unit owning no worktree that shares one | `show reports the worktree a unit shares apart from the one it owns` |
| `SHW` no shared worktree | a record with no shared worktree | `show reports no shared worktree for a record that lacks one` |
| `SH4U` no list | a unit with a pane, a backend giving no pane list | `show reports unknown liveness when the backend gives no pane list` |
| `SH3Y` stopped | a stopped unit | `show reports a stopped unit with restart and rebind but no pane controls` |
| `SH3Y` exited | an exited unit whose old pane the backend still lists | `show reports an exited unit with rebind but no pane controls or restart` |
| `SHC` clear | a live unit whose harness has no honest reset | `show omits clear for a harness with no honest reset command` |
| `SHC` restart | a stopped unit whose cwd was deleted | `show omits restart when the unit's cwd no longer exists` |
| `SH2Y` standing | a standing record | `show reports no runtime and no controls for a standing record` |
| `SH2Y` service | a service endpoint record | `show reports no runtime and no controls for a service endpoint` |
| `SHW` | any unit | `show leaves the target's record unchanged` |
| `SH1X` | a registered unit and an unknown ref | `show on an unresolvable ref errors` |
| `SHA` claude file | a unit whose recorded conversation a live claude session file reports busy | `show reports the activity a live claude session records for the unit's conversation` |
| `SHA` stale file | claude session files whose process is gone or whose pid was reused | `show ignores a claude session file whose process is not the one that wrote it` |
| `SHA` herdr terminal | a herdr unit whose terminal herdr lists under a new pane id with an agent status | `show reports herdr's agent status for the unit's terminal, following a moved pane` |
| `SHA` herdr pane | a herdr unit with no terminal id, its pane listed with an agent status | `show reports herdr's agent status by pane id when the record has no terminal id` |
| `SHA` precedence | a claude session file and herdr disagree | `show prefers the claude session's own status over the multiplexer's` |
| `SHA` unknown | a tmux unit, a pane-less non-claude unit, an unlisted pane, an unrecognized status | `show reports unknown activity when no source reports the unit` |
