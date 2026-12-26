---
title: 'CLI: unit'
description: 'CLI reference for cyberlegion unit: register, discover, spawn, and reap addressable legion units.'
---

```sh
npx cyberlegion unit <register|claim|whoami|who|prune|spawn|close|stop|restart|rebind|show|focus|nudge|read|clear> ...
```

`unit` owns the instance registry and session lifecycle, the middle noun of [the
spine](/cyberlegion/concepts/spine/), a running, addressable agent with its own record and mailbox. It never
decides whether a peer *should* exist for a given task; that judgment is the caller's (or the
[Legate](/cyberlegion/skills/legate/)'s).

## register

```sh
npx cyberlegion unit register [--handle <name>] [--harness <h>] [--standing]
npx cyberlegion unit register --standing --handle <name> --home <dir> (--agent <def> | --harness <h>)
npx cyberlegion unit register --standing --handle <name> --clear-home
```

Register or refresh this session's identity. Bare (with `--standing` and no `--handle`) lists
existing standing agents instead of registering.

| Option | Meaning |
|---|---|
| `--handle <name>` | human handle for this agent |
| `--harness <h>` | `claude` \| `cursor` \| `codex` (else auto-detected); with `--home`, the harness to launch there |
| `--standing` | mint a standing, session-independent owner inbox (bare, with no `--handle`: list them) |
| `--home <dir>` | with `--standing --handle`: the existing folder a presence is spawned in when mail arrives and none is live |
| `--agent <def>` | with `--home`: launch this agent definition, resolved from the home |
| `--clear-home` | with `--standing --handle`: drop the owner's home |

Output: `id`, `handle`, `harness`, `status` (or, for `--standing`, `id`, `handle`, `kind`,
`status`, `home`, and `launch` when a home is set). Warns to stderr if a live session already claims
the requested handle, but still registers.

A **home** lets mail reach a standing owner when nobody is standing in for it. When mail is
delivered and the owner has no live presence, `mail send` spawns a session in the home in its own
workspace, binds it as the presence, accepts the folder's trust prompt, and wakes it to read the
owner's inbox. A home needs exactly one of `--agent` or `--harness`, must already exist, and may not
be the primary checkout of its repository; each of these is checked when you register, and nothing
is written on a refusal. Re-registering without `--home` or `--clear-home` keeps the home and the
bound presence.

## claim

```sh
npx cyberlegion unit claim <handle> [--clear] [--show]
```

Bind the caller's unit as a standing owner's presence.

| Option | Meaning |
|---|---|
| `--clear` | unbind the presence (a no-op when nothing is bound) |
| `--show` | print the bound presence instead of claiming |

## whoami

```sh
npx cyberlegion unit whoami
```

Print this session's own identity (`id`, `handle`, `harness`, `status`). Fails if the session has
no identity yet.

## who

```sh
npx cyberlegion unit who [--all] [--reconcile] [--same-server]
```

List the addressable units. Also available as the top-level alias `cyberlegion who`.

| Option | Meaning |
|---|---|
| `--all` | include exited units |
| `--reconcile` | live-probe the current mux: cull dead-pane records and adopt unbound harness-bearing panes before listing |
| `--same-server` | only units whose pane is on the caller's multiplexer server: the same herdr session, or the same tmux server |

Output: a `units` table (`id`, `handle`, `harness`, `status`, `activity`, `pane`, `shared`).
`activity` is what the unit's session is doing now (see [Activity](#activity)). `shared` is the
root of the unit's [shared worktree](#shared-worktree), or `-` when it has none. `--format json`
lists the full records, each with its `activity`. Suggests `unit register` as a next step when the list is empty.

A unit's pane record names the multiplexer server its pane lives on (`server`) and that server's
session name (`session`). For herdr the server is the session's socket (`$HERDR_SOCKET_PATH`) and the
session is the herdr session's name. For tmux the server is the tmux socket (from `$TMUX`) and the
session is the tmux session that holds the pane. A pane id is unique only within one server: every
herdr session has a `w1:p1`. `--same-server` leaves out a unit whose record names another server,
the other multiplexer, or no server at all, so a sweep never acts on a unit it cannot place. It fails
outside a tmux or herdr pane. A record written before `server` existed gets it on its unit's next
command.

