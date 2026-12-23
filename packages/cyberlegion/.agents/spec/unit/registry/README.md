---
spec-type: behavioral
concept: [cyberlegion]
---

# unit registry — register, discover, and prune legion units

## What

The **registry** is the list of who is in the legion. A session registers itself, recovers its own
id on later calls without being told it, discovers the peers it can address, and reaps the ones
whose session is gone. All of it is records in the global hub (the `Store`); there is no server.

The registry also holds **standing** records: a durable inbox for a person (an owner), with no
session of its own, so an agent with nobody to report to — a cron-started session — can mail its
result and exit. A standing owner can have a **presence**: one live unit standing in for it.

**Key terms**

- **record** — one entry in the registry: id, handle, harness, cwd, worktree, a pane locator tagged
  with its multiplexer (tmux or herdr), status, and timestamps (`createdAt`, `lastSeen`).
- **terminal id** — herdr's `terminal_id` for a pane, carried on a herdr pane locator as `terminal`.
  herdr gives a pane a new pane id when it moves to another workspace but keeps its terminal id, so
  the terminal id is what identifies a herdr unit's pane across a move (#272). A record written
  before the field existed has none and is judged by its pane id alone.
- **server** — the multiplexer server a pane lives on, carried on a pane locator as `server`: the
  herdr socket (`$HERDR_SOCKET_PATH`, one per herdr session) or the tmux socket (the first field of
  `$TMUX`). A pane id is unique only within one server, since every herdr session has a `w1:p1`
  (#241). The locator's `session` is that server's session name: the herdr session the socket belongs
  to (`herdr session list --json`), or the tmux session holding the pane. Each is absent when it
  cannot be read. A tmux record written before `server` existed may carry its socket path under
  `session`.
- **pane pointer** — a pane-id → unit-id entry, written when a session registers inside a pane.
  It is how a later call finds its own id.
- **self id** — the caller's own unit id, recovered by `resolveSelfId`.
- **harness** — the agent program running the session: `claude`, `cursor`, `codex`, or `grok`.
  `grok` is one of those only when the `grok` executable resolves on PATH. When it does, a `cursor`
  input is not stored as `cursor`; it is the deprecated alias that records `grok`. When it does not,
  `cursor` is stored as `cursor` and the name `grok` is not a harness.
- **kind** — `session` (the default; a record with no `kind` field is a session, so records written
  before the field existed need no migration), `standing`, or `service` (a project service's
  endpoint, spec'd in [`service/endpoint`](../../service/endpoint/README.md)).
- **staleness window** — 15 minutes. A record with no pane is judged dead when its `lastSeen` is
  older than this.
- **standing record** — a session-independent, prune-exempt owner inbox, keyed by handle.
- **presence** — the one live unit bound as a standing owner's stand-in, so the owner's mail has
  someone who can act on it.
- **home** — an optional folder on a standing record, plus how to launch a session there (an agent
  definition or a harness), where a presence is spawned when mail arrives and none is live.
- **reconcile** — comparing the registry against the panes the multiplexer actually shows: **cull**
  records whose pane is gone, and **adopt** live harness panes that have no record.

**Non-goals.**

- Sending and reading mail (`mail/`).
- Spawning or closing a peer session (`unit/lifecycle`).
- Backend selection and placement (`mux/`), and the multiplexer probe itself — this node only
  *consults* it to gate a claim.
- Ringing a bound presence on delivery, and spawning one into the owner's home when none is live
  (`mail/doorbell`). This node only stores the home.
- Hook-based injection of mail into a harness turn (`mail/surface`).
- The human's read-pane pointer (`attach/`).
- Inferring the harness of a tmux pane for adoption — structurally deferred until tmux exposes a
  harness signal.
- Any persona or place name for the standing owner or for the unit that stands in for it. That is a
  higher-layer concern; this node knows only "standing owner", "presence", and "spawn capability".

This node owns the registry only: register, recover, discover, prune, reconcile (both its cull and
adopt halves), the standing owner's presence pointer, and the standing owner's home. The pointer is
also written by `mail/doorbell` when it binds (and, on a stuck trust prompt, unbinds) a presence it
spawned into the home, under the same presence lock `unit claim` takes.

**Provenance.** Migrated in CR-2 from `identity/` (register, whoami, who, prune, self-id, harness,
touch, standing) plus `session/`'s `list` scenario (`cyberlegion-cli-realign`, ADR-0024): the
registry half of `unit` — the instance registry a unit's identity always was.

## Use Cases

**Actors**

- **A session** (an agent in a harness) — wants to be findable and addressable, and to know its own
  id on every later call without carrying it.
- **Any CLI command run by a session** — needs the caller's own id, and keeps the caller's
  `lastSeen` fresh as a side effect.
- **A controller or peer** — wants the list of units it can address right now.
- **A person at the terminal** — wants a one-glance status of this session and the legion.
- **A maintainer of the hub** (a person, or a controller sweeping) — wants dead units marked dead
  and hand-opened harness panes made addressable.
- **A frameless agent** (a cron-started session with no parent) — wants to `mail send --to <owner>`
  and exit.
- **A person as standing owner** — wants one durable inbox, and a live unit acting for them — one
  that appears on its own when mail arrives and nobody is standing in.
- **Stakeholder: a mail sender** (`mail/`) — resolves handles through this registry; an owner report
  must never land in a dying session's inbox, and a name must never resolve to a dead unit.
- **Stakeholder: the multiplexer backends** (`mux/`) — supply `listPanes`, the bulk pane enumeration
  this node builds reconcile on.

### unit register — record who and where this session is

| | |
|---|---|
| Actor / goal | A session wants to be in the registry, addressable by handle. |
| Trigger | `unit register [--handle <name>] [--harness <h>]` |
| Outcome | A record (id, handle, harness, cwd, worktree, pane locator tagged with its multiplexer, status `active`, timestamps) is written; inside any multiplexer pane, a pane pointer too. The hub root is stamped with the tracked `config.json` marker on first use. |

Inside a git repository the record's `worktree` carries the checkout's root, its branch, and its
**primary root**: the repository's primary checkout, the same field `unit spawn` writes. A session
in a linked worktree runs in a folder named after the worktree, so the primary root is what a
lookup by repository (`unit focus --repo`) matches. Re-registering keeps an existing record's
worktree, and fills in its primary root when an older record lacks one.

The pane locator names the caller's **server** and its session name. `unit spawn` and `unit restart`
name the server the opener's env reaches, since the multiplexer opens the pane there, and `unit
rebind` names the calling pane's.

Registering is **safe to repeat per pane** (idempotent): from the same pane it keeps the same id and
refreshes the record rather than minting a second identity. Registration never happens implicitly.

Extensions:

- **The hub root cannot be written** — throws; no partial record is written.
- **No harness can be detected** — throws asking for `--harness` rather than guessing (see
  `detectHarness`).
- **An unrecognized `--harness`** — throws naming the names this machine accepts: `claude | cursor | codex`, and `grok` as well when the `grok` executable resolves on PATH. The name `grok` is one of those unrecognized names when the executable does not resolve.

Surface: `--handle` (else the existing handle, else the id's first 6 characters), `--harness` (else
detected). `--standing` switches to the next use case.

### unit register --standing — a durable owner inbox

| | |
|---|---|
| Actor / goal | A person, or whoever sets up the hub for them, wants an inbox that outlives every session. |
| Trigger | `unit register --standing --handle <name>` |
| Outcome | A record with `kind: standing`, an id **derived from the handle** (stable across calls, distinct from a random session id and from any pane pointer), and **no** pane. It is not pane-indexed, and `resolveSelfId` never resolves to it. |

Extensions:

- **Same handle again** — the same id, refreshed (idempotent per handle).
- **A live session already claims that handle** — the standing record is still written, with a
  warning.
- **No `--handle`** — lists the registered standing records only, without any session agents.

What else holds for a standing record, owned by the use cases named:

- `prune` **never** marks it exited: it has no pane and is exempt from the staleness window
  (`unit prune`).
- `who` lists it alongside sessions (`unit who`).
- When a session and a standing record share a handle, **recipient resolution prefers the standing
  record**, so an owner report never lands in a dying session's inbox (`resolveRecipient`).
- Sending to an unknown recipient still throws (fail-loud); it never auto-creates an owner.

### unit register --standing --home — where the owner's presence is spawned on demand

| | |
|---|---|
| Actor / goal | A person, or whoever sets up the hub for them, wants mail to the owner acted on even when no unit is standing in for it — above all mail from a sender with nobody watching, such as a cron job. |
| Trigger | `unit register --standing --handle <name> --home <dir> (--agent <def> \| --harness <h>)`; `--clear-home` drops it |
| Outcome | The standing record carries a **home**: an absolute folder plus how to launch a session there (an agent definition, or a bare harness). The delivery doorbell uses it to spawn a presence when none is live ([`mail/doorbell`](../../mail/doorbell/README.md)). |

The home is **its own field**, separate from the record's `cwd`. `cwd` is wherever the registering
process happened to run, rewritten on every refresh, so it cannot say where the owner lives. The
home changes only when a registration names `--home` or `--clear-home`.

Everything that can go wrong with a home is checked **here, when it is registered**, not at the
first delivery. A failure at delivery time can only be a warning on someone else's send, so a typo
caught then would surface late, to the wrong person.

Extensions:

- **A re-register naming neither `--home` nor `--clear-home`** keeps the home, and keeps the bound
  presence. Refreshing the inbox is not reconfiguring it.
- **The folder does not exist** — throws; nothing is written. cyberlegion creates no directory, the
  same rule `unit spawn --cwd` follows.
- **No launch named, or both `--agent` and `--harness`** — throws; nothing is written. A home needs
  exactly one way to launch a session. An agent definition already names its harness, so a second
  harness would be a conflict, not a refinement.
- **`--agent` names a definition that does not resolve from the home** — throws; nothing is written.
  The definition is looked up from the home, because that is where the spawn will look it up. The
  record stores the definition's **name**, not its contents, so an edit to the definition reaches the
  next spawn.
- **`--harness` names an unrecognized harness** — throws naming the names this machine accepts, and writes nothing. `grok` is unrecognized when its executable does not resolve on PATH. When it does, `--harness grok` stores `grok`, and `--harness cursor` stores `grok` and stderr says that cursor is deprecated.
- **The folder is the primary checkout of its repository** — throws; nothing is written. A spawned
  unit never works in the primary checkout (`unit/lifecycle`), and a presence spawned on demand is a
  spawned unit.
- **`--agent` or `--harness` without `--home`** on a standing registration — throws. A launch with
  nowhere to run it is not a home.
- **`--home` together with `--clear-home`** — throws; the two contradict.
- **A home flag (`--home`, `--clear-home`, `--agent`) without `--standing --handle`** — throws. Only a
  named standing owner has a home. A plain `unit register` still takes `--harness` for itself.
- **`--clear-home` on a record with no home** — a no-op, never an error.

Surface trace: `--home` needs exactly one of `--agent` / `--harness`; `--clear-home` takes neither and
excludes `--home`. All three apply only with `--standing --handle`.

### detectHarness — which harness is this session

| | |
|---|---|
| Actor / goal | `unit register` needs the harness without the caller always naming it. |
| Trigger | any caller that needs this session's harness: `unit register`, a standing home, `unit spawn`, `init`, and `realizeLaunch` |
| Outcome | The harness to store — `claude`, `cursor`, `codex`, or `grok` — and whether the input was the cursor alias. |

Detection returns that pair. It writes nothing. A command that called it (`unit register`, a
standing home, `unit spawn`, `init`, and reconcile) stores the harness and, when the alias flag is
set, says on stderr that cursor is deprecated. Stdout stays the machine result. `realizeLaunch`
uses the returned harness to build a launch command and does not speak; `unit spawn` is the command
that says the deprecation for that launch.

Detection is layered: an explicit `--harness`, then env vars, then — inside tmux — the pane's running
command (`tmux display-message … #{pane_current_command}`), matched as that command's name.

The `grok` executable on PATH is the switch. When it resolves, `grok` is a harness beside `claude` and
`codex`, and `cursor` is a deprecated alias of it: the returned harness is `grok` and the alias flag
is set. When the executable does not resolve, `cursor` is returned as `cursor` with the flag clear,
and the name `grok` is unrecognized. A pane command `grok` when the executable does not resolve is
not a harness signal.

What sets the alias flag, once the executable resolves: explicit `--harness cursor`, a `CURSOR*` env
key with no Grok Build session signal, and a pane command `cursor-agent`. What returns `grok` with the
flag clear: explicit `--harness grok`, the Grok Build session signal, and a pane command `grok` or
`agent`. The Grok Build session signal is whatever `detectHarness()` in `cyber-agentkit` counts as
grok (`GROK_AGENT=1`). Any other `GROK*` key, such as an exported `GROK_BUILD_API_KEY`, is not a
harness signal, so it cannot turn a Codex session into grok. The Grok Build session signal is read
before any `CURSOR*` key, so a session that carries both returns `grok` with the flag clear. When the
executable does not resolve, a pane command `agent` returns `cursor` with the flag clear, and the Grok
Build session signal is not a harness signal.

Extensions: an explicit name this machine does not accept throws, naming the names it does accept
(`claude`, `cursor`, `codex`, and `grok` only when the executable resolves). Nothing detected makes
`register` throw asking for `--harness`.

### resolveSelfId — recover this session's own id

| | |
|---|---|
| Actor / goal | Every command that acts as the caller needs the caller's id without being told it. |
| Trigger | any command that resolves its own identity |
| Outcome | In a multiplexer pane: the pane pointer's id. In **no** multiplexer pane at all: `$CYBERLEGION_AGENT_ID`. |

"My pane id" is resolved mux-agnostically through the shared current-pane helper: tmux
`$TMUX_PANE` or herdr `$HERDR_PANE_ID`, the `$CYBER_MUX_PANE` fast-path a spawn propagates, and the
legacy `$CYBERLEGION_MUX_PANE` transitionally. There is one source of truth per context and **no
shared bare `self` file** — self-id is always pane-keyed or explicit through the env var.

In a herdr pane the env id is checked against herdr's own `pane current`, and herdr's answer wins.
The env names the pane the shell was launched in, and herdr gives a pane a new id when it moves to
another tab or workspace while the shell keeps its launch-time `$HERDR_PANE_ID`. herdr pane ids
also recur on a hub, so a stale env id can name another unit's pane, and the caller would act as
that unit (#154). When herdr gives no answer, the env id stands. Before 0.8.2, `pane current`
answered another client's focused pane (herdr #2297), so an answer that differs from the env id is
trusted only when `herdr --version` reads 0.8.2 or later; an older or unreadable version keeps the
env id. `register` keys its record and
pane pointer by the same checked pane. tmux pane ids last as long as the pane and need no check.

herdr's `pane current` answer also names the calling pane's terminal id. When it does, the pane
pointer is checked against it: a pointer whose record carries a different terminal id is stale
(herdr handed the id to this pane after the unit's own pane moved away), and a pane with no pointer
may be one that moved. Either way the record bearing this terminal id is the caller. A pointer
whose record carries no terminal id is trusted as before. `register` records that terminal id on
the herdr pane locator, as `unit rebind` and `unit spawn` / `unit restart` do (`unit/runtime`,
`unit/lifecycle`).

**A resumed session finds its unit by its conversation (#284).** A device shutdown and herdr
resume give every pane a new terminal id and may hand pane ids out afresh, so neither the pointer
nor the terminal finds the unit again. The harness conversation id survives: herdr resumes the pane
with it, and reports it as the pane's `agent_session`. The caller's conversation is
`$CLAUDE_CODE_SESSION_ID` when the harness sets it, else the agent session herdr reports for the
calling pane. When the pane's record carries that conversation, the pointer stands. Otherwise the
unit that carries it is the caller (the most recently seen one, if a duplicate carries it too).
When no unit carries it, the pane answers as before, so a `/clear` in the same pane keeps its unit.
Standing and service records are never found by a conversation.

**A resumed pane keeps its unit even with no conversation known (#284).** When the pointer's record
carries a terminal id herdr no longer lists anywhere, the pane was resumed, not moved: a moved pane
keeps its terminal live under another pane id, and a resume keeps the pane id and gives it a new
terminal. The pointer's unit is then the caller, and `touch` records the new terminal id. A herdr
that gives no pane list cannot tell the two apart, and the pointer stays untrusted. `register` records the caller's
conversation, rebinds a unit found by it to the calling pane instead of minting one, and says on
stderr when it does mint one.

Extensions: an **unmapped pane** with no conversation a unit carries resolves to `undefined` and
does **not** fall back to `$CYBERLEGION_AGENT_ID`.

### touch — every call refreshes last-seen

| | |
|---|---|
| Actor / goal | The registry wants a recent `lastSeen` for every active caller, without asking callers to do anything. |
| Trigger | `who`, `prune`, the bare status, and every mail/unit command that resolves the caller's own identity |
| Outcome | The caller's `lastSeen` becomes now. |

Extensions: an unregistered caller — a no-op, never throwing (best-effort). `prune` reads
`lastSeen` only for a pane-less record; a pane-bound one is judged by its pane.

**A unit whose herdr pane moved heals its own record.** When herdr reports the calling pane and its
terminal id, and the caller's record is a herdr record, `touch` writes that pane id and terminal id
to the record and moves its pane pointer with it, so a unit that takes a turn after a move is found
by its new pane id (#272). The old pointer is dropped only while it still names this unit. A herdr
that does not report the calling pane leaves the record's pane as it was.

**A record with no server gets one (#241).** When the caller's own pane record names no server and
the caller's env names one, `touch` writes the server and its session name to the record, so a unit
recorded before `server` existed becomes placeable on its next command.

**A resumed session heals its own record (#284).** `touch` records the caller's conversation on its
unit. A unit found by its conversation from a pane it does not hold takes the calling pane (pane id,
terminal id, pane pointer) and is active again, so a session herdr resumed reaches its own mail on
its next command.

### unit whoami — print this session's own identity

| | |
|---|---|
| Actor / goal | A session wants to see which unit it is. |
| Trigger | `unit whoami` |
| Outcome | The caller's own record: id, handle, harness, status. |

Extensions: no self id yet — errors asking to run `unit register` first; a self id with no backing
record — errors.

### unit who — list the addressable peers

| | |
|---|---|
| Actor / goal | A controller or peer wants the units it can address. |
| Trigger | `unit who [--all] [--reconcile] [--same-server]`; top-level `who` is a plain alias |
| Outcome | A TOON list `units[N]{id,handle,harness,status,activity,pane,shared}:` plus a `<N> units` aggregate line, exit 0. `activity` is what the unit's session is doing now (`working`, `idle`, `blocked`, `done`, or `unknown`), read as `unit show` reads it (`unit/runtime`, *Activity sources*); `shared` is the root of the unit's shared worktree, else `-`; `--format json` lists the full records, each with its `activity`. |

`unit who` is the single list command: the old `session list` folded in here (CR-2 resolution #1).

Extensions:

- **Empty registry** — `0 units`, never an error.
- **Exited units** — filtered out by default; `--all` includes them.
- **Activity is read once per listing.** Claude Code's session files are read once, and each
  multiplexer that a listed unit has a pane on is asked once. A multiplexer no listed unit is on is not
  asked. The activity is never written to a record.
- **`--reconcile`** — runs reconcile, with adopt, before listing (see `unit who --reconcile`).
- **A unit's conversation is filled from herdr (#242).** Where a unit's SessionStart hook cannot
  run, nothing records its `conversation`. For a caller in a herdr pane, `who` reads `herdr pane
  list` once and gives every live herdr unit that has no conversation the `agent_session` herdr lists
  for its terminal, the id herdr resumes the pane with. A unit is matched by its terminal id only,
  never by its pane id, which herdr hands out again. A unit whose record names another server, a
  unit that already carries a conversation, an exited unit, and a standing or service record are left
  as they are. When no unit lacks a conversation, herdr is not asked. `conversation` stays optional:
  absent means unknown.
- **`--same-server`** — lists only units whose pane is on the caller's server: same multiplexer, same
  `server` (#241). A unit whose record names another server, the other multiplexer, no server, or no
  pane is left out, so a sweep never acts on a unit it cannot place. Outside a tmux or herdr pane, or
  when the caller's env names no server, it fails before listing.

### cyberlegion (bare) — a content-first status

| | |
|---|---|
| Actor / goal | A person wants a one-glance status rather than a help screen. |
| Trigger | `cyberlegion` with no subcommand |
| Outcome | A compact status — `self · harness · unread · units` — of this session's own identity, its unread count, and how many units are live. Exit 0 (AXI #8 content-first). |

Extensions: unregistered — still exit 0, with `self: -` and a register next-step; never
help-and-error.

### unit prune — mark dead units exited and delete what nothing can use

| | |
|---|---|
| Actor / goal | A maintainer wants dead units out of the addressable set, and the registry to hold only units that are live or still have work on disk. |
| Trigger | `unit prune [--dry-run]` |
| Outcome | Every non-exited record whose session is gone becomes `exited`, unless its session reads `working` or `blocked`. Then every exited unit that leaves no work on disk is deleted: its record, brief, mailbox, and the pane pointer that still names it. Then every exited unit that holds a worktree lease on a worktree whose work has landed has that lease released and is deleted the same way. Only the records it changed are returned, each tagged `exited` (marked and kept) or `deleted`, with the lease outcome (`released`, `lost`, or `-`). Last, every lease whose holder has no unit record is released or reported as kept. One TOON list, `pruned[N]{id,handle,pruned,lease,worktree,reason}:`, plus a `<N> pruned (<M> deleted)` aggregate, followed by `, <L> unrecorded leases (<K> kept)` when there are any. |

**Why an exited unit is deleted.** Nothing revives one: the multiplexer resumes the agents it
restores (herdr relaunches each Claude pane with `--resume <session id>`), `unit restart` takes only
a running or stopped unit (`unit/runtime`), and the mail left in an exited unit's inbox is dispatch
traffic about work it can no longer do — reports it sent live in their recipients' inboxes. An
exited unit whose **worktree is still on disk** is kept, because `unit close` (`unit/lifecycle`)
owns removing that worktree, and deleting the record would orphan it. A unit that never had a
worktree has nothing on disk and is deleted. So is one whose recorded worktree is its repository's
**primary checkout** (`worktree.root` equals `worktree.primaryRoot`, the test `unit close` uses): the
checkout always exists, but close never removes it, so there is nothing left for close to do. Prune
never touches that checkout.

**A unit that only shares a worktree** (`sharedWorktree`, recorded by a `--cwd` spawn or a register
into a checkout another unit owns) is kept while it is the **last record pointing at that worktree**,
the worktree is a linked worktree still on disk, and its work has **not landed**. Once the owner's
record is gone, that sharer is the only thing left that leads a consumer (a close-sessions sweep) to
the work, so deleting it would orphan the work. A record points at a worktree when it owns it
(`worktree.root`) or shares it (`sharedWorktree.root`), whatever its status. When several exited
sharers point at one worktree and no other record does, prune deletes all but one. The sharer is
deleted once the worktree is gone, once it is the primary checkout, once another record points at
it, or once its work has landed.

"Landed" is the worktree library's judgment, the one its `acquire` uses to recycle a worktree: the
checkout is clean (the spawn marker aside) and its branch has landed on the default branch
(`listWorktrees`' `merged` and `dirty` facts). `unit prune` asks it once per repository before the
synchronous pass. A worktree the library cannot judge (detached, no default branch) does not count
as landed. A library caller that calls `prune` without a `landed` judgment gets the same fail-closed
reading: no shared worktree counts as landed, so every last sharer of one on disk is kept;
`landedWorktrees` supplies the judgment `unit prune` uses.

**An exited unit that holds a worktree lease is released once its work has landed.** A unit whose
worktree spawn acquired from the worktree library holds a lease on it, and only `unit close` released
that lease. Prune keeps an exited unit whose own linked worktree is on disk, so a unit that exited
without a close held its lease for good, and the pool filled with leases held by finished work
(cyberfleet#237). Prune now does what close would for such a unit: it releases the lease through the
worktree library and deletes the record, leaving the checkout on disk for the library's next
`acquire` to recycle. It does so only when every one of these holds:

- the unit is `exited` — a running or stopped unit's lease is never touched;
- it holds a lease on its own linked worktree, still on disk — never on the primary checkout;
- no other record points at that worktree, owned or shared;
- the work there has landed: the checkout is clean (the spawn marker aside) and its branch is
  reachable from the default branch (the `landed` judgment above, now asked of owned worktrees too).
  A branch merged by squash with no forge signal does not count, so its lease stays.

The release runs before the record is deleted, so a release that throws leaves the record for a
retry. A release that finds the lock no longer carries this unit's lease reports `lost` and still
deletes the record: the worktree is clean and landed, so nothing is orphaned. Prune never removes
the checkout or its branch. Library callers get this pass as `releaseExitedLeases`; `prune` alone
does not release anything.

**A lease whose holder has no unit record is released once its work has landed.** Once a record is
gone, only the worktree's lock still names the lease, and no other pass would ever free it
(cyberfleet#237). Prune searches the repository it runs in and every repository a record names, read
before anything is deleted. A lock counts when it is the worktree library's lease, under its current
tag or the old `@cyberuni/agent-harness` one, and its holder is `cyberlegion:<id>` with no record for
`<id>`. A plain `git worktree lock` and another tool's lease are not cyberlegion's and are never
listed. The lease is released only when every one of these holds, and is otherwise reported `kept`
with the first one that fails:

- the worktree is linked, never the primary checkout, and its checkout is on disk;
- no record points at it, owned or shared;
- it is clean (the spawn marker aside), and git can tell;
- its work has landed, by the library's `merged` judgment;
- HEAD carries no commit that is on no remote, unless the default branch already holds it, as an
  ancestor or as a squash of the branch. A branch whose remote branch is gone counts as landed for the
  library even with later, never-pushed commits, and this keeps those;
- the lease was taken 15 minutes ago or more: `unit spawn` takes it before it saves the record;
- no live session works inside (the library's process probe), and the probe can tell.

Only the lease is released: the checkout and the branch stay. A pass after a release finds nothing to
do. A release that finds the lease already gone reports `lost`. A prune over an isolated hub
(`--space`, `$CYBERLEGION_ROOT`) has no record of the units outside it, so a holder recorded in the
global hub counts as recorded. A holder recorded only in some other hub cannot be seen; the rules
above are what protect it. Library callers get this pass as `releaseOrphanLeases`.

A record is judged dead when its pane is gone, or — for a record with **no pane** — when its
`lastSeen` is older than the staleness window. Liveness is checked **against the pane's own
multiplexer** — a tmux locator through `tmux has-session`/`list-panes`, a herdr locator through a
herdr pane-existence query — so a live herdr pane is never false-reaped by a tmux check, and the
reverse. `prune` reconcile-culls too, before judging each record.

**A herdr record that carries its terminal id is judged by that terminal, not its pane id.** herdr
gives a pane a new id when it moves to another workspace and keeps its terminal id, and herdr pane
ids recur, so the recorded pane id can be absent for a live unit or present for a dead one. A
record whose terminal herdr lists under some pane is live; when that pane id differs from the
record's, the record and its pane pointer follow it to the new id. A record whose terminal is
absent from a non-empty list is gone, even if its old pane id now names another terminal's pane. No
list at all decides nothing. `sessionLive` judges such a record the same way.

Extensions — each is a record `prune` leaves alone:

- **A live pane outranks the timer.** A pane-bound record is judged by its pane alone. A unit working
  for an hour without calling the CLI, or idle at its prompt, still has a live pane, and flipping it
  to `exited` would strand its handle; so its `lastSeen` is not consulted. The staleness window
  applies only to a record with no pane, which has nothing else to be probed by.
- **A multiplexer that cannot be queried proves nothing.** A pane reads as gone only on positive
  evidence: the existence probe fails *and* the pane's multiplexer answers with a non-empty pane
  list that does not contain it. When the multiplexer answers no pane list at all (server down,
  unreachable from this caller, a failed query), `prune` cannot rule the unit alive or dead and
  leaves it untouched — the same fail-closed rule `sessionLive` and `store/lock.ts` take on an
  ambiguous holder. The cost is that a record whose multiplexer is truly gone stays `active` until
  that multiplexer answers again (or the unit is closed); the alternative, reaping a possibly live
  unit and stranding its handle and mail, is the worse failure.
- **A stopped unit is never pruned.** `unit stop` (`unit/runtime`) leaves a record with status
  `stopped` and no pane, on purpose. Neither a pane check nor the staleness timer can say anything
  about a runtime that was ended deliberately, so `prune` skips it however old its `lastSeen` is.
  This is what keeps a stopped unit addressable by handle (a handle never resolves to an exited
  unit), and so what keeps its mail arriving while it has no session.
- **A standing record is never pruned** (see `unit register --standing`), nor is a service endpoint
  (`service/endpoint`).
- **`prune` never adopts** — the reaper never mints records.

Extensions of the delete step:

- **A stopped unit is never deleted**, with or without a worktree — the same rule that keeps it from
  being marked.
- **A pane pointer is dropped only while it still names the deleted unit.** A multiplexer may hand
  the pane id to another unit since (herdr ids repeat across sessions), and that unit's pointer
  stays. No pane is torn down: an exited unit's pane is gone or belongs to someone else.
- **A worktree gone from disk may still be registered with git.** The record is the last place that
  names its repository, so `git worktree prune` runs in the recorded primary checkout first, when it
  exists, as `unit close` does. Best-effort: there is nothing on disk left to lose.

**A unit whose session reads `working` or `blocked` is never marked exited, and its lease is never
released.** Its activity (`unit/runtime`, *Activity sources*) is read once before the pass. A pane
that looks gone is not proof that the session stopped: a Claude session that a person resumed in a
pane cyberlegion does not know still reports its conversation as busy. Such a unit stays as it is, so
cleanup never touches a session that may still be working or waiting on a person. `idle`, `done`, and
`unknown` change nothing: the pane judgment decides as before. A library caller passes the same
judgment as `busy`; without it, no unit counts as busy.

### unit prune --dry-run — report what is stale, change nothing

| | |
|---|---|
| Actor / goal | A person or a sweep (cyberfleet's close-sessions, an away-from-keyboard shutdown) wants to see which units and worktrees hold resources but no longer do work, and what would clean each up, before anything is removed. |
| Trigger | `unit prune --dry-run` |
| Outcome | A TOON list `stale[N]{kind,handle,worktree,activity,action,reason}:` plus a `<N> stale (<p> prune, <c> close, <r> remove, <k> keep)` aggregate; `--format json` lists the findings with `id` and `branch` too. Nothing is written: no record, no `touch`, no moved pane followed, no cynapse sync, no worktree touched. |

A finding is one of four **kinds**:

1. **`session-gone`** — a unit prune may judge (not standing, service, stopped, or exited) whose
   session prune would judge gone (the pane rules above; a moved herdr pane is live but not followed).
2. **`exited`** — a unit already marked exited.
3. **`landed-idle`** — an active unit whose session is not gone and whose own linked worktree's work
   has landed: its branch is merged (the library's `merged`), or the forge lists at least one pull
   request for the branch and none is open (`gh pr list`, one call per repository, asked only when a
   branch has not merged by git alone).
4. **`orphan-worktree`** — a linked worktree under its repository's `<repo>.worktrees/` folder that no
   unit record names, owned or shared, in any repository a unit's worktree is in. A worktree locked by
   anything but the library's lease (a person, another tool) is not cyberlegion's to judge and is left
   out; so is one leased to a holder whose record exists. The report also reads the repository it
   runs in.

Each carries the unit's **activity** (`unknown` for an orphan worktree) and an **action**:

| action | meaning |
|---|---|
| `prune` | `unit prune` does it now: marks a gone session exited, deletes an exited unit with no work on disk, releases the lease of an exited unit whose work landed, or releases a `cyberlegion:<id>` lease no record holds. |
| `close` | `unit close <handle>` would: prune never ends a live session or removes a worktree. A landed, clean, pushed, `idle` or `done` unit, or an exited unit whose unleased worktree landed. |
| `remove` | nothing needs the worktree: clean, landed, no commit on no remote, no live session inside (the library's process probe), and unleased, or under a lease of another holder that no record carries. No cyberlegion command removes a worktree no unit holds; this report is read-only first. A worktree whose checkout is gone is `remove` too: `git worktree prune` clears it. |
| `keep` | it must stay; `reason` says why. |

**The never-touch rules** decide `keep` before any other action:

- a unit whose activity is `working` or `blocked`;
- for `close`, a live unit of `unknown` activity: nothing says it stopped;
- a worktree with uncommitted changes, or one whose cleanliness git cannot tell;
- a worktree whose HEAD carries a commit no remote-tracking branch has (`git rev-list HEAD --not
  --remotes`), or one git cannot answer for;
- a worktree a live agent session works in, or one the process probe cannot read;
- a worktree whose work has not landed.

An orphan worktree under a `cyberlegion:<id>` lease with no record is judged by prune's own test:
`prune` when prune would release the lease, else `keep` with prune's reason.

An `exited` finding mirrors what `unit prune` does with that unit, so its `prune` actions are exactly
the units prune would delete or release; the rest are `keep` with prune's own reason (another record
points at the worktree, the last record pointing at unlanded work) or `close`.

### unit who --reconcile — cull and adopt against the live multiplexer

| | |
|---|---|
| Actor / goal | A maintainer wants the registry to match the panes that actually exist: dead records culled, hand-opened or hook-failed harness panes made listable, mailable, and dispatchable. |
| Trigger | `unit who --reconcile` (cull + adopt); `unit prune` (cull only) |
| Outcome | **Cull:** every non-standing, pane-bearing record whose pane is absent from the live set becomes `exited`. **Adopt:** every live pane with a detectable harness and no matching record gets one. The changes are returned. |

`--reconcile` mirrors `--all`, the settled seam that keeps `who` cheap by default. Reconcile probes
the live panes through the adapter's `listPanes` primitive.

Cull extensions:

- **Mux-scoped.** Reconcile enumerates only the multiplexer the caller is currently inside (tmux
  `list-panes -a` or herdr `pane list`) and never declares the *other* mux's records dead, since it
  cannot see them.
- **A `kind: standing` record** is never touched.
- **A record whose `pane` is `null`** cannot be pane-culled by enumeration; it is left to the
  staleness timer.
- **Outside any multiplexer pane** there is nothing to enumerate; nothing is culled.
- **An empty live set** culls nothing: the caller is itself inside a pane of that multiplexer, so an
  empty answer means the query failed, not that every pane died.

Adopt — a minted record binds pane → id, derives the handle, sets the harness, `status: active`,
`lastSeen` now. **Handle derivation (frozen rule):** the sanitized basename of the pane's reported
`cwd`; when the backend reports no cwd, the `id.slice(0, 6)` default.

Adopt extensions:

- **Detectable harness only.** The backend-reported agent string is passed to `detectHarness`. Reconcile
  stores the harness that call returns and, when the alias flag is set, says on stderr that cursor is
  deprecated. Anything `detectHarness` does not classify is **never** adopted.
- **tmux adoption is structurally deferred.** herdr's `pane list` exposes each pane's running agent;
  tmux's `list-panes` does not, so a tmux pane is never adopted.
- **Already bound.** A pane is matched — and never adopted — when its pane pointer resolves to an
  existing record, or any record of **any** status, exited included, bears that pane. So it is
  idempotent with cull: an already-bound live pane is never re-adopted, and a second reconcile mints
  no duplicate.
- **Bound to an exited record.** Never adopted. Resurrection is the in-pane session's own
  `unit register` (which recovers its id through the pane pointer), never reconcile's.
- **Under `prune`** — adopt does not run; `prune` stays cull-only.

### unit claim — bind a live unit as a standing owner's presence

| | |
|---|---|
| Actor / goal | A standing owner is durable but has no session, so it cannot take a turn. The person wants a live unit to stand in for them and act on what their mailbox delivers. |
| Trigger | `unit claim <handle>`; `--clear` unbinds; `--show` prints the bound unit or a definitive `none` |
| Outcome | The **caller's own unit** becomes that standing owner's presence: a per-standing-record singleton pointer. Last claim wins, so the pointer **moves** as the person moves between units, and exactly one unit is ever the presence. |

Extensions:

- **Unknown handle** — throws (fail-loud) and never auto-mints a standing record, for a claim and for
  `--clear` alike. The unknown-handle throw wins over `--clear`'s tolerance: `--clear` is forgiving
  about *nothing being bound*, never about *the owner not existing*, so a typo'd handle fails loudly
  instead of reporting a clear it never performed.
- **`--clear` with nothing bound** — a no-op, never an error.
- **The presence unit has exited** — reads as **no presence bound**, exactly as if none were ever
  claimed. The pointer records a unit id, and that unit can exit while the standing record never
  does, so the pointer is **resolved live**, not trusted: a name must never resolve to a dead reader
  — the same rule handle resolution already follows. Nothing self-heals the pointer; a stale claim
  is simply inert until re-claimed.
- **The caller reports no multiplexer** — cannot claim; throws and leaves the pointer untouched.
  A presence is only useful if it can act on what the mailbox delivers, and the caller's dispatch
  mechanism is its **own** multiplexer (this CLI has no subagent-spawning primitive by design —
  spawning is always the caller's). So the gate is a **checkable precondition**: probe the
  multiplexer (`mux`'s `probeMultiplexer`, which already honors the `CYBER_MUX=none` override). This
  is deliberately **not** an introspective carve-out about whether the caller is a subagent: a named
  subagent inside a real pane can spawn and may hold the presence, while a pane-less caller cannot
  regardless of how it was realized. Probe the capability; never ask the agent what it is.
- **The caller has no self id** — throws asking to run `unit register` first.

Binding a presence **neither creates nor requires a main pane.** The standing inbox (`unit register
--standing`), the human's read-pane (`attach`), and the standing owner's presence (`unit claim`) are
three independent pointers, minted independently. A presence is a **unit** standing in for the
person; the main pane is the **pane a human reads from**. They are frequently different, and neither
implies the other.

Surface: `--show` and `--clear` are alternatives to claiming; given together, `--show` wins.

### resolveRecipient — a handle names the standing record first

| | |
|---|---|
| Actor / goal | A mail sender (`mail/`) wants a handle to reach the reader who should get it. |
| Trigger | `mail send --to <id-or-handle>` and every other recipient lookup |
| Outcome | An id resolves to itself; a handle resolves among non-exited records, preferring the **standing** record when one shares the handle. |

Extensions: a handle that matches only exited records, or nothing, throws — it never falls through to
a corpse. A handle that two or more non-exited, non-standing records carry (with no standing record
among them) throws, naming each id — it never silently takes the first. Two same-named repositories
give their service endpoints the same handle (`service/endpoint`), and two sessions can register the
same `--handle`. `resolveAgent`, behind the verbs that take a unit ref, applies the same rule to a
handle before it tries a worktree branch.

### listPanes — the bulk pane enumeration

| | |
|---|---|
| Actor / goal | Reconcile needs every live pane the backend can see, in one call. |
| Trigger | a `SessionAdapter`'s `listPanes` — the counterpart to `paneExists`'s single targeted query |
| Outcome | Every live pane as `{ id, mux, harness?, cwd? }`. |

Extensions: herdr's `pane list` reports each pane's running agent, and a pane with no agent (a bare
or scaffold pane) is dropped. tmux's `list-panes -a` reports id, command, and cwd; the harness is not
directly knowable from tmux, so it is omitted.

## Control Flow

Each use case enters its own sub-graph. Several share pieces: `register` runs `detectHarness` and
`resolveSelfId`; `who`, `prune`, and the bare status run `touch` first; `prune` runs reconcile's cull.

### register

```mermaid
graph TD
  RG0["unit register [--handle] [--harness]"] --> RGH{"--home, --clear-home, or --agent given?"}
  RGH -- yes --> RGHX["throw: a home belongs only to a named standing owner; nothing written"]
  RGH -- no --> RG1{"hub marker stamped — hub root writable?"}
  RG1 -- no --> RG1X["throw; no record written"]
  RG1 -- yes --> RG2{"detectHarness"}
  RG2 -- "explicit, unrecognized" --> RG2T["throw, naming the names this machine accepts"]
  RG2 -- "nothing detected" --> RG2X["throw, asking for --harness"]
  RG2 -- detected --> RGDEP{"the resolver marked the cursor alias?"}
  RGDEP -- yes --> RGDEPY["stderr says cursor is deprecated"] --> RG3
  RGDEP -- no --> RG3{"self id resolves?"}
  RG3 -- yes --> RG4["reuse that id; keep the existing handle, createdAt, worktree, sharedWorktree, brief, spawnedBy — a kept worktree with no primary root gains this checkout's"]
  RG3 -- no --> RG5["mint a random id; handle := --handle or the id's first 6 characters"]
  RG5 --> RGS
  RG4 --> RGK{"the record owns a worktree?"}
  RGK -- yes --> RG6
  RGK -- no --> RGS{"the record shares a worktree, or another unit's record owns the cwd's checkout?"}
  RGS -- no --> RG5W["worktree := the cwd's git toplevel, its branch, and its primary checkout"]
  RGS -- yes --> RG5S["worktree := none; sharedWorktree := the cwd's checkout, naming the unit that owns it, if any"]
  RG4 --> RG6["write the record: status active, lastSeen now, pane locator tagged with its mux"]
  RG5W --> RG6
  RG5S --> RG6
  RG6 --> RG7{"in a tmux or herdr pane?"}
  RG7 -- yes --> RG8["write pane → id pointer"]
  RG7 -- no --> RG9["done; no pointer"]
```

### register --standing

```mermaid
graph TD
  SR0["unit register --standing [--handle]"] --> SR1{"--handle given?"}
  SR1 -- no --> SR1H{"a home flag given?"}
  SR1H -- yes --> SR1HX["throw: a home belongs only to a named standing owner"]
  SR1H -- no --> SR1L["list standing records only, with an 'N standing' aggregate"]
  SR1 -- yes --> SRH{"home flags? (checked in this order; the first that matches wins)"}
  SRH -- "--home with --clear-home" --> SRHC["throw: the two contradict; nothing written"]
  SRH -- "--agent or --harness, no --home" --> SRHN["throw: a launch needs --home; nothing written"]
  SRH -- "--clear-home" --> SRHD["home := none"]
  SRH -- none --> SRHK["home := the existing record's home, if any"]
  SRH -- "--home" --> SRH1{"the folder exists?"}
  SRH1 -- no --> SRH1X["throw: the home must already exist; nothing written"]
  SRH1 -- yes --> SRH2{"exactly one of --agent / --harness?"}
  SRH2 -- no --> SRH2X["throw: a home needs exactly one of --agent or --harness; nothing written"]
  SRH2 -- "--harness" --> SRH3{"a recognized harness?"}
  SRH3 -- no --> SRH3X["throw naming the names this machine accepts; nothing written"]
  SRH2 -- "--agent" --> SRH4{"the definition resolves from the folder?"}
  SRH4 -- no --> SRH4X["throw: no such agent definition from the home; nothing written"]
  SRH3 -- yes --> SRHAL{"resolver result for --harness"}
  SRHAL -- "grok, not the alias" --> SRHALG["home harness := grok; stderr does not say cursor is deprecated"]
  SRHAL -- "grok, the alias" --> SRHALC["home harness := grok; stderr says cursor is deprecated"]
  SRHAL -- "claude, cursor, or codex" --> SRH5
  SRHALG --> SRH5{"the folder is the primary checkout of its repository?"}
  SRHALC --> SRH5
  SRH4 -- yes --> SRH5
  SRH5 -- yes --> SRH5X["throw: refuses the primary checkout; nothing written"]
  SRH5 -- no --> SRH6["home := absolute folder + the agent name or the harness"]
  SRHD --> SR2
  SRHK --> SR2
  SRH6 --> SR2["stamp hub marker; id := 'standing-' + slug of the handle"]
  SR2 --> SR3["write: kind standing, pane null, no harness, status active, createdAt kept, presence kept, the resolved home; no pane pointer"]
  SR3 --> SR4{"a live non-standing record carries that handle?"}
  SR4 -- yes --> SR4W["warn that a live session already claims the handle"]
  SR4 -- no --> SR5["done"]
```

### detectHarness

```mermaid
graph TD
  HD0["detectHarness"] --> HD1{"--harness given?"}
  HD1 -- yes --> HD2{"a known name?"}
  HD2 -- no --> HD2X["throw, naming the names this machine accepts"]
  HD2 -- grok --> HD2G{"grok executable resolves on PATH?"}
  HD2G -- no --> HD2X
  HD2G -- yes --> HDGY["return grok, alias flag clear"]
  HD2 -- cursor --> HD2C{"grok executable resolves on PATH?"}
  HD2C -- no --> HD2Y["return cursor, alias flag clear"]
  HD2C -- yes --> HDCD["return grok, alias flag set"]
  HD2 -- "claude or codex" --> HD2Y2["that harness"]
  HD1 -- no --> HD3{"CLAUDECODE or CLAUDE_CODE_ENTRYPOINT set?"}
  HD3 -- yes --> HD3Y["claude"]
  HD3 -- no --> HDG{"Grok Build session signal, and grok resolves on PATH?"}
  HDG -- yes --> HDGY
  HDG -- no --> HD4{"any CURSOR* env key?"}
  HD4 -- yes --> HD4P{"grok executable resolves on PATH?"}
  HD4P -- no --> HD4Y["return cursor, alias flag clear"]
  HD4P -- yes --> HDCD
  HD4 -- no --> HD5{"any CODEX* env key?"}
  HD5 -- yes --> HD5Y["codex"]
  HD5 -- no --> HD6{"$TMUX_PANE set?"}
  HD6 -- no --> HD8["nothing detected"]
  HD6 -- yes --> HD7{"pane command is grok, agent, cursor-agent, codex, or claude?"}
  HD7 -- no --> HD8
  HD7 -- "command grok, and grok resolves" --> HDGY
  HD7 -- "command grok, and grok does not resolve" --> HD8
  HD7 -- "command agent, and grok resolves" --> HDGY
  HD7 -- "agent, and grok does not resolve" --> HD4Y
  HD7 -- "cursor-agent, and grok resolves" --> HDCD
  HD7 -- "cursor-agent, and grok does not resolve" --> HD4Y
  HD7 -- "codex or claude" --> HD7Y["that harness"]
```

### resolveSelfId

```mermaid
graph TD
  SI0["resolveSelfId"] --> SI1{"in a tmux or herdr pane? ($TMUX_PANE, $HERDR_PANE_ID, $CYBER_MUX_PANE)"}
  SI1 -- yes --> SIH{"herdr pane, and herdr >= 0.8.2 reports the calling pane?"}
  SIH -- yes --> SIHY["key by herdr's pane id"] --> SIC
  SIH -- no --> SIC{"the caller's conversation known, and the pane's record does not carry it?"}
  SIC -- yes --> SIC1{"a session unit carries that conversation?"}
  SIC1 -- yes --> SICY["that unit's id"]
  SIC1 -- no --> SI2
  SIC -- no --> SI2{"a pane pointer for this pane?"}
  SI2 -- yes --> SIT{"herdr named the terminal, and the pointer's record carries a different one?"}
  SIT -- no --> SI2Y["the pointer's id"]
  SIT -- yes --> SIT1
  SI2 -- no --> SIT0{"herdr named the terminal?"}
  SIT0 -- no --> SI2N["undefined — no fallback to the env var"]
  SIT0 -- yes --> SIT1{"a herdr record carries that terminal?"}
  SIT1 -- yes --> SITY["that record's id"]
  SIT1 -- no --> SIR{"the pointer's record carries a terminal herdr's pane list lacks?"}
  SIR -- yes --> SIRY["the pointer's id — a resumed pane"]
  SIR -- no --> SI2N
  SI1 -- no --> SI3{"$CYBERLEGION_AGENT_ID set?"}
  SI3 -- yes --> SI3Y["that id"]
  SI3 -- no --> SI3N["undefined"]
```

### touch

```mermaid
graph TD
  TC0["touch"] --> TC1{"self id resolves to a record?"}
  TC1 -- no --> TC1N["no-op; never throws, writes nothing"]
  TC1 -- yes --> TC2["lastSeen := now; conversation := the caller's, when known"]
  TC2 --> TCC{"found by its conversation from a pane it does not hold?"}
  TCC -- yes --> TCCY["pane, terminal, pointer := the calling pane; status := active"]
  TCC -- no --> TC3{"herdr reported the calling pane and its terminal, and the record is a herdr record?"}
  TC3 -- no --> TC3N["done"]
  TC3 -- yes --> TC4["pane id, terminal := herdr's; pane pointer moves with it"]
```

### whoami

```mermaid
graph TD
  WA0["unit whoami"] --> WA1{"self id resolves?"}
  WA1 -- no --> WA1X["error: run unit register first"]
  WA1 -- yes --> WA2{"a record for that id?"}
  WA2 -- no --> WA2X["error: self id has no record"]
  WA2 -- yes --> WA3["print id, handle, harness, status"]
```

### who

```mermaid
graph TD
  WH0["unit who or top-level who [--all] [--reconcile] [--same-server]"] --> WHS{"--same-server?"}
  WHS -- "yes, caller's server unknown or no pane" --> WHF["fail; exit non-zero"]
  WHS -- "yes, server known" --> WH1
  WHS -- no --> WH1["touch"]
  WH1 --> WH2{"--reconcile?"}
  WH2 -- yes --> WH2R["reconcile with adopt"]
  WH2 -- no --> WHC
  WH2R --> WHC["fill missing conversations from herdr's pane list (herdr caller only)"]
  WHC --> WH3{"--all?"}
  WH3 -- yes --> WH4["every record, any kind and status"]
  WH3 -- no --> WH5["every record except exited, any kind"]
  WH4 --> WHK{"--same-server?"}
  WH5 --> WHK
  WHK -- yes --> WHL["keep only records whose pane is on the caller's mux and server"]
  WHK -- no --> WH6["print units list (id, handle, harness, status, activity read once per listing, pane, shared) and 'N units'; exit 0"]
  WHL --> WH6
```

### bare status

```mermaid
graph TD
  BS0["cyberlegion (no subcommand)"] --> BS1["touch"]
  BS1 --> BS2{"self id resolves?"}
  BS2 -- no --> BS2N["self '-', harness '-', unread 0; register next-step"]
  BS2 -- yes --> BS2Y["self := handle, harness, unread := own unread count"]
  BS2N --> BS3["units := non-exited records; print; exit 0"]
  BS2Y --> BS3
```

### prune

```mermaid
graph TD
  PR0["unit prune"] --> PRD{"--dry-run?"}
  PRD -- yes --> PRDR["report findings: session-gone, exited, landed-idle, orphan-worktree, each with activity, action, reason; write nothing"]
  PRD -- no --> PRA["read every unit's activity once"]
  PRA --> PR1["touch"]
  PR1 --> PR2["reconcile, cull only — never adopt"]
  PR2 --> PR3{"per record: standing, service, exited, or stopped?"}
  PR3 -- yes --> PR3S["skip"]
  PR3 -- "no (a session, kind absent included)" --> PR4{"has a pane?"}
  PR4 -- no --> PR5{"lastSeen older than 15 minutes?"}
  PR5 -- yes --> PRB
  PR5 -- no --> PRK["keep"]
  PR4 -- yes --> PRT{"a herdr pane with a terminal id?"}
  PRT -- yes --> PRT1{"herdr answers a non-empty pane list?"}
  PRT1 -- no --> PRK
  PRT1 -- yes --> PRT2{"the terminal is in the list?"}
  PRT2 -- no --> PRB
  PRT2 -- yes --> PRT3["follow it: pane id and pointer := the listed pane id"] --> PRK
  PRT -- no --> PR6{"the pane's own mux says the pane exists?"}
  PR6 -- yes --> PRK
  PR6 -- no --> PR7{"that mux answers a non-empty pane list?"}
  PR7 -- no --> PRK
  PR7 -- yes --> PR8{"the pane is in the list?"}
  PR8 -- yes --> PRK
  PR8 -- no --> PRB{"its session reads working or blocked?"}
  PRB -- yes --> PRK
  PRB -- no --> PRX["mark exited; return it"]
  PRX --> PD0
  PRK --> PD0
  PR3S --> PD0
  PD0{"per record, after every mark: exited and not standing or service?"}
  PD0 -- no --> PDK["keep"]
  PD0 -- yes --> PD1{"its worktree is on disk?"}
  PD1 -- yes --> PD1P{"that worktree is the primary checkout?"}
  PD1P -- no --> PDK
  PD1P -- yes --> PDS
  PD1 -- "no (or never had one)" --> PDS{"shares a linked worktree still on disk?"}
  PDS -- no --> PD2
  PDS -- yes --> PDS1{"another record points at it, owned or shared?"}
  PDS1 -- yes --> PD2
  PDS1 -- no --> PDS2{"its work has landed?"}
  PDS2 -- no --> PDK
  PDS2 -- yes --> PD2{"records a primary checkout that exists?"}
  PD2 -- yes --> PD3["git worktree prune there"]
  PD2 -- no --> PD4
  PD3 --> PD4{"a pane pointer still names it?"}
  PD4 -- yes --> PD5["drop that pointer"]
  PD4 -- no --> PDX
  PD5 --> PDX["delete record, brief, mailbox; return it as deleted"]
  PDK --> RL0
  PDX --> RL0
  RL0{"per record, after every delete: exited, not standing or service, holds a lease on its own linked worktree on disk?"}
  RL0 -- no --> RLK["keep the lease"]
  RL0 -- yes --> RL1{"another record points at that worktree?"}
  RL1 -- yes --> RLK
  RL1 -- no --> RL2{"its work has landed?"}
  RL2 -- no --> RLK
  RL2 -- yes --> RL3["release the lease through the worktree library"]
  RL3 --> RLX["delete record, brief, mailbox; return it as deleted, with released or lost"]
  RLK --> OL0
  RLX --> OL0
  OL0{"per linked worktree, after every record: a cyberlegion lease whose holder has no record?"}
  OL0 -- no --> OLS["not listed"]
  OL0 -- yes --> OL1{"clean, landed, pushed or on the default branch, unnamed by any record, leased 15 minutes or more, and no session inside?"}
  OL1 -- no --> OLK["keep the lease; return it as kept, with the reason"]
  OL1 -- yes --> OL2["release the lease; return it as released or lost"]
```

The result is the reconcile changes plus every `PRX` tagged `exited`, except those `PDX` deleted,
plus every `PDX` tagged `deleted`, plus every `RLX` tagged `deleted` with its lease outcome (a unit
marked exited and then released is listed once, as `RLX`), plus every `OLK` and `OL2`, printed with a `<N> pruned (<M> deleted)`
aggregate.

### reconcile

```mermaid
graph TD
  RC0["reconcile (who --reconcile: adopt on; prune: adopt off)"] --> RC1{"caller in a tmux or herdr pane?"}
  RC1 -- no --> RC1N["no changes"]
  RC1 -- yes --> RC2["listPanes on the caller's mux"]
  RC2 --> RC3{"the list is non-empty?"}
  RC3 -- no --> RC3N["no changes — an empty answer is a failed query"]
  RC3 -- yes --> RC4{"per record: standing, service, exited, or stopped?"}
  RC4 -- yes --> RC4S["skip"]
  RC4 -- no --> RC5{"has a pane?"}
  RC5 -- no --> RC5S["skip — left to prune's timer"]
  RC5 -- yes --> RC6{"the pane is on the caller's mux?"}
  RC6 -- no --> RC6S["skip — the other mux is unseen"]
  RC6 -- yes --> RCT{"a herdr pane with a terminal id?"}
  RCT -- yes --> RCT1{"the terminal is in herdr's pane list?"}
  RCT1 -- no --> RC7X
  RCT1 -- yes --> RCT2["follow it: pane id and pointer := the listed pane id"] --> RC7K
  RCT -- no --> RC7{"the pane is in the live list?"}
  RC7 -- yes --> RC7K["keep"]
  RC7 -- no --> RC7X["mark exited; return it"]
  RC4S --> RC8{"adopt on?"}
  RC5S --> RC8
  RC6S --> RC8
  RC7K --> RC8
  RC7X --> RC8
  RC8 -- no --> RCE["return the changes"]
  RC8 -- yes --> AD1{"per live pane: the reported agent maps to a harness, by the same command-name rules as detectHarness?"}
  AD1 -- "no (every tmux pane: tmux reports no agent)" --> AD1S["skip"]
  AD1 -- yes --> AD2{"already bound — its pointer names an existing record, or any record of any status bears the pane?"}
  AD2 -- yes --> AD2S["skip — never re-adopted or resurrected"]
  AD2 -- no --> AD3{"the pane reports a cwd?"}
  AD3 -- yes --> AD3Y["handle := sanitized cwd basename"]
  AD3 -- no --> AD3N["handle := the new id's first 6 characters"]
  AD3Y --> AD4["mint: new id, pane pointer, that harness, status active, lastSeen now; return it"]
  AD3N --> AD4
```

### claim

```mermaid
graph TD
  CL0["unit claim handle [--show | --clear]"] --> CL1{"a standing record for the handle?"}
  CL1 -- no --> CL1X["throw: no standing owner; nothing minted, nothing changed"]
  CL1 -- yes --> CL2{"mode?"}
  CL2 -- "--show" --> CL3{"the presence unit exists and is not exited?"}
  CL3 -- yes --> CL3Y["print its id"]
  CL3 -- no --> CL3N["print none"]
  CL2 -- "--clear" --> CL4{"a presence bound?"}
  CL4 -- yes --> CL4Y["unbind; print none"]
  CL4 -- no --> CL4N["no-op; print none"]
  CL2 -- claim --> CL5{"the multiplexer probe reports a multiplexer?"}
  CL5 -- no --> CL5X["throw: needs a multiplexer to open panes; pointer untouched"]
  CL5 -- yes --> CL6{"caller's self id resolves?"}
  CL6 -- no --> CL6X["throw: run unit register first"]
  CL6 -- yes --> CL7["under the presence lock: presence := caller's id (last claim wins); main pane untouched"]
```

The live-only rule at `CL3` is the same one the delivery doorbell uses to find a presence.

### resolveRecipient

```mermaid
graph TD
  RR0["resolveRecipient id-or-handle"] --> RR1{"a record with that id?"}
  RR1 -- yes --> RR1Y["that id"]
  RR1 -- no --> RR2{"non-exited records carrying that handle?"}
  RR2 -- no --> RR2X["throw — naming any exited holders"]
  RR2 -- yes --> RR3{"a standing one among them?"}
  RR3 -- yes --> RR3Y["the standing one"]
  RR3 -- no --> RR4{"exactly one?"}
  RR4 -- yes --> RR4Y["that one"]
  RR4 -- no --> RR4X["throw — naming each id"]
```

### listPanes

```mermaid
graph TD
  LP0["listPanes"] --> LP1{"adapter?"}
  LP1 -- tmux --> LP2["list-panes -a: each pane's id and cwd; no harness"]
  LP1 -- herdr --> LP3{"per pane in pane list: reports an agent?"}
  LP3 -- no --> LP3N["drop — a scaffold pane"]
  LP3 -- yes --> LP3Y["id, harness from the agent, cwd"]
```

## Scenario map

Grouped by use case, 1:1 with [`registry.feature`](./registry.feature). `any` in **Path** is a
convergence claim. A row whose path names a multiplexer is permutation coverage across the per-mux
adapters.

### unit register

| Edge | Path (Given) | Scenario |
|---|---|---|
| `RG8` tmux | an unregistered session in a tmux pane | `register writes the agent record and a pane pointer` |
| `RG8` herdr | an unregistered session in a herdr pane | `register writes the agent record and a pane pointer in a herdr pane` |
| `RG1 -- yes` | a fresh, unmarked hub root | `register stamps the hub root with the tracked marker` |
| `RG4` | a session already registered in the current pane | `register is idempotent for the same pane` |
| `RG1X` | a hub root whose path is a file | `register fails cleanly when the registry cannot be written` |
| `RG5W` linked worktree | an unregistered session in a linked worktree | `register in a linked worktree records the primary checkout and the branch` |
| `RG5W` primary checkout | an unregistered session in a primary checkout | `register in a primary checkout records that checkout as its own primary root` |
| `RG4` backfill | a registered session whose record lacks a primary root | `re-register fills in a primary root an older record lacks` |
| `RGS -- yes` → `RG5S` owned by another | an unregistered session in a linked worktree another unit's record owns | `register in a worktree another unit owns records it as shared, not as its own` |
| `RGS -- yes` → `RG5S` already shared | a registered session whose record shares a worktree no unit owns any more | `re-register of a unit holding a shared worktree keeps it shared, never owned` |
| `RG8` herdr server | a session in a herdr pane whose env names its herdr session's socket | `register in a herdr pane records the herdr socket as the server and its session name` |
| `RG8` herdr no socket | a session in a herdr pane whose env names no socket | `register in a herdr pane records no server when the env names no socket` |
| `RG8` tmux server | a session in a tmux pane whose `$TMUX` names its socket | `register in a tmux pane records the tmux socket as the server and the tmux session name` |
| `RG8` opened pane | a spawner in a herdr pane whose env names its herdr session's socket | `a pane a spawn opens names the server of the spawner's env` |
| `RGDEPY` | `--harness cursor`, grok executable resolves | `unit register says cursor is deprecated when detection marks the alias` |
| `RGDEP -- no` | `--harness grok`, grok executable resolves | `unit register does not say cursor is deprecated when detection returns grok without the alias` |
| `RGDEP -- no` | `--harness cursor`, grok executable does not resolve | `unit register stores cursor and does not say cursor is deprecated when the grok executable does not resolve` |

### unit register --standing

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SR3` new | an empty registry | `unit register --standing mints a standing record with a handle-derived stable id` |
| `SR3` again | a standing record already registered for the handle | `registering the same owner handle again is idempotent` |
| `SR3` in a pane | a caller inside a tmux pane | `a standing record carries no tmux pane and is not pane-indexed` |
| `SR4W` | a live session holding the handle | `unit register --standing warns when a live session already claims that handle` |
| `SR1L` | two standing records and session agents | `bare unit register --standing lists the standing records` |
| `PR3S` standing | a standing record with a stale lastSeen | `prune never marks a standing record exited even when its last-seen is stale` |
| `WH5` any kind | a session agent and a standing record | `who lists a standing record alongside session agents` |
| `RR3Y` | a live session and a standing record sharing a handle | `an owner handle colliding with a live session resolves to the standing record` |
| `RR4X` | two live sessions sharing a handle, no standing record | `a handle two live records share fails loud rather than taking the first` |
| `PR3 -- no` kind absent | a legacy record with no kind field | `a record with no kind field is treated as a session` |

### unit register --standing --home

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SRH6` agent | an existing folder resolving the definition, a session in another folder | `unit register --standing --home --agent records the owner's home and its agent definition` |
| `SRH6` harness | an existing folder | `unit register --standing --home --harness records the owner's home and its harness` |
| `SRHK` | a standing record with a home and a bound presence, a session in another folder | `re-registering a standing owner from another folder keeps its home and its presence` |
| `SRHD` | a standing record with a home | `unit register --standing --clear-home drops the owner's home` |
| `SRHD` no home | a standing record with no home | `--clear-home on a standing owner with no home is a no-op` |
| `SRH1X` | an empty registry, a missing folder | `a home folder that does not exist is refused and nothing is written` |
| `SRH2X` none | a standing record with a home, no launch named | `a home with no launch is refused` |
| `SRH2X` both | a standing record with a home, both launches named | `a home naming both an agent definition and a harness is refused` |
| `SRH3X` | an empty registry, `--harness grok`, grok executable does not resolve | `a home with an unrecognized harness is refused` |
| `SRHALG` | an empty registry, `--harness grok`, grok executable resolves | `a home with --harness grok records grok when the grok executable resolves` |
| `SRHALC` | an empty registry, `--harness cursor`, grok executable resolves | `a home with --harness cursor records grok and says cursor is deprecated when the grok executable resolves` |
| `SRHAL` | an empty registry, `--harness cursor`, grok executable does not resolve | `a home with --harness cursor stores cursor and does not say cursor is deprecated when the grok executable does not resolve` |
| `SRH4X` | an empty registry, a folder resolving no such definition | `a home whose agent definition does not resolve from the folder is refused` |
| `SRH5X` | an empty registry, the folder is a primary checkout | `a home on the primary checkout of its repository is refused` |
| `SRHN` | a standing record with no home | `a launch with no home is refused` |
| `SRHC` | a standing record with a home | `--home together with --clear-home is refused` |
| `RGHX` | an unregistered session in a pane | `a home flag on a session registration is refused` |
| `SR1HX` | a standing record with no home, no `--handle` | `a home flag on the bare standing listing is refused` |

### detectHarness

| Edge | Path (Given) | Scenario |
|---|---|---|
| `HD2Y2` | `$CLAUDECODE` set, `--harness codex` | `explicit --harness overrides detection` |
| `HD2X` | `--harness grok`, grok executable does not resolve | `an unrecognized explicit --harness is rejected` |
| `HDGY` | `--harness grok`, grok executable resolves | `an explicit --harness grok records grok when the grok executable resolves` |
| `HDCD` | `--harness cursor`, grok executable resolves | `an explicit --harness cursor returns grok and marks the cursor alias when the grok executable resolves` |
| `HD2Y` | `--harness cursor`, grok executable does not resolve | `an explicit --harness cursor stays cursor when the grok executable does not resolve` |
| `HD2X` | `--harness gemini`, each PATH state | `an unknown harness name is rejected` |
| `HD3Y` / `HD4Y` / `HD5Y` | grok executable does not resolve, one harness env var per Examples row, no `--harness` | `harness-specific env vars are detected absent --harness` |
| `HD8` | `GROK_AGENT=1` set, no other signal, grok executable does not resolve | `the Grok Build session signal is not a harness signal when the grok executable does not resolve` |
| `HDG` | `GROK_AGENT=1` set, grok executable resolves | `the Grok Build session signal records grok when the grok executable resolves` |
| `HDCD` | `CURSOR_X` set, no Grok Build session signal, grok executable resolves | `a CURSOR env var returns grok and marks the cursor alias when the grok executable resolves` |
| `HDGY` | both `GROK_AGENT=1` and `CURSOR_X` set, grok executable resolves | `the Grok Build session signal wins over a CURSOR env var and does not mark the cursor alias` |
| `HD5Y` | `GROK_BUILD_API_KEY` and `CODEX_X` set, grok executable resolves | `a GROK key that is not the Grok Build session signal does not record grok` |
| `HD4Y` | `$TMUX_PANE` set, no harness env vars, the pane runs cursor-agent, grok executable does not resolve | `absent env signals, the tmux pane's own running command is probed` |
| `HD4Y` | `CURSOR_X` set, no `--harness`, grok executable does not resolve | `a CURSOR env var returns cursor and does not mark the cursor alias when the grok executable does not resolve` |
| `HDCD` | an empty registry, detection of `--harness cursor`, grok executable resolves | `harness detection writes no record and prints no deprecation line` |
| `HDCD` | the pane runs cursor-agent, grok executable resolves | `a tmux pane running cursor-agent returns grok and marks the cursor alias when the grok executable resolves` |
| `HDGY` | the pane runs grok, grok executable resolves | `a tmux pane running grok records grok when the grok executable resolves` |
| `HD8` | the pane runs grok, grok executable does not resolve | `a tmux pane running grok is not a harness signal when the grok executable does not resolve` |
| `HDGY` | the pane runs agent, grok executable resolves | `a tmux pane running agent records grok when the grok executable resolves` |
| `HD4Y` | the pane runs agent, grok executable does not resolve | `a tmux pane running agent records cursor when the grok executable does not resolve` |
| `HD8` → `RG2X` | no `--harness` and no signal at all | `an undetectable harness requires --harness rather than guessing` |

### resolveSelfId

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SI2Y` via register | an agent registered by `unit register` in the current pane | `a later call recovers the agent's own id from its pane` |
| `SI2Y` per mux | a pane pointer keyed by each mux's pane env var | `the current multiplexer pane keys self-identity` |
| `SI3Y` | no multiplexer pane, `$CYBERLEGION_AGENT_ID` set | `$CYBERLEGION_AGENT_ID resolves self-id only when the session is in no multiplexer pane` |
| `SI2N` | a tmux or herdr pane with no pointer, `$CYBERLEGION_AGENT_ID` set | `an unregistered multiplexer pane does not fall back to $CYBERLEGION_AGENT_ID` |
| `SIHY` | a herdr pane whose `$HERDR_PANE_ID` names another unit's pane | `a herdr pane whose $HERDR_PANE_ID went stale resolves the pane herdr reports, not the unit holding the stale id` |
| `SIH` no | herdr gives no answer for the calling pane | `a herdr pane herdr cannot report resolves self-id from $HERDR_PANE_ID` |
| `SIH` no, by version | a herdr older than 0.8.2, or of unreadable version, reports a pane that differs from `$HERDR_PANE_ID` | `a herdr that cannot be trusted to report the calling pane keeps $HERDR_PANE_ID` |
| `SIHY` via register | register in a herdr pane whose `$HERDR_PANE_ID` names another unit's pane | `register in a herdr pane whose $HERDR_PANE_ID went stale keys the pane herdr reports` |
| `SITY` | a moved herdr pane with no pointer for its new id, herdr naming the unit's terminal | `resolveSelfId in a moved herdr pane finds the unit by its terminal` |
| `SITY` via register | register in a herdr pane whose terminal id herdr reports | `register in a herdr pane records the pane terminal id` |
| `SICY` new terminal | a herdr resume that keeps the pane id and gives a new terminal id | `a resumed herdr pane with a new terminal id resolves to the unit that carries its conversation` |
| `SICY` new pane | a herdr resume into a pane with no pointer | `a session resumed in a different pane resolves to the unit that carries its conversation` |
| `SICY` tmux | a tmux session in a new pane, `$CLAUDE_CODE_SESSION_ID` unchanged | `a resumed tmux session resolves by $CLAUDE_CODE_SESSION_ID when its pane has no pointer` |
| `SICY` over a pointer | a pane pointer naming a unit of another conversation, a unit carrying the caller's | `a pane pointer whose unit carries another conversation yields to the unit that carries the caller conversation` |
| `SIC1 -- no` | a pane's unit in another conversation, no unit carrying the caller's | `a pane pointer whose unit carries another conversation still resolves when no unit carries the caller conversation` |
| `SIC1 -- no` standing | only a standing record carries the caller's conversation | `a standing record that carries a conversation is never resolved as the caller` |
| `SICY` via register | register in a session herdr resumed into a new pane | `register in a resumed session rebinds the existing unit rather than minting one` |
| `SICY` via the CLI | `unit register` in a tmux session resumed into a new pane | `register in a session resumed into a new pane rebinds its unit and says nothing about minting` |
| mint notice | `unit register` in a pane no unit holds, in a conversation no unit carries | `register in a pane no unit holds says on stderr that it minted a new unit` |
| `SIRY` | a herdr resume that keeps the pane id, no conversation known, the old terminal unlisted | `a pane pointer whose unit terminal herdr no longer lists resolves to that unit with no conversation known` |
| `SIR -- no` moved | the pointer's record's terminal listed under another pane id | `a pane pointer whose unit terminal is still live under another pane id resolves to no unit` |
| `SIR -- no` no list | herdr naming the calling pane's terminal but giving no pane list | `a pane pointer whose unit terminal herdr cannot list resolves to no unit` |
| `SIRY` via touch | touch in a resumed pane whose old terminal herdr lists nowhere | `touch in a resumed pane whose unit terminal herdr no longer lists records the new terminal id` |
| register, herdr | register in a herdr pane whose agent session herdr reports | `register records the conversation herdr reports for the calling pane` |
| register, env | register with `$CLAUDE_CODE_SESSION_ID` set | `register records the conversation from $CLAUDE_CODE_SESSION_ID` |

### touch

| Edge | Path (Given) | Scenario |
|---|---|---|
| `TC2` | a registered agent with an old lastSeen | `touch refreshes the caller's last-seen` |
| `TC1N` | no resolvable self id | `touch is a no-op for an unregistered caller` |
| `TC4` | a unit whose herdr pane moved, herdr reporting the new pane and its terminal | `touch in a moved herdr pane refreshes the unit pane to the one herdr reports` |
| `TCCY` | a unit found by its conversation from a resumed pane, its status exited | `touch in a resumed session heals the unit pane, terminal, and status` |
| `TC2` conversation | a unit with no recorded conversation, herdr reporting one | `touch records the caller conversation on a unit that has none` |
| `TC2` server | a unit whose pane record names no server, the caller's env naming one | `touch records the server on a caller record that names none` |

### unit whoami

| Edge | Path (Given) | Scenario |
|---|---|---|
| `WA3` | a session registered in the current pane | `whoami prints this session's own identity` |
| `WA1X` | no resolvable self id | `whoami errors when the session has no identity yet` |
| `WA2X` | a self id that resolves to no record | `whoami errors when the session's self id has no agent record` |

### unit who

| Edge | Path (Given) | Scenario |
|---|---|---|
| `WH6` | two registered units | `who lists every non-exited unit with a definitive aggregate line` |
| `WH6` empty | an empty registry | `who reports a definitive empty state when nothing is registered` |
| `WH6` shared | a unit sharing a worktree and one sharing none | `who shows the worktree a unit shares, and "-" for a unit that shares none` |
| `WH6` activity | a unit a live claude session file reports busy, one no source reports | `who reports each unit's activity, and unknown when no source reports it` |
| `WH5` then `WH4` | one active agent and one exited agent | `who excludes exited agents by default, --all includes them` |
| `WH0` alias | a registered agent | `the top-level who command behaves like unit who` |
| `WHS` → `WHL` | units on the caller's tmux server, on another server, and in no pane | `who --same-server lists only the units on the caller's multiplexer server` |
| `WHL` unknown | a herdr unit whose record names no server | `who --same-server leaves out a unit whose record names no server` |
| `WHF` no pane | a caller in no multiplexer pane | `who --same-server fails outside a multiplexer pane` |
| `WHF` no server | a caller in a herdr pane whose env names no socket | `who --same-server fails when the caller's server is unknown` |
| `WHC` fill | a herdr caller, a live herdr unit with no conversation whose terminal herdr lists with an agent session | `who fills a unit's missing conversation from the agent session herdr lists for its terminal` |
| `WHC` keep | a unit that already carries a conversation | `who keeps a conversation a unit already carries` |
| `WHC` terminal only | a herdr unit whose record carries no terminal id, its pane id listed with an agent session | `who never fills a conversation by a unit's pane id alone` |
| `WHC` other server | a herdr unit whose record names another server | `who never fills the conversation of a unit on another server` |

### cyberlegion (bare)

| Edge | Path (Given) | Scenario |
|---|---|---|
| `BS2N` | no identity, an empty registry | `bare cyberlegion prints a compact status and exits 0` |
| `BS2Y` | a registered session with one unread message and one live unit | `bare status reflects this session's own identity, unread, and live units` |

### unit prune

| Edge | Path (Given) | Scenario |
|---|---|---|
| `PR8 -- no` tmux | a tmux pane that no longer exists | `prune marks an agent exited when its tmux pane is gone` |
| `PR8 -- no` herdr | a herdr pane that no longer exists | `prune marks an agent exited when its herdr pane is gone` |
| `PR6 -- yes` herdr | a live herdr pane, a fresh lastSeen | `prune leaves a live herdr-pane agent untouched` |
| `PR5 -- yes` | no pane, a stale lastSeen | `prune marks a pane-less agent exited when its last-seen is stale` |
| `PR6 -- yes` stale | a live tmux pane, a stale lastSeen | `prune leaves an agent whose pane is live untouched however stale its last-seen` |
| `PR7 -- no` | a tmux pane, tmux answering no pane list, a stale lastSeen | `prune leaves a pane-bound agent untouched when its multiplexer cannot be queried` |
| `PR6 -- yes` fresh | a live pane, a fresh lastSeen | `prune leaves a live, recently-seen agent untouched` |
| `PR3S` stopped | a stopped unit with no pane and a stale lastSeen | `prune leaves a stopped unit untouched however stale its last-seen` |
| `PD1 -- no` never | an exited unit with no worktree, a brief, and a mailbox | `prune deletes an exited unit that never had a worktree, with its brief and mailbox` |
| `PD1 -- no` gone | an exited unit whose worktree is gone from disk | `prune deletes an exited unit whose worktree is gone from disk` |
| `PD1 -- yes` | an exited unit whose worktree is on disk | `prune keeps an exited unit whose worktree is still on disk` |
| `PD1P -- yes` | an exited unit whose worktree is its primary checkout | `prune deletes an exited unit on its repository's primary checkout without touching the checkout` |
| `PD1P -- no` | an exited unit whose linked worktree is on disk beside a different primary checkout | `prune keeps an exited unit whose linked worktree is still on disk` |
| `PRX` → `PDX` | a pane-less unit with no worktree and a stale lastSeen | `prune deletes a unit it marks exited when the unit has no worktree` |
| `PD4 -- no` | a deleted unit whose pane pointer now names another unit | `prune leaves the pane pointer of a deleted unit when another unit now holds that pane` |
| `PD5` | a deleted unit whose own pane pointer remains | `prune drops a deleted unit's own pane pointer` |
| `PD3` | a deleted unit whose gone worktree records an existing primary checkout | `prune clears git's registration of a deleted unit's gone worktree in the recorded repository` |
| `PD0 -- no` stopped | a stopped unit with no worktree | `prune never deletes a stopped unit with no worktree` |
| `PDS2 -- no` | an exited sharer of a linked worktree on disk, the owner's record gone | `prune keeps an exited sharer that is the last record pointing at a worktree on disk, once the owner's record is gone` |
| `PDS2 -- yes` | an exited sharer of a linked worktree on disk whose work landed, no other record | `prune deletes the last exited sharer of a worktree on disk once that worktree's work has landed` |
| `PDS1 -- yes` | an exited sharer and the worktree's owner, both with records | `prune deletes an exited sharer while the owner of its worktree still has a record` |
| `PDS1` two sharers | two exited sharers of one linked worktree on disk, no owner record | `prune keeps exactly one of two exited sharers left pointing at a worktree on disk` |
| `PDS -- no` gone | an exited sharer whose shared worktree is gone from disk | `prune deletes an exited sharer whose shared worktree is gone from disk` |
| `PDS -- no` primary | an exited sharer of its repository's primary checkout | `prune deletes an exited sharer of its repository's primary checkout` |
| `PRT3` | a herdr record with a terminal id, herdr listing that terminal under a new pane id | `prune keeps a unit whose herdr pane moved and follows it to the new pane id` |
| `PRT2 -- no` | a herdr record with a terminal id, its pane id now another terminal's, its terminal unlisted | `prune marks a unit exited when its herdr pane id now names another terminal` |
| `PRT1 -- no` | a herdr record with a terminal id, herdr answering no pane list | `prune keeps a moved unit whose terminal herdr cannot list` |
| `PRT -- no` | a herdr record with no terminal id, its pane id unlisted | `a herdr record with no terminal id is pruned by its pane id as before` |
| `RL3` | an exited unit leasing a clean linked worktree whose branch landed | `prune releases the lease of an exited unit whose clean worktree has landed, and deletes the unit` |
| `RL2 -- no` unmerged | an exited unit leasing a worktree whose branch carries a commit main lacks | `prune keeps the lease of an exited unit whose branch carries a commit the default branch lacks` |
| `PRB -- yes` | three pane-less, stale units whose sessions read busy, waiting, and idle | `prune never marks exited a unit whose session reads working or blocked` |
| `PRDR` session-gone | an active unit whose pane is gone, a live one | `prune --dry-run reports an active unit whose session is gone, for prune to mark exited` |
| `PRDR` session-gone busy | units whose panes are gone, sessions reading busy and waiting | `prune --dry-run keeps a unit whose pane is gone while its session reads working or blocked` |
| `PRDR` landed merged | a live idle unit whose branch merged | `prune --dry-run reports a live idle unit whose branch has merged, for unit close` |
| `PRDR` landed closed | a live idle unit whose only pull request is closed, its commits pushed | `prune --dry-run reports a live idle unit whose pull request was closed, for unit close` |
| `PRDR` open | a live idle unit with a closed and an open pull request | `prune --dry-run reports nothing for a live unit whose pull request is still open` |
| `PRDR` landed busy | landed units reading working, blocked, and unknown | `prune --dry-run keeps a landed unit that is working, blocked, or of unknown activity` |
| `PRDR` landed unsafe | a landed unit with uncommitted changes, one with commits on no remote | `prune --dry-run keeps a landed unit whose worktree has uncommitted changes or commits on no remote` |
| `PRDR` exited | an exited unit leasing a landed worktree, an exited unit with nothing on disk | `prune --dry-run reports an exited unit whose landed worktree prune would release` |
| `PRDR` orphan | worktrees no unit names: unleased clean, leased to a missing unit, dirty, occupied | `prune --dry-run reports a worktree no unit holds, removable only when clean, landed, pushed, and idle` |
| `PRDR` read-only | a gone-session unit and an exited unit | `prune --dry-run changes no record` |
| `PRDR` CLI | a stale pane-less unit | `prune --dry-run reports what prune would do and changes nothing` |
| `RL2 -- no` dirty | an exited unit leasing a worktree with uncommitted changes | `prune keeps the lease of an exited unit whose worktree has uncommitted changes` |
| `RL0 -- no` live | an active or stopped unit leasing a landed worktree | `prune never releases the lease of a running or stopped unit, however landed` |
| `RL1 -- yes` | an exited unit leasing a landed worktree another record shares | `prune keeps the lease of an exited unit while another record still points at its worktree` |
| `RL3` lost | an exited landed unit whose lock no longer carries its lease | `prune deletes an exited landed unit whose lease is no longer held, reporting it lost` |
| `RL3` throws | an exited landed unit whose release throws | `prune leaves everything in place when releasing the lease throws` |
| `OL2` | a no-record lease on a clean, landed worktree | `prune releases a landed, clean lease whose holder has no record, keeping checkout and branch` |
| `OL2` old tag | the same lease written under `@cyberuni/agent-harness` | `prune releases a no-record lease written under the old library tag` |
| `OL2` other repo | no-record lease in a repository a record names | `prune finds a no-record lease through the repository of a unit it has a record of` |
| `OL2` squash | a squash-merged branch whose remote branch is gone | `prune releases a no-record lease whose branch was squash-merged and deleted on the remote` |
| `OL0 -- no` recorded | a lease whose holder has a record here or in the global hub | `prune leaves a lease whose holder has a record` |
| `OL0 -- no` foreign | another holder's lease, a plain lock | `prune never touches a lease that is not cyberlegion's, or a plain git lock` |
| `OL1 -- no` dirty | uncommitted changes | `prune keeps a no-record lease on a worktree with uncommitted changes` |
| `OL1 -- no` unmerged | a commit main lacks | `prune keeps a no-record lease whose work has not landed` |
| `OL1 -- no` unpushed | a never-pushed commit, remote branch gone | `prune keeps a no-record lease with a commit that was never pushed` |
| `OL1 -- no` occupied | a session inside, or an unreadable probe | `prune keeps a no-record lease while a session works inside or when that cannot be told` |
| `OL1 -- no` young | a lease taken just now | `prune keeps a no-record lease taken in the last 15 minutes` |
| `OL1 -- no` shared | another record points at the worktree | `prune keeps a no-record lease on a worktree another unit points at` |
| `OL2` lost | the lock no longer carries the lease | `prune reports a no-record lease that is no longer held as lost` |
| `PRT3` via `sessionLive` | a herdr record with a terminal id, herdr listing that terminal under a new pane id | `sessionLive reads a unit whose herdr pane moved as live` |

### unit who --reconcile

| Edge | Path (Given) | Scenario |
|---|---|---|
| `RC7X` tmux | caller in tmux, a record's tmux pane absent from the live list | `reconcile marks a record exited when its pane is absent from the live set` |
| `RC7X` herdr | caller in herdr, a record's herdr pane absent from the live list | `reconcile marks a record exited from within a herdr session too` |
| `RC6S` | caller in tmux, a record on a herdr pane | `reconcile is mux-scoped and never culls the other mux's records` |
| `RC4S` | caller in tmux, a standing record | `reconcile never touches a standing record` |
| `RC5S` | caller in tmux, a record with pane null | `a pane-null record is not pane-culled by reconcile` |
| `RC1N` | caller in no multiplexer pane | `reconcile outside any multiplexer pane culls nothing` |
| `RC3N` | caller in tmux, tmux answering no pane list | `reconcile culls nothing when the current multiplexer cannot be queried` |
| `PR2` → `RC7X` | caller in tmux, a record's tmux pane absent, run through `unit prune` | `prune reconcile-culls too` |
| `RCT2` | caller in herdr, a herdr record with a terminal id listed under a new pane id | `reconcile keeps a unit whose herdr pane moved and follows it to the new pane id` |
| `AD4` | caller in herdr, a live claude pane with no record | `reconcile adopts a live herdr pane with a detectable harness and no record` |
| `AD3Y` | a live unregistered claude pane with a cwd | `an adopted record's handle derives from the pane's reported cwd basename` |
| `AD3N` | a live unregistered claude pane with no cwd | `an adopted pane with no reported cwd falls back to the id-prefix handle` |
| `AD1S` herdr | caller in herdr, a pane whose agent is gemini | `a pane whose reported agent is not a known harness is never adopted` |
| `AD1S` | caller in herdr, a live grok pane, grok executable does not resolve | `reconcile does not adopt a herdr pane running grok when the grok executable does not resolve` |
| `AD4` | caller in herdr, a live grok pane, grok executable resolves | `reconcile adopts a herdr pane running grok as grok when the grok executable resolves` |
| `AD4` | caller in herdr, a live cursor-agent pane, grok executable resolves | `reconcile adopts a herdr pane running cursor-agent as grok and says cursor is deprecated when the grok executable resolves` |
| `AD4` | caller in herdr, a live agent pane, grok executable resolves | `reconcile adopts a herdr pane running agent as grok when the grok executable resolves` |
| `AD4` | caller in herdr, a live cursor-agent pane, grok executable does not resolve | `reconcile adopts a herdr pane running cursor-agent as cursor when the grok executable does not resolve` |
| `AD4` | caller in herdr, a live agent pane, grok executable does not resolve | `reconcile adopts a herdr pane running agent as cursor when the grok executable does not resolve` |
| `AD1S` tmux | caller in tmux, a live unregistered tmux pane | `tmux panes are never adopted because tmux exposes no harness signal` |
| `AD2S` adopted | a herdr pane adopted by a prior reconcile | `adopt is idempotent — a second reconcile mints no duplicate` |
| `RC7K`, `AD2S` registered | a registered agent whose herdr pane is live | `a live pane already bound to a registered agent is not re-adopted` |
| `AD2S` exited | caller in herdr, a live claude pane whose only record is exited | `a live pane bound to an exited record is not adopted or resurrected` |
| `RC8 -- no` | caller in herdr, a live unregistered claude pane, run through `unit prune` | `prune never adopts` |

### unit claim

| Edge | Path (Given) | Scenario |
|---|---|---|
| `CL7` first | a standing record, a live caller in a pane, no presence bound | `unit claim binds the caller's unit as a standing owner's presence` |
| `CL7` moved | a presence already bound to another unit | `the last claim wins and exactly one unit is the presence` |
| `CL4Y` | a presence bound | `unit claim --clear unbinds the presence` |
| `CL4N` | no presence bound | `unit claim --clear is a no-op when no presence is bound` |
| `CL1X` clear | no standing record, `--clear` | `clearing a presence for a handle with no standing record throws` |
| `CL1X` claim | no standing record, a live caller in a pane | `claiming a handle with no standing record throws instead of minting one` |
| `CL3N` | a presence bound to a unit that has exited | `a presence whose unit has exited reads as no presence bound` |
| `CL5X` | a caller whose probe reports no multiplexer | `unit claim throws when the caller reports no multiplexer` |
| `CL6X` | a presence bound, a caller in a pane with no self id | `unit claim throws when the caller has no self id` |
| `CL5 -- yes` → `CL7` / `CL5X` | realization × probe, per Examples row; realization does not change the outcome | `the claim tracks the multiplexer probe, never how the caller was realized` |
| `CL7` no main pane | no main pane bound | `binding a presence neither creates nor requires a bound main pane` |

### listPanes

| Edge | Path (Given) | Scenario |
|---|---|---|
| `LP2` | tmux reporting two panes | `tmux listPanes reports every live pane's id and cwd` |
| `LP3N` + `LP3Y` | herdr reporting agent panes and one scaffold pane | `herdr listPanes reports every live pane's id, harness, and cwd` |