Where a unit's SessionStart hook cannot run, nothing records its harness conversation id. When the
caller is in a herdr pane, `who` fills it in for every live herdr unit that has none, from the agent
session herdr lists for the unit's terminal: the id herdr resumes the pane with. It reads
`herdr pane list` once, matches a unit by its terminal id only, and keeps any conversation a unit
already carries. A unit with no `conversation` in `--format json` has none known, not none at all.

## prune

```sh
npx cyberlegion unit prune [--dry-run]
```

Mark dead units exited, then delete every exited unit that leaves no work on disk: its record, brief,
mailbox, and the pane pointer that still names it. Nothing revives an exited unit (the multiplexer
resumes the agents it restores, and `restart` refuses an exited unit), so these records are read by
nobody. An exited unit whose worktree is still on disk is kept for [`close`](#close) to remove. An
exited unit that only [shares a worktree](#shared-worktree) is kept while it is the last record
pointing at that worktree, the worktree is still on disk, and its work has not landed (the checkout is
dirty, or its branch has not landed on the default branch), so the work is never left with nothing
pointing at it. A `stopped` unit is never marked or deleted. A unit whose session reads `working`
or `blocked` (see [Activity](#activity)) is never marked exited, and its lease is never released,
however its pane looks.

Prune also releases worktree leases that have outlived their unit:

- an exited unit's lease on its own worktree, once that work has landed and the checkout is clean; the
  unit is deleted with it;
- a `cyberlegion:<id>` lease whose `<id>` has no unit record at all, in the repository you run prune in
  or any repository a unit record names.

A lease with no record is released only when its worktree is clean, its work has landed, HEAD has no
commit that is neither on a remote nor on the default branch, no unit points at it, the lease is at
least 15 minutes old, and no live session works inside. Otherwise it is reported as `kept` with the
reason. Only the lease is released: the checkout and branch stay. Another tool's lease and a plain
`git worktree lock` are never touched. With `--space`, holders recorded in the global hub count as
recorded; holders in any other hub cannot be seen.

Output: a `pruned` table (`id`, `handle`, `pruned`, `lease`, `worktree`, `reason`) and a
`<N> pruned (<M> deleted)` line, which counts unrecorded leases separately. `pruned` is `exited` for a
unit marked and kept, `deleted` for one removed, and `-` for a lease with no unit. `lease` is
`released`, `lost`, `kept`, or `-`.

### prune --dry-run

`--dry-run` changes nothing. It reports every unit and worktree that holds resources but no longer
does work, what would clean each up, and why anything is kept. It writes no record and touches no
worktree, so a sweep or a person can look before anything is removed.

| `kind` | What it is |
|---|---|
| `session-gone` | an active unit whose session prune would judge gone |
| `exited` | a unit already marked exited, judged as prune would judge it |
| `landed-idle` | a live unit whose own worktree's work has landed: its branch merged, or every pull request for it closed (one `gh pr list` per repository) |
| `orphan-worktree` | a linked worktree under `<repo>.worktrees/` that no unit record names, in any repository a unit's worktree is in |

| `action` | Meaning |
|---|---|
| `prune` | `unit prune` does it now |
| `close` | [`unit close`](#close) would; prune never ends a live session or removes a worktree |
| `remove` | nothing needs the worktree; no cyberlegion command removes a worktree no unit holds |
| `keep` | it must stay; `reason` says why |

Nothing that may still be working is offered for cleanup. A unit whose activity is `working` or
`blocked` is `keep`, and so is a live unit of `unknown` activity. So is a worktree with uncommitted
changes, commits that no remote has, a live agent session inside, or work that has not landed. A
fact that cannot be read keeps what depends on it.

Output: a `stale` table (`kind`, `handle`, `worktree`, `activity`, `action`, `reason`) and a
`<N> stale (<p> prune, <c> close, <r> remove, <k> keep)` line. `--format json` adds `id` and
`branch`. Library callers get the same report as `findStale`.

## spawn

```sh
npx cyberlegion unit spawn --harness <h> [--agent <name> | --agent-file <path>] [--model <name>] [--effort <level>] [--task <text> | --brief-file <path>] [--handle <name>] [--branch <name>] [--worktree-path <path>] [-C, --repo <path>] [--base <ref>] [--cwd <path>] [--at pane:right|pane:down|tab|workspace] [--no-wake]
```

Launch a new peer session in its own git worktree (tmux or herdr), or into an existing directory
with `--cwd`. Also available as the top-level alias `cyberlegion spawn`.

| Option | Meaning |
|---|---|
| `--harness <h>` | `claude` \| `cursor` \| `codex` (required unless `--agent`/`--agent-file` resolves one) |
| `--agent <name>` | resolve an agent def (`.agents/agents/<name>.md`) for harness/model/effort/instructions |
| `--agent-file <path>` | read an exact agent def file instead of resolving by name |
| `--model <name>` | model for this launch only (flag > agent def > harness default) |
| `--effort <level>` | effort for this launch only (flag > agent def > harness default) |
| `--task <text>` | brief text, or `-` for stdin |
| `--brief-file <path>` | read the brief from a file |
| `--handle <name>` | handle for the new peer |
| `--branch <name>` | branch for the new worktree (default `cyberlegion/unit-<id>`) |
| `--worktree-path <path>` | check out the new worktree at `<path>` instead of leasing one; see [Worktree](#worktree) |
| `-C, --repo <path>` | create the worktree from the git repository containing `<path>`, not the current directory's — spawn for another repository without `cd`; the leased worktree sits beside that repository's primary checkout |
| `--base <ref>` | start the new worktree's branch from `<ref>` (default: fetch `origin` and use its default branch, else local `HEAD`); see [Base](#base) |
| `--cwd <path>` | spawn the session in an existing directory; create no worktree (mutually exclusive with `--branch`/`--worktree-path`/`--repo`/`--base`) |
| `--at <placement>` | where to open the new session: `pane:right` \| `pane:down` \| `tab` \| `workspace` (default: new-worktree → `workspace`, `--cwd` → `tab`); see [Placement](/cyberlegion/concepts/architecture/#placement-is-a-concept-not-a-backend-command) |
| `--no-wake` | suppress the first-turn doorbell (spawn idle; the caller drives the first turn itself) |

`--model` and `--effort` override one launch. The precedence is **flag > agent def > harness
default**: a flag beats the def's own `model`/`effort` tag, and the def's tag beats the harness's own
default. A flag never writes back to the def. The flags also work without a def, on a bare
`--harness`. Each harness spells effort differently, and spawn maps it for you:

| Harness | Effort reaches the session as |
|---|---|
| `claude` | `--effort <level>` |
| `codex` | `-c model_reasoning_effort="<level>"` |
| `cursor` | the flat model id `cursor-agent models` lists for that level, `--model '<model>-<level>'` |

Cursor has no effort flag. `cursor-agent models` lists effort as part of flat model ids, such as
`claude-opus-5-high`, and `cursor-agent` refuses the `<model>[effort=<level>]` form its `--help`
documents. So for a cursor spawn with a model and an effort, spawn runs `cursor-agent models` and
launches `<model>-<level>` when that id is listed. A `--model` that already names the level, such as
`claude-opus-5-high` with `--effort high`, launches as it is. When no such id is listed, or the
listing fails, spawn launches the model without the effort.

`cursor-agent` also refuses an effort on its default model (`auto[effort=high]` is not a model it
accepts). A cursor spawn with an effort but no model, from either the flag or the def, therefore
launches at cursor's default without the effort.

In both cases spawn warns on stderr and reports the effort as `<level> (not applied)`. Pass a
`--model` that `cursor-agent models` lists with the level to apply it.

An agent def's body (its instructions) also reaches each harness in a different way:

| Harness | Instructions reach the session as |
|---|---|
| `claude` | `--append-system-prompt '<body>'` |
| `codex` | `-c developer_instructions="<body>"`, added to codex's own instructions |
| `cursor` | the brief: `cursor-agent` has no flag or config setting for them |

On cursor, spawn writes the instructions in front of the task in the peer's brief file, under an
`## Agent instructions` heading, followed by the task under a `## Brief` heading. The peer
therefore gets them as its first user turn, not as a system prompt. With `--no-wake`, a cursor peer
sees its instructions only once something makes it read the brief.

### Worktree

With no `--worktree-path`, spawn leases its worktree from the worktree library
([`cyber-agentkit/worktrees`](https://github.com/cyber-uni/cyber-agentkit)) instead of making a
fresh checkout per unit. When a closed unit released a worktree that is idle, clean, and whose branch
has landed, spawn recycles it onto the new unit's branch. Otherwise it creates the next slot beside
the primary checkout, `<parent>/<repo>.worktrees/<repo>-<n>`. The library picks the name, so the
directory no longer carries the unit's id: find a unit's worktree in its record or in the `worktree`
field of the spawn output.

The lease is git's own lock on the worktree. Its reason names the holder `cyberlegion:<id>`, so
`git worktree list` shows which unit holds it, and git refuses to remove a leased worktree. A
worktree a live unit holds is never handed to another spawn. The spawn output's `reused` field says
whether the worktree was recycled.

`--worktree-path <path>` names a path outside the library's naming, so that spawn bypasses the
library. It creates the worktree at `<path>`, holds no lease, and `close` removes it.

### Shared worktree

A `--cwd` spawn creates no worktree, so the unit owns none. When the directory sits inside a git
checkout, such as another unit's worktree, the record keeps that checkout as `sharedWorktree`:
its `root`, `branch`, `primaryRoot`, and `owner`, the id of the unit whose record owns that root,
if any. `unit register` does the same for a session in a worktree another unit's record owns. The
field is a read-only reference, kept apart from the owned `worktree`: a sweep can judge the unit by
the work there, and `close` never acts on it. Records written before the field existed lack it.

### Base

A new worktree's branch starts from the upstream, not from the caller's checkout. The caller's local
`HEAD` is often behind `origin`, and a unit cut from it would have to rebase before doing anything.
So with no `--base`, spawn runs `git fetch origin` in the primary checkout and cuts the branch from
`origin/HEAD`, the remote's default branch (usually `origin/main`).

When that cannot work, spawn still succeeds: it cuts from local `HEAD` and says why on stderr
(`base: fell back to local HEAD — <reason>`). The reasons are no `origin` remote, a failed fetch (for
example, offline), or no `origin/HEAD` recorded. Run `git remote set-head origin --auto` once to
record the last one.

`--base <ref>` names the start point instead, and nothing is fetched: stack on an in-flight branch
(`--base origin/feat-x`), or keep the old behavior (`--base HEAD`). A `--cwd` spawn creates no
worktree, so it has no base.

Spawn also delivers the first turn: it writes the brief and wakes the new peer's pane in the same
act, unless `--no-wake` is passed. Output: `spawned` (id), `handle`, `harness`, `model`, `effort`,
`worktree`, `reused`, `base`, `pane`, `rung`, `trust`. The `model` and `effort` fields report what the session launched with,
from whichever source won, and read `(harness default)` when no source set one. Suggests
`unit read <id>` as a next step.

Before the first turn, spawn answers the harness's folder-trust prompt. A harness opened in a folder
it does not trust waits at that prompt, and its hooks do not run, so the peer would never read its
brief. Spawn reads the new pane until the harness shows the prompt or settles without one. This
happens with `--no-wake` too.

- A spawn that **creates a worktree** accepts the prompt, because the folder is a checkout of the
  caller's own repository. Claude Code and Codex save that trust against the main repository's
  root, so each repository prompts at most once.
- A **`--cwd`** spawn, such as one into a new repository, sends no trust key. A person must answer
  the prompt in the peer's pane.

When the prompt is left showing, either because it was left for a person or because it did not
clear after the accept keys, spawn rings nothing. It names the folder, the harness, and the pane on
stderr, prints the `unit nudge` command that delivers the first turn afterwards, and exits non-zero.
The peer is still registered. The `trust` field reads `none` (no prompt), `accepted`,
`needs-human`, `stuck`, `unrecognized`, `exited`, or `unsettled` (the screen never settled, so
spawn rang as usual).

Spawn also types nothing into a pane that is not an agent. It checks while it watches for the
prompt, and again before it types the first turn.

- `unrecognized`: the pane shows a dialog spawn does not know, such as a reworded trust question. A
  person must answer it, then run the printed `unit nudge` command.
- `exited`: the harness handed the pane back to the shell. The launch line ends with an `echo` that
  marks this. Read the pane for why, run the printed `unit close` command, and spawn again.
  `service start` does not record such a unit as the service's owner.

Both ring nothing and exit non-zero.

## close

```sh
npx cyberlegion unit close <id> [--force] [--keep-worktree]
```

Give back a unit's worktree, tear down its session, and reap its state, the inverse of `spawn`.
`<id>` may be a unit id, handle, or worktree branch/CR ref. The reap deletes the unit's record, pane
pointer, brief, and mailbox. `close` is the only destructive way to end a unit: to end just its
session and keep the work, use [`stop`](#stop).

A unit whose worktree spawn leased (see [Worktree](#worktree)) has its lease released, and the
worktree stays on disk for the next spawn to recycle. Release removes nothing, so it needs no
`--force` and does not refuse uncommitted changes: the next spawn skips a dirty worktree, so the
work stays where it is. If someone took the lease away first (for example, with
`git worktree unlock`), `close` reports the lease as `lost` and still reaps the unit.

A unit that holds no lease, spawned with `--worktree-path` or by an older cyberlegion, has its
worktree removed. The options below apply to that removal.

| Option | Meaning |
|---|---|
| `--force` | discard uncommitted changes in a worktree `close` removes (refused for a unit on the primary checkout) |
| `--keep-worktree` | leave the worktree on disk and reap everything else — record, mailbox, pane, brief |

Output: `closed` (id), `worktree`, `retained`, `lease` (`released`, `lost`, or `-` when the unit
held none), `pane`.

`close` never acts on a unit's [shared worktree](#shared-worktree). It does not remove, prune, or
check that checkout, and it does not release the lease the owning unit holds on it, even with
`--force`.

`--keep-worktree` is for **worktree pools**: after a unit's work merges, keep its checkout, detach
it back to `main`, and spawn the next unit into it with `--cwd` — much cheaper than a fresh checkout
per unit. The retained path is reported as `retained` (and `retainedWorktree` under `--format json`),
and only when a worktree was actually there to keep, so an empty value always means "nothing reusable
here".

Because nothing is deleted, `--keep-worktree` skips the dirty-worktree refusal: that check exists
only to protect uncommitted work from `git worktree remove`.

A unit whose worktree is its repository's **primary checkout** (a seat registered on a project's
main checkout, or an exited record left pointing at one) is closed without touching the checkout:
`close` ends its session and deletes its record, pane pointer, brief, and mailbox, but never
removes, resets, or cleans the checkout. Nothing on disk is deleted, so it needs no `--force` and
does not refuse uncommitted changes. `--force` is refused for such a unit, because it asks to
discard changes in the checkout. `retained` stays empty: the primary checkout is not a pool path.

## stop

```sh
npx cyberlegion unit stop <ref>
```

End a unit's session and keep the unit. `stop` tears down the pane and then checks that the
backend no longer lists it. After that it marks the record `stopped`: the record has no pane, but
its id, handle, inbox, brief, worktree, and last-seen time stay as they were. A stopped unit is
never pruned, and it is still addressable by handle, so mail sent to it while it has no session
lands in its inbox.

Output: `stopped` (id), `pane`, `verified`, `already`. `verified: false` means the backend gave no
pane list to check against: the stop is recorded but not confirmed. If the backend still lists the
pane after the teardown, `stop` fails and leaves the record unchanged. It refuses a standing or
service record (it has no runtime) and the caller's own session.

## restart

```sh
npx cyberlegion unit restart <ref> [--no-wake] [--fresh]
```

Give a unit a new session and keep the unit. `restart` first stops a session that is still
running, using the same verified stop. It then opens a new session at the unit's cwd with the
launch command the unit was spawned with (the harness default for older records). It binds the
record to the new pane and rings the session. A unit with a worktree opens in its own workspace.
A `--cwd` unit opens in a tab.

| Option | Meaning |
|---|---|
| `--no-wake` | do not ring the new session; the caller briefs it by mail |
| `--fresh` | start an empty session and rebrief it, even when the conversation could be resumed |

Output: `restarted` (id), `previous` (pane), `pane`, `resumed`, `rung`.

A claude or codex unit resumes its last conversation. The harness's SessionStart hook (the plugin's,
or the one `init` installs) records the harness's session id on the unit each time a session starts
in its pane, and `restart` relaunches with `claude --resume <id>` or `codex resume <id>`. The ring then
tells the session to continue its work. If the harness rejects the id, the plain launch command runs
instead. A cursor unit, a unit with no recorded session, a unit launched through a wrapper command, or
`--fresh` gets an empty session: it is rebriefed from its brief file. Either way its pending mail is
still in its inbox. If the new session cannot be opened, the unit is left `stopped`, and running `restart`
again recovers it. `restart` refuses a unit whose cwd is gone, because that unit needs replacing, and
an `exited` unit, whose session ended without a `stop`: spawn a new unit, or [`rebind`](#rebind) a
session you resumed by hand.

## rebind

```sh
npx cyberlegion unit rebind <ref>
```

Run inside a pane where you started the harness by hand, for example with the harness's own resume
flag. `rebind` binds the unit to that pane, so the session is this unit, with its inbox and brief.
It refuses a pane that another live unit holds, and it refuses a unit that may still be running in
another pane (stop it first).

## show

```sh
npx cyberlegion unit show <ref> [--format json]
```

The read-only runtime view for dashboards and controllers. Output: `id`, `handle`, `harness`,
`status` (as recorded), `liveness` (probed now), `activity` (read now, see [Activity](#activity)), `pane`, `cwd`, `worktree`, `shared` (the
[shared worktree](#shared-worktree)'s root, `-` when none; `sharedWorktree` under `--format json`), `lastSeen` (as
recorded), and `controls`. `show` writes nothing, so any number of clients can watch and reconnect
without owning anything, and closing a client leaves every runtime running.

| `liveness` | Meaning |
|---|---|
| `live` | the backend lists the unit's pane |
| `gone` | the backend answered, and the pane is not in its list; the recorded status is left as it was |
| `unknown` | no pane is known, or the backend gave no answer |
| `stopped` / `exited` | read from the record |
| `none` | a standing or service record, which has no runtime |

`controls` is worked out from the record and the probed liveness. It never comes from a pane's
display name. `focus`/`nudge`/`read` appear only when the unit is `live`, and `clear` needs a
harness with an honest reset. `stop` needs a known pane, `restart` a runtime that is not `exited`, a
launchable harness, and an existing cwd, and `rebind` a `stopped`, `exited`, or `gone` runtime.

### Activity

`activity` says what a unit's session is doing now. It is read, never recorded, and never guessed.

| `activity` | Meaning |
|---|---|
| `working` | mid-turn |
| `idle` | waiting for its next prompt |
| `blocked` | waiting on a person, such as a permission prompt |
| `done` | finished a turn nobody has looked at yet (herdr's word) |
| `unknown` | no source reports the session; never read as `idle` |

The harness's own word comes first. A Claude Code unit is read from Claude's session file for the
conversation the unit records (`$CLAUDE_CONFIG_DIR/sessions/<pid>.json`, else
`~/.claude/sessions`). That works under any multiplexer or none: `busy` reads `working` and
`waiting` reads `blocked`. A file counts only while its process is the one that wrote it, since
files outlive their sessions and pids are reused. Then comes herdr's per-pane agent status, which
herdr keeps for every harness it integrates with (Claude, Codex, Cursor, Grok). It is matched by the
unit's terminal id, so a moved pane still answers. tmux has no agent feed, and Codex, Cursor, and
Grok write no status of their own, so on tmux or outside a multiplexer those units read `unknown`.

### Backend recovery

| Backend | stop | restart | rebind |
|---|---|---|---|
| tmux | kills the pane, then verifies with the pane list | opens a fresh window at the unit's cwd | from inside a tmux pane |
| herdr | closes the pane, then verifies with the pane list | opens a fresh workspace or tab at the unit's cwd | from inside a herdr pane |
| no multiplexer | no pane to stop; the record is marked stopped | refused, because no backend can open a session | refused, because there is no pane to bind |

A claude or codex unit with a recorded conversation resumes it on restart. Every other restart is
a fresh session plus a rebrief. A unit whose worktree or cwd is gone needs a new unit (`spawn`) and a new brief.

## focus

```sh
npx cyberlegion unit focus <ref>
npx cyberlegion unit focus [--repo <name>] [--branch <name>]
```

Move input focus to a peer's session. `<ref>` is a unit id, handle, or worktree branch/CR ref.

Without a ref, `--repo` and `--branch` pick the unit by its record. `--branch` matches the unit's
worktree branch. `--repo` matches the folder name of the worktree's primary checkout, or of the
unit's cwd when it has no worktree. Given together, both must match. Only live units count.

- One match: focus moves to that unit's pane, and the output names the unit by its id.
- More than one match: the command fails and lists each candidate. It never picks one.
- No match: the command fails and names the selector.

A ref and a selector together are refused. A caller that starts from an issue or a pull request
resolves it to a branch first; cyberlegion does no tracker lookup.

Each focus is recorded in cyber-mux's jump history, so `cyber-mux focus --back` run in the unit's
pane returns to the pane the focus came from. The history lives in `~/.agents/cyber-mux/jumps.json`,
or under `$CYBER_MUX_STATE_DIR` when that is set.

## nudge

```sh
npx cyberlegion unit nudge <ref> [--message <text>]
```

Deliver text as a turn in a peer's session. `<ref>` is a unit id, handle, or worktree branch/CR
ref. `--message <text>` is the text the peer receives as its next turn, so it is how you relay a
decision straight into a peer's session. Without it, the nudge sends the standard delivery
doorbell, which tells the peer to check its mail; the message it points at lives in the mailbox.
See [Mail Model](/cyberlegion/concepts/mail-model/).

## read

```sh
npx cyberlegion unit read <ref> [--lines <n>]
```

Scrape a peer's session screen. `--lines <n>` caps the trailing lines captured.

## clear

```sh
npx cyberlegion unit clear <ref>
```

Reset a warm peer's context to cold by injecting its own harness's fresh-context command. Keeps
the pane/session warm; tears down nothing. Output: `cleared` (ref), `pane`, `command` (the
injected command).

## Related

- [The Spine](/cyberlegion/concepts/spine/): the agent / unit / pane nouns
- [CLI: mail](/cyberlegion/cli/mail/): the mailbox every registered unit gets
- [CLI: agent](/cyberlegion/cli/agent/): the definitions `--agent` resolves
- [Skill: legate](/cyberlegion/skills/legate/): decides *when* to spawn or close a unit
