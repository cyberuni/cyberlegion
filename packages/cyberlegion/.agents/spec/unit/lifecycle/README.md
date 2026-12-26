---
spec-type: behavioral
concept: [cyberlegion]
---

# unit lifecycle — warm peer session lifecycle over a multiplexer

## What

Spawn, scrape, focus, nudge, **clear**, and close a warm interactive peer via tmux/herdr. Migrated
CR-2 from `session/` (`cyberlegion-cli-realign`, ADR-0024): the lifecycle half of `unit` —
registration and discovery live in the sibling `unit/registry` node; backend selection and placement
moved to the new `mux/` node (a real architectural layer, not a command noun).

## Use Cases

**Subject** — opening a genuine sibling peer session — in a new git worktree it creates, or in an
existing directory a caller supplies (`--cwd`) — and its session pane, then tearing it back down
cleanly — the deterministic inverse pair:

- **spawn opens a new peer session and registers the peer it opened** — `unit spawn
  --harness <h> --task <text>` (or `--brief-file`) creates a real git worktree distinct from the
  primary checkout, opens a session backend (tmux or herdr, selected by environment — see `mux/`)
  with its cwd set to that worktree, then registers the peer (`status: active`, `spawnedBy` the
  caller's own id when it has one, and the launch command it ran, so `unit restart` can relaunch the
  unit the same way) and writes its pane pointer and brief file. There is no
  intermediate spawning status, and nothing later flips it (the hook injects no brief and mutates no
  status — `mail/surface`).
    - **Registration follows the launch, and no longer needs to precede it.** Under the retired
      split (ADR-0027) the child's own `SessionStart` hook read the record and the brief, so both had
      to exist before the harness booted. Nothing in the child reads either now — the peer learns of
      its brief from the wake, which is rung after `spawn` returns — so the ordering carries no
      contract. It does leave a window in which a crash strands a pane with no record; that is a
      robustness question for `unit/registry`'s reaping, not a claim this node makes.
      The scenario was titled *"spawn pre-registers the peer before the session actually launches"*
      and its section comment read *"registers the peer before it starts"* — both written under the
      old design, and neither backed by any `Then`. This re-spec **retitled both under Clearance**
      to what the scenario actually asserts (the peer is registered, active, attributed to its
      caller), rather than leaving a title that reads as a contract the suite does not hold.
    - **The record's `spawnedBy` is present or absent, never empty.** A caller that is itself a
      registered unit is recorded as the parent; a caller with no unit id of its own leaves the
      field off the record entirely rather than writing an empty or fabricated parent.
    - **The unit's `handle` is `--handle`, else the id's first 6 characters.** The handle no longer
      names the worktree directory: the worktree library names it, and a recycled worktree outlives
      the unit that first held it.
  - **The new worktree is always distinct from the primary checkout** — spawn refuses (throws) a
    `--worktree-path` that resolves onto the primary checkout rather than opening a session there,
    and the refusal runs **before anything is created**: afterwards no worktree was added at that
    path, no session was opened, and no unit was registered. That ordering is the promise, not the
    throw — the backstop checks that run *after* creation cannot honor it, and nothing rolls the
    created worktree (or, on the atomic route, the pane) back. A `--worktree-path` **outside** the
    primary checkout is accepted and the worktree created there.
  - **Where the worktree lands, and on which branch** — with no `--worktree-path`, the worktree is
    **leased** from the worktree library (`cyber-agentkit/worktrees`, `acquire`): an idle
    worktree a closed unit released is recycled onto the new branch, and only when none is idle is a
    new one created, at the library's own slot path `<parent>/<repo>.worktrees/<repo>-<n>` — a
    **sibling** of the primary checkout, never nested inside the primary's own tree. The lease is
    git's own lock on the worktree, its reason naming the holder `cyberlegion:<id>`; the record
    carries the lease so close can give it back, and the spawn reports whether the worktree was
    `reused`. The library never fetches, so spawn's own fetch (below) still decides the base, and the
    stamped marker is passed to it as ignorable, so an untracked marker never keeps a released
    worktree from reuse. With no `--branch`, it is created on `cyberlegion/unit-<id>`; `--branch
    <name>` names it instead.
  - **A `--worktree-path` bypasses the worktree library** — a caller-chosen path is outside the
    library's slot naming, and the library assigns paths a caller cannot choose. So that spawn
    creates the worktree at the path itself, holds no lease, and close removes it as it always has.
    A recycled worktree on the atomic route already exists, so the backend opens it in a workspace
    bound to it rather than creating one.
  - **Which commit the worktree's branch starts from** — the caller's local HEAD is often behind its
    upstream, and a unit cut from it starts stale and has to rebase before doing anything. So with
    no `--base`, spawn fetches `origin` in the primary checkout and cuts the branch from `origin/HEAD`
    (the remote's default branch). Every way that can fail — no `origin` remote (nothing is
    fetched), a failed fetch, no `origin/HEAD` recorded — falls back to local HEAD and says which;
    a spawn never fails for being offline. `--base <ref>` names the start point instead and nothing
    is fetched. The base is resolved after the primary-checkout refusal, so a refused spawn fetches
    nothing, and both creation routes cut from the same base. The spawn reports the base it used.
    Keeping a running unit current when trunk moves is not spawn's job; that stays with the fleet
    layer, which knows the merge order.
  - **Which repository the worktree comes from** — the repository the caller's current directory
    is in, unless `-C, --repo <path>` names another: the worktree is then added against the primary
    checkout of the repository containing `<path>`, and the default location above is beside *that*
    checkout. A `<path>` in no git repository is refused before anything is created. The flag exists
    so a caller spawning for another repository runs one bare `cyberlegion` command rather than
    `cd <repo> && cyberlegion ...`, which a harness allow list scoped to the CLI does not cover.
  - **Which route creates the worktree** — when the selected backend offers worktree creation **and**
    the placement is `workspace`, one atomic backend call creates the worktree and opens its
    workspace together (herdr nests the worktree under its source workspace). Otherwise — a backend
    without that capability, **or** a `tab`/`pane:*` placement on one that has it — `git worktree
    add` runs first and the session is opened by a separate call. Both halves of that compound
    condition matter: the plain route is reached two ways. Either way the new worktree is stamped
    with its own tracked `.agents/cyberlegion` marker, so the freshly spawned unit detects itself
    before its first commit.
  - **Or spawn into an existing directory without a worktree (`--cwd`)** — `unit spawn --cwd <dir>`
    opens the session in a directory that already exists, creating and removing no git worktree; the
    peer is registered with that directory as its cwd and no created worktree. When the directory
    sits inside a git checkout — typically another unit's worktree — the record carries that
    checkout as its `sharedWorktree` (root, branch, primary root, and `owner`, the id of the unit
    whose record owns that root, if any), kept apart from the owned `worktree`. It is read-only: it
    lets a sweep judge the unit by the work in that checkout, and close never acts on it. `--cwd` requires the
    directory to already exist (cyberlegion creates no directory), refuses the primary checkout (the
    same guard the created-worktree path enforces), and is mutually exclusive with the
    worktree-creating flags (`--branch` / `--worktree-path` / `--repo` / `--base`). This is the enabler that lets a caller
    (e.g. the `cyberfleet` fleet layer) own the worktree lifecycle and hand cyberlegion a ready
    directory to run in.
  - **Spawn resolves the default placement by mode — own visible space vs the caller's current
    space** — the fleet-layer caller (e.g. `cyberfleet`'s Operator) is mux-agnostic: it expresses
    intent ("this ship gets its own isolated, VISIBLE space"), never a mux placement. A spawn that
    **creates a new worktree** is exactly that intent, so with no `--at` it defaults to `workspace`
    (its own isolated, visible space, mapped per-mux in `mux/` — herdr nested workspace, tmux window).
    Placement carries no workspace identity — `MuxPlacement` is a closed set of four literals — so
    "independent of whichever workspace is focused" is unrepresentable at this seam rather than
    unasserted, and belongs to `mux/`. A `--cwd` spawn opted
    into an existing space, so with no `--at` it defaults to a `tab` in the caller's current space. An
    explicit `--at` always overrides the mode default (either direction). This keeps a bare `unit
    spawn` doing the right thing on any mux without the caller naming a mux-specific placement.
  - **A `workspace` placement is labeled so a human can find it by eye** — a unit's own visible space
    is what the human scans to locate a session, so spawn resolves a **label** for it and hands it to
    `mux/`: `<code>-<subject>`, capped at **30 characters including the code**. The **code** is a NieR
    YoRHa unit class chosen from the brief's leading action word, which falls into one of **three
    pairwise disjoint classes** — `A2-` when the action tears down or reverts, `9S-` when it is
    read-only recon (investigate / audit / review / diagnose and kin), `2B-` for build-and-change
    work, which is also the code for a brief whose leading word matches no action at all — so the
    same brief always yields the same code. (The classes share no word, so no brief can fall in two
    of them; the contract is the three classes, not the order the implementation happens to test
    them in.) The **subject** is `--handle` when the caller gave one (already the human's own short
    name for the unit), otherwise the brief's **first line with any content** — a leading blank line
    is skipped: lowercased, a **recognized** action word and any leading article dropped (the code
    already carries the action — an **unrecognized** leading word is kept, since it is the subject's
    own first noun), every run of non-alphanumerics collapsed to a single `-`, then whole
    `-`-separated words taken greedily while they fit the remaining budget, so the label ends on a
    whole word rather than mid-word — **with one exception**: a single first word wider than the
    whole budget is hard-truncated to fit, since the alternative is no subject at all, and that is
    the only case a label legitimately ends mid-word. A subject
    that survives none of that falls back to the unit's own 6-character short id — the same slice the
    default handle uses — so a label is always resolvable and always carries a code. Only a
    `workspace` placement is labeled; `pane:*` and `tab` pass none.
  - **The brief is delivered by file, never typed** — the resolved brief text is written to the peer's
    own brief file in the hub, never appended to the typed launch command.
  - **Spawn delivers the peer's first turn — a fresh paned session boots idle otherwise** — for a
    paned agent, payload-delivery (the brief file, above) and turn-delivery (a taken turn) are two
    separate acts: the brief stays on disk and no hook injects it, and the model takes no turn on its
    own — it sits at an idle prompt, brief unread, until something rings it.
    A subagent needs no ring (the caller's Task call *is* the turn), but `unit spawn` always opens a
    real session, so it rings a **best-effort first-turn doorbell** over the same boot-race-aware
    submit-verify path `nudge` uses (submit once, then flush the staged buffer up to a bounded cap).
    That ring **carries the instruction**: it tells the peer to read the brief **at its file path** and
    begin, naming the path rather than carrying the brief's body — so the peer acts on its brief with
    no human nudge and the brief is still never re-typed. The ring counts as rung only once the
    harness **posts** the doorbell to its transcript or queue, not merely once the text leaves the
    input box: a doorbell typed before a booting harness drew its box vanishes the same way, and
    counting that as rung reported a peer briefed that never was. A doorbell that is neither staged
    nor posted is given one more settle, then typed again — the lost copy never reached the harness,
    so this is not a duplicate. This is **mechanism, not routing** —
    it completes the spawn, it does not select a backend — so it stays within the CLI's dumb-hands
    charter and fixes every caller at once (Operator, Pod, and the Legate's `channel` dispatch
    strategy). The ring is best-effort exactly like `mail/doorbell`'s delivery ring — and the
    containment covers **all three** of its ways to fail, not just the visible one: the harness never
    boots past its splash within the cap, the pane is already gone, or **no session backend can be
    resolved at all** by the time the ring runs (the adapter is resolved lazily *inside* the
    containment, so a backend that has since gone away degrades to a warned no-op rather than a
    failed spawn). Each is reported as a **warning**, never a failed spawn — the peer, worktree, and
    session are already created. The containment covers the **ring only**: spawn's own refusals
    (harness, brief, primary checkout) still throw. `--no-wake` opts out
    (mirroring `mail send --no-nudge`) for a caller that will drive the first turn itself.
  - **Spawn answers the harness's folder-trust prompt before it rings** — a harness opened in a
    folder it does not trust stops at a trust prompt and waits for a person. Its hooks do not run,
    so the unit never reads its brief and never reports. Ringing the doorbell into that prompt is
    worse than leaving it: Claude Code focuses "No, exit", so the doorbell's Enter quits the
    harness, and an "a" anywhere in the doorbell text answers cursor-agent's prompt. So before the
    first-turn ring, spawn reads the new pane until the harness either shows its trust prompt or
    settles on a screen without one. Each harness's prompt is recognised by its own wording, and
    answered with its own keys: Claude Code takes Down then Enter, Codex takes `1` then Enter, and
    cursor-agent takes `a`. Where a key only moves the selection, spawn confirms the screen shows the
    trust option selected before it presses Enter, so a dropped key can never confirm the exit
    option. Who answers depends on who made the folder. A **worktree spawn** created the folder from
    the caller's own repository, so spawn accepts the prompt. Claude Code and Codex both save that
    trust against the main repository's root, so a repository's worktrees prompt at most once. A
    **--cwd spawn** names a folder spawn did not make, such as a new repository, so spawn sends no
    trust key: it rings nothing and reports that a person must answer the prompt in the unit's pane.
    The one exception is a spawn whose folder a person already vouched for, which this node does not
    decide: the delivery doorbell's spawn into a standing owner's **home** opens a folder that a person
    named at `unit register --standing --home`, and that recorded consent is why it accepts the prompt
    (the trust step takes *accept or leave for a person* as a parameter; `mail/doorbell` owns the
    decision to pass *accept*, and the `unit spawn --cwd` verb itself never does).
    A prompt that is still showing after the accept keys is reported the same way. Both reports name
    the folder, the harness, and the pane. The spawn itself still lands (record, worktree, session),
    so a person can answer the prompt and then `unit nudge` the unit. The trust step runs with
    `--no-wake` too, since a unit stuck at the prompt is no use to a caller that rings it later.
  - **Spawn types nothing into a pane that is not an agent** — a prompt's wording changes between
    harness releases, so "no known prompt" is not evidence of a ready harness. Two screens block the
    first turn: a dialog spawn does not recognize (a list of choices under a dialog footer or a
    trust question, with no empty input box), and a harness that has handed the pane back to the
    shell. A shell prompt has no wording of its own, so the typed launch line ends with an echo that
    prints a marker when the harness returns. Spawn looks for both while it watches for the prompt,
    and again before each keystroke of the doorbell, since either can appear late. It rings nothing,
    exits non-zero, and says what a person must do: answer the dialog and nudge the unit, or, for an
    exited harness, remove the unit and spawn again. `service start` does not record an exited unit
    as the service's owner.
  - **An unmapped harness errors before anything launches** — `--harness` outside the launch map
    throws naming the launch map, before any worktree, session, or unit is opened. Which names are
    accepted, and when an input is the deprecated cursor alias, is the resolver in `unit/registry`.
    It returns the harness to store and launch, and whether that input was the alias. Spawn launches
    the returned harness and, when the alias flag is set, says on stderr that cursor is deprecated.
    It does not decide the alias again. The launch map is `claude`, `cursor`, `codex`, and `grok`
    when the `grok` executable resolves on PATH.
  - **No brief source errors** — neither `--task`, `--task -` (stdin), nor `--brief-file` given
    throws asking for a brief; no worktree is created, no session is opened, and no unit is
    registered.
  - **What "before anything launches" does and does not cover.** Every refusal above guarantees the
    same three absences — **no worktree, no session, no registry record** — and no more. The suite
    holds that at every one of the seven refusal edges, checked as a family rather than site by
    site: two judge rounds running found this same gap at sites a per-site fix had missed. The hub's
    own marker directory (`ensureMarker`) is created *ahead of every guard*, so a blanket "nothing
    is created" would be false; the suite deliberately asserts the three artifacts rather than the
    blanket.
    **The uniformity is held deliberately, including where one column is inert on a particular
    path — and that exception is recorded here rather than left silent.** On the two `--cwd`
    non-exclusivity refusals (`SPF -- no`, the directory that does not exist, and `SPG -- yes`, the
    primary checkout) `no worktree is created` cannot fail: the `--cwd` mode creates no worktree on
    any path, so deleting the guard under test still leaves that column true. Both scenarios still
    discriminate on their other two columns, and the column is **kept** because the family is the
    checkable unit: a reader (or a later sweep) comparing the seven refusals must be able to read
    the same three absences at each, and a column silently dropped at two sites is indistinguishable
    from a column someone forgot. It is *not* inert at the third `--cwd` refusal (`SPD -- yes`,
    mutual exclusion), where a dropped guard would honor `--worktree-path` and create one — which is
    exactly why the column belongs to the family. Anything beyond this named pair should be assumed
    live until shown otherwise.
    Separately, **backend selection runs first and pre-empts every refusal below it**: outside tmux
    and herdr, an unmapped `--harness`, a brief-less spawn, all three `--cwd` refusals and the
    `--worktree-path` primary-checkout refusal alike report that a session backend is required,
    never their own message — six of the seven, all but the no-harness refusal (`SPH -- no`), which
    the CLI resolves ahead of `SPX`. That refusal belongs to `mux/` (see
    Non-goals), and the discriminating errors above are reachable only where a backend exists.
  - **A brief source is read from exactly one of three places** — `--brief-file <path>` reads the
    file, `--task -` reads stdin, and `--task <text>` takes the text itself. All three land in the
    peer's own brief file; none is ever typed into the launch command.
  - **--agent/--agent-file realizes a resolved def's launch** — when `--agent <name>` or
    `--agent-file <path>` is given, the resolved def's harness/model/instructions compose the launch
    command in place of the harness's bare default binary; an explicit `--harness` still overrides the
    def's own harness tag. When the `grok` executable does not resolve, cursor is the one harness
    whose CLI cannot take the def's instructions (`agent/`), so for a cursor def the realized launch
    hands them to the brief instead: the brief file opens with an `## Agent instructions` heading
    carrying the def's instructions, then a `## Brief` heading carrying the task. The headings make
    it visible that the instructions arrive as the peer's first user turn rather than a system prompt.
    On claude, codex, and grok the brief file holds the task alone, and grok carries the instructions
    on the launch as `--rules`. When the `grok` executable resolves, a cursor def is that grok launch:
    the command starts with `grok`, the instructions are `--rules`, the brief is the task alone, and
    stderr says that cursor is deprecated. With `--no-wake`, a cursor peer on a machine where grok
    does not resolve sees its instructions only once something has it read the brief. The workspace
    label still draws its code and subject from the task, never from the prepended instructions
    heading.
  - **--model/--effort override one launch** — `--model <name>` and `--effort <level>` set the model
    and effort for this spawn only. Precedence is **flag > agent def > harness default**: a flag beats
    the def's own tag, and a def's tag beats the harness's own default. A flag never writes back to the
    def, which stays the one source of what an agent *is*. The flags also work without a def, on a
    bare `--harness`: they compose a launch from that harness's binary, where a spawn with neither flag
    keeps the harness's unadorned default. `--effort` goes through `agent/`'s per-harness effort
    control. When the `grok` executable does not resolve, cursor carries effort only in a flat model
    id that `cursor-agent models` lists (`<model>-<level>`), so for a cursor spawn with both a model
    and an effort `unit spawn` runs `cursor-agent models` and launches the listed id. When no such id
    is listed, or the listing fails, it **launches the model without the effort**, warns on stderr
    naming cursor, the effort and the unlisted id, and reports the effort as `<level> (not applied)`.
    A cursor effort (from `--effort` or the def) with no model from either source likewise **launches
    at the harness default without the effort**, warns naming the missing model, and reports it not
    applied — neither case throws. When the executable resolves, grok carries `--model` and `--effort`
    as its own flags, including an effort with no model, and a cursor spawn is that grok launch plus
    a stderr line saying that cursor is deprecated.
    The spawn output reports the `model` and `effort` it launched with, from whichever source won, and
    `(harness default)` when no source set one — so a caller can check the launch it asked for is the
    launch it got.
    - *Actors.* A dispatcher launching one brief on a different model or effort than the def's
      default, without writing a second def that differs in one line; and whoever reads the spawn
      result afterwards to confirm what actually launched.
    - *Surface.* `--model` and `--effort` each combine with `--harness`, `--agent` and
      `--agent-file`; no combination is forbidden. `service start` shares the spawn options and so
      accepts them too, but reports nothing new.
- **close tears down the worktree + session and reaps the state — spawn's deterministic inverse** —
  `unit close <ref>` removes the peer's git worktree, tears down its session pane, and reaps its
  registry record, pane pointer, stored data (brief), and **mailbox**. Close is the one destructive
  end of a unit: to end only the session and keep the unit, use `unit stop` (`unit/runtime`).
  - **The mailbox is deleted through the mail side, not by close** — close asks the mail store to
    remove the unit's mailbox (read and unread messages alike) instead of deleting inbox files
    itself, so where a mailbox lives stays the mail side's concern. Only the closed unit's mailbox
    goes; every other unit's inbox is untouched.
  - **The unit's repository comes from the unit, never from the caller's directory** — a
    fleet-level caller closes units from wherever its own session runs, usually another repository,
    and git asked there to remove the unit's worktree refuses. A worktree still on disk names its own
    repository (`git -C <worktree> rev-parse --git-common-dir`); one already gone is found through the
    primary checkout `spawn` records on the unit's `worktree` record. Close works the same from
    another repository, from a directory outside any repository, and from inside the unit's own.
  - **Closes a unit on the primary checkout without touching the checkout** — a unit whose
    worktree root equals the primary checkout of its own repository (a live seat on a project's
    main checkout, or an exited record left pointing at one) has its session torn down and its
    record, pane pointer, brief and mailbox reaped, exactly as any close. The checkout is never
    removed, reset or cleaned, so the dirty check does not apply and no `--force` is needed. The
    result names no retained worktree: the primary checkout is not a pool path. **`--force` is
    refused** for such a unit — it asks to discard changes in the checkout — and the refusal reaps
    nothing and tears nothing down.
  - **Refuses a dirty worktree unless --force** — uncommitted changes in the worktree abort the
    close and leave the worktree and its uncommitted changes on disk, together with the record, the
    pane pointer, and the stored brief — which is what makes the close retryable; `--force` discards the changes and proceeds, and
    the removal itself is forced, so untracked and modified files cannot make git refuse it. A
    **clean** worktree needs no `--force`. The marker `spawn` stamps into the worktree is
    cyberlegion's own file, not the unit's work, so an untracked marker alone does not make the
    worktree dirty — in a project that does not track the marker, every spawned worktree carries it
    untracked, and counting it would make every plain close demand `--force`. Anything else
    untracked, including other files beside the marker, still counts.
  - **`--keep-worktree` reaps everything but the checkout** — the flag leaves the worktree on disk,
    tears the session pane down, reaps the record, pane pointer and brief exactly as an ordinary
    close does, and **reports the retained path** so a pool manager can pick the directory up (detach
    it to `main` and spawn the next unit into it with `--cwd` — far cheaper than a fresh checkout).
    The retained path is reported **only when a worktree was actually there to keep**: an ordinary
    close, or a keep-close whose worktree had already vanished from disk, names none rather than
    handing a pool a path that no longer exists. Under this flag the **dirty check is relaxed**:
    it exists only to stop `git worktree remove` from discarding uncommitted work, and nothing is
    removed here — keeping it would refuse a close that destroys nothing and push the operator toward
    `--force`, the strictly *more* destructive flag, to obtain the strictly *less* destructive
    outcome. A unit on the primary checkout closes the same with the flag as without it, and
    `--keep-worktree --force` on one is still refused, as `--force` alone is.
  - **Completes the reap when the worktree or pane is already gone** — a worktree already absent from
    disk, or a pane the session backend can no longer find, is tolerated; the reap (record, pane
    index, stored data) still completes. A worktree whose directory is gone may still be registered
    with git, holding its branch — a removal interrupted after the directory went — so close runs
    `git worktree prune` in the repository the record names; a record with none (a registered
    session, or one from before spawn recorded it) prunes nothing. When **no pane can be resolved at all** (the record carries
    no locator and the pane index holds no entry for it), nothing is torn down, another unit’s
    pane-index entry is left unchanged, the reap still completes, and the result names no pane.
  - **A genuine teardown failure aborts before any reap** — when worktree removal itself fails (not
    "already gone" but a real error), the command aborts, **before the pane teardown**, and leaves
    the record intact so the close is retryable, never leaving a half-reaped unit. The ordering is
    the contract: a close that tore the pane down and only then threw would destroy exactly what the
    retry needs.
  - **An unresolvable id errors** — closing an id that resolves to no registered unit (by id, handle,
    or worktree branch/CR ref) throws naming it, and **no unit's** record or stored data is removed —
    not merely the named id's (there is none), but no other registered unit's either, which is the
    half that can actually fail: a resolver that fuzzy-matched an unresolvable id onto a live unit
    would reap the wrong one.
  - **Reaps only the targeted unit's state** — another unit's record, pane pointer, and stored data are
    left untouched.
  - **close on a `--cwd` unit removes no worktree** — a unit spawned with `--cwd` has a recorded cwd
    and no created worktree; close tears down its session pane and reaps its record but attempts no
    worktree removal, and **the directory the caller supplied is still there afterwards** —
    cyberlegion removes no directory it did not create. The same holds for its `sharedWorktree`:
    close never removes, prunes, or checks that checkout, and never releases the lease its owner
    holds on it, even with `--force`.
- **focus beams the attached view all the way to a peer's pane — across workspace and tab** — `unit
  focus <ref>` resolves the peer (by id, handle, or worktree branch/CR ref) to its pane and moves the
  attached client's *view* all the way there, not just within the current workspace. A single
  pane-level focus is not enough: a peer in another workspace/tab is never reached that way (herdr has
  no focus-a-pane-by-id form, and even a valid pane focus never switches the client's active
  workspace/tab). So focus **resolves that pane's own workspace and tab from the backend** and drives
  the full chain — herdr `workspace focus <ws>` → `tab focus <tab>` → the pane (the peer's pane is its
  tab's active pane); tmux `switch-client` → `select-window` → `select-pane` — so the attached view
  lands on the peer's pane rather than silently no-opping in the caller's current workspace. It stays
  **best-effort within** (the backend owns the actual move) but **surfaces a failure rather than a
  false success**: if the recorded pane no longer resolves to a live pane in the backend, focus throws
  that it could not beam there and switches nothing — never reporting `focused` on a silent no-op.
  (The unresolvable-ref / no-known-pane cases fail loud earlier still, at ref resolution — see below.)
  - **focus can pick the unit by its worktree instead of a ref** — `unit focus --branch <name>` and
    `unit focus --repo <name>` select the unit by its record, so a caller that knows a PR's head
    branch or a repository need not look the handle up first. `--branch` matches
    `worktree.branch`; `--repo` matches the folder name of `worktree.primaryRoot`, else of `cwd` for
    a unit with no recorded primary checkout. Given together, both must match. Only live records
    are candidates (an exited unit has no session to focus). **Exactly one match** is focused,
    through the same pane prelude and the same cyber-mux session adapter as a ref, so whatever
    cyber-mux records about a focus it records here too. **More than one** fails listing each
    candidate's id, and never picks one. **None** fails naming the selector it was given. A ref and
    a selector together, or neither, is refused before anything is resolved. Issue and PR lookup
    stays out of cyberlegion: `--branch` is where a tracker-aware caller meets it.
- **nudge rings a peer's session — a doorbell that carries a message, robust to the harness boot
  race** — `unit nudge <ref>` delivers a message as a turn to the peer's pane through the session
  adapter (a live agent session only acts on real input; an empty keystroke is a no-op). The default
  message points the peer at its inbox; `--message <text>` overrides it, and an **empty**
  `--message` falls back to the default rather than ringing an empty keystroke. The mail the peer already
  has is the real payload — `mail/surface`/`mail/wait` read it on that turn. **A successful nudge
  means the peer actually took the turn (input submitted), not merely received staged text.** A
  single atomic text+Enter submit races the harness boot: fired while the TUI is still on its
  splash/init screen, the Enter is swallowed and the text stages unsent in the input box while the
  ship idles at $0.00. So nudge **submits, then verifies and retries**: it reads the pane back, and if
  the nudge text is still staged unsent it **flushes the already-staged buffer** (a bare submit, never
  re-typing — so the turn carries the message once, not once per retry) up to a **bounded cap**. If
  the turn is still not taken after the cap, nudge **fails loud** rather than reporting a false
  success — killing the silent idle-at-$0.00 mode. Text still at the bottom of the screen is not
  proof the turn was not taken: some harness screens take the turn and put the same text back in
  the input box (cursor-agent with a rejected login posts it to the transcript or the follow-up
  queue, then restores it), and a flush there rings again. So nudge counts the screen rows carrying
  the text before it rings: a swallowed Enter adds one (the input box), and two or more new rows
  mean the turn was taken, so nothing is flushed. `nudge` has **two** distinguishable failure
  exits and says which it hit: a pane the backend no longer knows fails naming the gone pane, and a
  pane that keeps the text staged past the cap fails saying the peer never took the turn. This is
  also where `nudge` and the spawn ring deliberately part: the same staged-past-the-cap condition
  **fails** `nudge` and only **warns** a spawn. This is adapter-general: the same fire-and-forget
  submit shape exists on both the herdr and tmux adapters, so the verify+retry lives above them and
  the bare-submit primitive is added to each.
- **read scrapes a peer's session screen** — `unit read <ref> [--lines <n>]` captures the target
  pane's current output through the session adapter. `--lines <n>` **bounds** the capture to that
  many trailing lines; with no `--lines`, the backend's own default capture is taken. Output follows
  the global `--format`: `json` wraps the scrape in an envelope naming the ref and the pane, the
  default prints the raw scrape alone.
- **focus, nudge, and read need a live target — the same fail-loud floor as `clear`** — each first
  resolves the ref to a peer and then to a live pane before touching the session adapter, so both
  error cases fail loud with the adapter untouched: an **unresolvable ref** (no unit addressable by
  that id, handle, or worktree branch/CR ref) throws naming the ref, and a **registered unit with no
  known session pane** throws that the unit has no known session pane. Nothing is focused, delivered,
  or scraped in either case — the guard runs before any adapter call.
  - **Two routes resolve the pane** — the record's own pane locator, else the pane index keyed by the
    unit's id. The index is the herdr route: a herdr peer stores its pane only there.
    **Known implementation defect, filed as a follow-up and deliberately not specified as correct:**
    the index lookup returns a *sanitized filename stem* — every character outside `[A-Za-z0-9_-]`
    replaced by `_` — so a tmux pane `%3` comes back as `_3` and addresses nothing. Only the record
    route round-trips safely on tmux. The frozen scenario covers the herdr route the code intends;
    it does not bless the tmux behavior.
- **clear resets a warm peer's context while keeping it warm** — `unit clear <ref>` injects the
  peer's **own harness in-session fresh-context command** into its pane through the session adapter,
  returning the conversation to a cold state **without** tearing down the session, removing the
  worktree, or reaping the registry record — the pane/process stays warm (no cold-start cost), only
  the context goes cold. This is the warm/cold decoupling primitive: warmth is the unit, coldness is
  the context. The command is resolved from a **per-harness reset map** keyed on genuine
  fresh-context semantics, never on the literal word `/clear`: `claude`/`codex`/`copilot` → `/clear`,
  `cursor` → `/new-chat`, `grok` → `/new` (the command grok documents for a fresh conversation; `/clear`
  is its alias). A harness whose apparent clear does **not** truly empty the model context
  (e.g. `gemini`, where `/clear` wipes only the terminal screen), or any harness absent from the map,
  **fails loud** naming the harness — never a silent no-op and never a false-friend command that
  leaves stale context behind, and so does a record carrying **no harness at all**, which is refused
  before any command is even resolved. Injection is best-effort like `nudge` (the harness owns the
  actual reset); `clear` asserts the command was sent, not that the context is provably empty.
  - **Sent means typed *and* entered.** The reset goes in through `submit` (type the text, then
    press Enter), never `sendText` (type the characters, press nothing) — a one-shot reset command
    left staged in the input box never runs, which would be a silent no-op wearing the shape of a
    success. **Known exposure, filed as a follow-up:** `clear` submits without the read-back verify
    `nudge` uses, so a reset fired at a still-booting harness can stage unsent while `clear` reports
    success. That is the *submission* race, a different thing from the best-effort caveat above.
  - **`copilot` is in the reset map but cannot be reached through spawn.** The map is deliberately
    string-keyed, while the launch map spans `claude`, `cursor`, `codex`, and `grok` when its
    executable resolves, so a `copilot` record can only be hand-written or migrated. The suite's
    per-harness rows cover the spawnable harnesses, including `grok`; `copilot` carries no row
    rather than a row nothing can construct.

**Non-goals** — resolving an agent definition and realizing its launch string from `--agent`/
`--agent-file` (`agent/` owns the def format, lookup and `realizeLaunch`; this node owns only the
seam where the realized command reaches `unit spawn`, which its own `--agent` scenarios freeze), the
unit registry and self/peer discovery (`unit/registry`), backend selection and
placement (`mux/`), mail send/inbox/read/ack (`mail/`), thread correlation and the bounded `mail
await`/`watch` (`mail/wait`), hook-based mail injection into a harness turn (`mail/surface`) —
this node only owns the session lifecycle (spawn/close/focus/nudge/read/clear) and the worktree it
creates (when it creates one — a `--cwd` spawn opens into a caller-supplied directory and owns no
worktree). `clear` owns only injecting the harness's fresh-context command into the pane — it never
verifies the harness actually emptied its context (best-effort, the harness owns the reset), and the
routing decision to reset a warm unit belongs to the caller (the Legate plugin / an SDD conductor),
not this mechanism. The **first-turn ring** owns only delivering the taken turn on a fresh paned
spawn — two adjacent capabilities are explicitly out of scope: a **warm agent pool** (mailing +
ringing an existing idle unit instead of spawning a fresh one) and a **`--visible` axis** (letting a
human force a paned session for a cold one-shot they want to watch — paned-vs-subagent is derived
today from `warm × interactive × mux`). Both are noted, not built here.

## Control Flow

Six verbs over **four decision graphs plus one shared prelude**. `spawn` runs the creation graph and
then two sub-graphs of its own — the workspace **label** resolution and the **first-turn ring**;
`close` is its deterministic inverse; and `focus` / `nudge` / `read` / `clear` all enter through the
same **live-target prelude**, which is why their guard scenarios are identical in shape.

The graphs are drawn from the implementation, not from the suite: an edge with no scenario shows up
below as a gap in the `## Scenario map`, which is the only thing that map is for.

### spawn — resolve the launch, guard, create, register

Launch resolution runs in the CLI (`cli-input`) **before** `spawn`'s own guards, so a spawn that can
name no harness is refused ahead of a missing `--task`. Def resolution itself belongs to `agent/`;
this graph draws only the seam. Two nodes below are drawn because they **change what the other
refusals can be observed to do**: `SPM` creates hub state ahead of every guard, and `SPX` (backend
selection, owned by `mux/`) throws ahead of both the launch-map and brief refusals.

```mermaid
graph TD
  SP0["unit spawn"] --> SPA{"--agent/--agent-file given?"}
  SPA -- yes --> SPA1["compose the launch from the def: harness, model, effort, instructions — an explicit --harness/--model/--effort overrides the def's own"]
  SPA -- no --> SPMF{"--model or --effort given?"}
  SPMF -- no --> SPA2["launch := the harness's own default command, unadorned"]
  SPMF -- yes --> SPA3["compose the launch from --harness with that model/effort (no --harness: nothing to compose, SPH refuses)"]
  SPA1 --> SPAL
  SPA3 --> SPAL
  SPA2 --> SPAL{"the resolver's result: harness, and whether the input was the cursor alias"}
  SPAL -- "grok, not the alias" --> SPALG["launch binary := grok; stderr does not say cursor is deprecated"]
  SPAL -- "grok, the alias" --> SPALC["launch binary := grok; stderr says cursor is deprecated"]
  SPAL -- "claude, cursor, or codex, and an effort is set" --> SPEF
  SPAL -- "claude, cursor, or codex, and no effort" --> SPH
  SPALG --> SPEFG{"an effort is set on a resolved grok launch?"}
  SPALC --> SPEFG
  SPEFG -- yes --> SPEFG1["--effort, and --model when one is set, including an effort with no model"]
  SPEFG -- no --> SPH
  SPEFG1 --> SPH
  SPEF{"the effort realizable on the resolved harness? cursor carries it only in a listed model-level id"}
  SPEF -- no --> SPEF1["drop the effort: launch the model (or the harness default) without it, warn on stderr, report effort (not applied)"]
  SPEF -- yes --> SPH
  SPEF1 --> SPH
  SPH{"a harness resolved, from either source?"}
  SPH -- no --> SPH1["throw: needs --harness, or --agent/--agent-file resolving one"]
  SPH -- yes --> SPM["ensureMarker — the HUB's own marker, created ahead of every guard below"]
  SPM --> SPX{"a session backend is selectable?"}
  SPX -- no --> SPX1["throw — owned by mux/; PRE-EMPTS both refusals below"]
  SPX -- yes --> SPB{"harness in the launch map?"}
  SPB -- no --> SPB1["throw naming the map — no worktree, session or record"]
  SPB -- yes --> SPC{"a brief source given? --brief-file, --task -, or --task text"}
  SPC -- no --> SPC1["throw asking for a brief — no worktree, session or record"]
  SPC -- yes --> SPD{"--cwd combined with --branch/--worktree-path/--repo/--base?"}
  SPD -- yes --> SPD1["throw: mutually exclusive"]
  SPD -- no --> SPR{"--repo given and its path in no git repository?"}
  SPR -- yes --> SPR1["throw: not inside a git repository — no worktree, session or record"]
  SPR -- no --> SPE{"--cwd given?"}
  SPE -- yes --> SPF{"the dir exists?"}
  SPF -- no --> SPF1["throw: must already exist"]
  SPF -- yes --> SPG{"resolves onto the primary checkout?"}
  SPG -- yes --> SPG1["throw: refuses the primary checkout"]
  SPG -- no --> SPO["at := --at ?? tab; write the shim (SPS), open the session; worktree := none; sharedWorktree := the checkout the directory sits in, with the unit that owns it, if any"]
  SPE -- no --> SPI["primary := primary checkout of --repo's repository ?? the current directory's; branch := --branch ?? cyberlegion/unit-id; at := --at ?? workspace"]
  SPI --> SPJ{"--worktree-path given and it is the primary checkout?"}
  SPJ -- yes --> SPJ1["throw BEFORE anything is created or opened"]
  SPJ -- no --> SPBA{"--base given?"}
  SPBA -- yes --> SPBA1["base := --base; nothing fetched"]
  SPBA -- no --> SPBB{"origin remote exists AND git fetch origin succeeds AND origin/HEAD is set?"}
  SPBB -- yes --> SPBB1["base := origin/HEAD's branch (e.g. origin/main)"]
  SPBB -- no --> SPBB2["base := HEAD; report the fallback and which step failed"]
  SPBA1 --> SPK{"at = workspace AND the backend offers worktree creation?"}
  SPBB1 --> SPK
  SPBB2 --> SPK
  SPK -- yes --> SPK1["creator := atomic: write the shim (SPS), then ONE backend call creates the worktree and opens its workspace"]
  SPK -- no --> SPK2["creator := plain: git worktree add"]
  SPK1 --> SPWP{"--worktree-path given?"}
  SPK2 --> SPWP
  SPWP -- yes --> SPWP1["the creator makes the worktree at that path; no lease"]
  SPWP -- no --> SPAQ["acquire from the worktree library, holder cyberlegion:id: recycle an idle released worktree, else the creator makes the next slot parent/repo.worktrees/repo-n; record the lease"]
  SPWP1 --> SPOP
  SPAQ --> SPOP{"a session already opened by the atomic creator?"}
  SPOP -- yes --> SPBK
  SPOP -- no --> SPOP1["write the shim (SPS); atomic backend: open the existing worktree in a bound workspace; else a separate open"]
  SPOP1 --> SPBK{"backstop: the worktree root is the primary checkout?"}
  SPBK -- yes --> SPBK1["throw — fires AFTER creation; nothing rolls it back"]
  SPBK -- no --> SPL["stamp the worktree's own .agents/cyberlegion marker (a recycle's clean took it)"]
  SPO --> SPN
  SPL --> SPN["register: status active, handle, harness, cwd, worktree and its repository's primary checkout, pane locator (a herdr one with its terminal id), brief path, launch command, spawnedBy when the caller has an id"]
  SPN --> SPIB{"the realized launch hands the def's instructions to the brief? — cursor only when grok does not resolve"}
  SPIB -- yes --> SPIB1["write the brief FILE: '## Agent instructions' + the instructions, then '## Brief' + the task (the label already read the task alone)"]
  SPIB -- no --> SPIB2["write the brief FILE: the task as given"]
  SPIB1 --> SPR["ring the first turn — the ring graph below"]
  SPIB2 --> SPR
```

`SPS` — the self shim, written only past every refusal and before any session opens: the caller's
CLI records its own invocation (node, loader flags, the entry file with symlinks resolved), spawn
writes `<hub>/data/<id>/bin/cyberlegion` to exec it with the given arguments, and the typed launch
prefixes `PATH='<that dir>':"$PATH" CYBERLEGION_CLI='<that dir>/cyberlegion'`. A caller that records
no invocation writes no shim and sets neither. A shim on PATH, not only an env var: a brief's
`cyberlegion mail send` then works as written, whoever authored the brief, and nothing is resolved from
the registry at report time. The env var is for what runs outside that PATH lookup: the plugin's
SessionStart hook (`cyberlegion-plugin/mail-hook`) cannot tell a PATH `cyberlegion` that is this shim
from a stale global install, so it runs `$CYBERLEGION_CLI` when that names an executable — set only
here, it both marks a spawned session and names the CLI that spawned it (#108).

### spawn — the workspace label (only on a `workspace` placement)

```mermaid
graph TD
  LB0{"at = workspace?"} -- no --> LB0N["pass NO label key at all — the caller's own tab is never renamed"]
  LB0 -- yes --> LB1["take the brief's first line WITH CONTENT, lowercase it, split on non-alphanumerics"]
  LB1 --> LBC{"which class does the leading word fall in? (three pairwise disjoint sets)"}
  LBC -- teardown --> LBA2["code := A2-, the action is dropped from the subject"]
  LBC -- recon --> LB9S["code := 9S-, the action is dropped from the subject"]
  LBC -- build --> LB2B["code := 2B-, the action is dropped from the subject"]
  LBC -- none --> LB2BK["code := 2B-, the leading word is KEPT as the subject's first noun"]
  LBA2 --> LBH
  LB9S --> LBH
  LB2B --> LBH
  LB2BK --> LBH{"--handle given?"}
  LBH -- yes --> LBHY["subject := the handle — the code still comes from the BRIEF"]
  LBH -- no --> LBART{"does the subject now lead with a/an/the?"}
  LBART -- yes --> LBART1["drop the article"]
  LBART -- no --> LBART2["keep it"]
  LBHY --> LBW
  LBART1 --> LBW
  LBART2 --> LBW{"is the first word wider than the 27-character subject budget?"}
  LBW -- yes --> LBT["hard-truncate that one word — the only label that ends mid-word"]
  LBW -- no --> LBF["take whole - separated words greedily while they fit"]
  LBT --> LBE
  LBF --> LBE{"did any subject survive?"}
  LBE -- no --> LBID["subject := the unit's 6-character short id"]
  LBE -- yes --> LBK["keep it"]
  LBID --> LBOUT["label := code + subject, never wider than 30 characters"]
  LBK --> LBOUT
```

### spawn — the first-turn ring (best-effort; it can never fail a landed spawn)

```mermaid
graph TD
  WK0{"--no-wake?"} -- yes --> WK0Y["return: not rung; no adapter is touched"]
  WK0 -- no --> WK1["resolve the session adapter LAZILY, inside the containment"]
  WK1 --> WK2["message := read your brief at PATH — the path the record carries, never the body"]
  WK2 --> WK3{"does the pane still exist?"}
  WK3 -- no --> WK3X["throws"]
  WK3 -- yes --> WK4["submit the doorbell, then settle and read the pane back"]
  WK4 --> WK5{"still staged unsent?"}
  WK5 -- no --> WK5P{"posted — a new copy on screen?"}
  WK5P -- yes --> WKOK["taken — rung"]
  WK5P -- "no, lost" --> WK7["one more settle, then type the doorbell again — up to the cap"]
  WK7 --> WK6Q
  WK5 -- yes --> WK6["flush the staged buffer, bare submit, never re-typing — up to the cap"]
  WK6 --> WK6Q{"taken within the cap?"}
  WK6Q -- yes --> WKOK
  WK6Q -- no --> WK6X["throws"]
  WK1 -.->|no backend resolvable| WKC
  WK3X --> WKC
  WK6X --> WKC
  WKC["CONTAINED: reported as a warning on the result — the spawn still succeeds"]
```

### spawn — the folder-trust step (before the first-turn ring)

```mermaid
graph TD
  TR0["read the new pane until it shows a trust prompt or settles without one"] --> TR5{"harness exited, or a dialog spawn does not recognize?"}
  TR5 -- yes --> TRB["type nothing; report what a person must do"]
  TR5 -- no --> TR1{"trust prompt on screen?"}
  TR1 -- no --> TRN["send no trust keys; go on to the first-turn ring, which checks the screen again"]
  TR1 -- yes --> TR2{"did spawn create the folder as a worktree?"}
  TR2 -- "no (--cwd)" --> TRH["send no trust keys; ring nothing; report: a person must answer it"]
  TR2 -- yes --> TR3["send the harness's own accept keys; confirm the trust option is selected before Enter"]
  TR3 --> TR4{"prompt cleared?"}
  TR4 -- yes --> TRN
  TR4 -- no --> TRX["ring nothing; report: the trust prompt is still showing"]
```

### close — the inverse: tear down and reap

```mermaid
graph TD
  CL0["unit close ref"] --> CL1{"ref resolves to a unit?"}
  CL1 -- no --> CL1X["throw; nothing is reaped"]
  CL1 -- yes --> CLR["resolve the unit's repository: from the worktree itself when on disk, else the primary checkout spawn recorded — never from the caller's directory"]
  CLR --> CL2{"its worktree root is its repository's primary checkout?"}
  CL2 -- yes --> CL2F{"--force?"}
  CL2F -- yes --> CL2X["throw — close never alters the primary checkout; nothing reaped, nothing torn down"]
  CL2F -- no --> CL2K["skip removal AND the dirty check — the checkout is untouched; report no retained path"]
  CL2K --> CL6
  CL2 -- no --> CLL{"the record carries a lease?"}
  CLL -- yes --> CLL1["release the lease — nothing removed, no dirty check; a lease someone took away is reported lost, not thrown; report the worktree retained"]
  CLL1 --> CL6
  CLL -- no --> CL3{"a worktree still on disk?"}
  CL3 -- no --> CLP["skip removal — an already-gone worktree is tolerated; git worktree prune in the recorded repository, if any"]
  CLP --> CL6
  CL3 -- yes --> CLK{"--keep-worktree?"}
  CLK -- yes --> CLK1["skip removal AND the dirty check — nothing is discarded; report the retained path"]
  CLK1 --> CL6
  CLK -- no --> CL4{"dirty, and no --force?"}
  CL4 -- yes --> CL4X["throw about uncommitted changes — record, pane pointer and brief all left intact"]
  CL4 -- no --> CL5{"removal succeeds?"}
  CL5 -- no --> CL5X["abort BEFORE the pane teardown — record left intact for retry"]
  CL5 -- yes --> CL6
  CL6 --> CL7{"a pane resolved, from the record else the pane index?"}
  CL7 -- no --> CL8["no teardown attempted, no pane-index entry removed, the result names no pane"]
  CL7 -- yes --> CL9["tear the pane down — a backend failure here is SWALLOWED; the reap proceeds"]
  CL8 --> CL10
  CL9 --> CL10["reap THIS unit only: its record, its pane index entry, its stored brief, its mailbox (via the mail store)"]
```

### focus / nudge / read / clear — the shared live-target prelude, then the verb

```mermaid
graph TD
  FS0["unit focus [ref] [--repo r] [--branch b]"] --> FS1{"exactly one of: a ref, or a selector?"}
  FS1 -- no --> FS1X["throw: a ref and a selector cannot combine / one is required; nothing resolved"]
  FS1 -- "a ref" --> PT1
  FS1 -- "a selector" --> FS2{"how many live units match every given selector?"}
  FS2 -- none --> FS2X["throw naming the selector; the adapter is never touched"]
  FS2 -- "more than one" --> FS2M["throw listing each candidate's id; never pick one"]
  FS2 -- one --> PT2
  PT0["unit focus|nudge|read|clear ref"] --> PT1{"ref resolves to a unit? (id, handle, worktree branch/CR ref)"}
  PT1 -- no --> PT1X["throw naming the ref; the adapter is never touched"]
  PT1 -- yes --> PT2{"a pane resolved — the record's own locator, else the pane index?"}
  PT2 -- no --> PT2X["throw: no known session pane; the adapter is never touched"]
  PT2 -- yes --> PT3{"which verb?"}
  PT3 -- focus --> FC1{"does the backend still know the pane?"}
  FC1 -- no --> FC1X["throw: could not resolve to beam to; switch nothing"]
  FC1 -- yes --> FC2["switch workspace, then tab, then land focus"]
  PT3 -- nudge --> ND1{"--message non-empty?"}
  ND1 -- yes --> ND1Y["deliver that text"]
  ND1 -- no --> ND1N["deliver the default check-mail doorbell"]
  ND1Y --> ND2
  ND1N --> ND2{"does the pane still exist?"}
  ND2 -- no --> ND2X["throw naming the gone pane"]
  ND2 -- yes --> ND3["submit, verify, flush the staged buffer up to the cap — never once the text shows up above the input box too"]
  ND3 --> ND4{"taken within the cap?"}
  ND4 -- yes --> ND4Y["report success and the re-submit count"]
  ND4 -- no --> ND4X["throw: the peer never took the turn — FAILS LOUD, unlike the spawn ring"]
  PT3 -- read --> RD1{"--lines given?"}
  RD1 -- yes --> RD1Y["capture bounded to n trailing lines"]
  RD1 -- no --> RD1N["the backend's own default capture"]
  RD1Y --> RD2
  RD1N --> RD2{"--format json?"}
  RD2 -- yes --> RD2Y["print the envelope: ref, pane, output"]
  RD2 -- no --> RD2N["print the raw scrape alone"]
  PT3 -- clear --> CR1{"a harness on the record?"}
  CR1 -- no --> CR1X["throw; nothing is sent"]
  CR1 -- yes --> CR2{"the harness is in the reset map?"}
  CR2 -- yes --> CR2Y["command := /clear, /new-chat for cursor, or /new for grok"]
  CR2 -- no --> CR3{"a known false friend?"}
  CR3 -- yes --> CR3X["throw naming the harness and its screen-only clear; nothing is sent"]
  CR3 -- no --> CR3N["throw naming the reset map; nothing is sent"]
  CR2Y --> CR4["submit: type the command, then press Enter — never sendText, which would leave it staged"]
```

## Scenario map

Grouped by use case, 1:1 with [`lifecycle.feature`](./lifecycle.feature). `any` in **Path** is a
convergence claim — the outcome does not vary with the upstream branch.

**This table is a coverage instrument, not a completeness certificate.** It was rebuilt from the
control-flow graphs above — derived from the implementation with the suite unseen — and then
diffed against the frozen suite, so a row exists because an edge needs one, not because a scenario
existed. That direction is the whole point: a map built the other way round is 1:1 by construction
and can never report a hole. The edges below that carry **no** row are the ones that survived that
diff, and the list is open — read it as "at least these".

**Every absence a `Then` asserts must be loseable on its own scenario's `Given`** — the `Given` has to
construct a state in which some wrong implementation would actually produce the thing the `Then`
denies, and every noun the absence names has to be bound by that `Given` (an absence about a pane the
fixture never opens is inert by construction; where nothing binds it, the suite uses the unbound form
— *"nothing is sent to any pane"*, not *"to that peer's pane"*). Several `Given`s in the `close` and
`clear` families exist only to bind such a noun — a live session pane on the two primary-checkout
refusals and on the genuine-removal-failure abort (each asserts the pane was **not** torn down), a
pane pointer and stored brief on the dirty refusal, a worktree on the `clear` scenario that asserts
none is removed, and a second registered unit on the unresolvable-id refusal (nothing else could be
wrongly reaped). Do not widen them back. The one deliberate exception is recorded in `## Use Cases`
above, under family uniformity.

### Edges that carry no scenario

- **`SPX -- no`, `SPX -- yes`** — backend selection is `mux/`'s (see Non-goals). All four of its
  outcomes — tmux admit, herdr admit, the wezterm/zellij refusal, the no-backend refusal — are frozen
  in `mux/mux.feature`. Referenced, deliberately not duplicated here.
- **`SPM`** — the hub marker is created ahead of every guard. Disclosed in `## Use Cases` and
  asserted by nothing: it is a straight-line effect, not a decision, and `unit/registry` owns hub
  state. Recorded so the refusals' "nothing is created" is read with its real scope.
- **`SPBK -- yes`** — the post-creation backstop. A **genuine gap**: it can only fire when a creation
  route returns a root other than the one asked for, and nothing rolls back the worktree (or, on the
  atomic route, the pane) it then strands. Closing it needs a backend fixture that lies about the
  root it created.
- **`PT1` by handle / by worktree branch ref** — `resolveAgent`'s alternate matching is
  `unit/registry`'s subject (`identity.ts`); this node freezes only the resolve/no-resolve outcomes.
  Co-owned, not a hole here.
- **`CR2Y` for `copilot`** — in the reset map but unreachable through spawn: `Harness` and the launch
  map span `claude`/`cursor`/`codex`, so only a hand-written or migrated record can carry it. A row
  would specify a state nothing can construct.
- **the pane-index route on tmux** — the index returns a sanitized filename stem, so a tmux pane
  `%3` comes back as `_3`. Filed as an implementation follow-up; the frozen row covers the herdr
  route the code intends and deliberately does not bless the tmux behavior.

Happy-path pass-throughs (`SPB -- yes`, `SPC -- yes`, `SPD -- no`, `SPF -- yes`) carry no row of
their own by design: each is a path prefix subsumed by a downstream row, which is what the `Path`
column records. They are not gaps.

### spawn resolves its launch before its own guards run

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPH -- no` | neither --harness nor a def-resolving --agent | `spawn with neither --harness nor a def-resolving --agent errors naming both routes` |
| `SPA -- no` → `SPMF -- no` → `SPA2` | a plain --harness spawn, no def | `a spawn with no --agent launches the harness's own default command, unadorned` |
| `SPA -- yes` → `SPA1` | an agent def carrying a harness, model and instructions | `--agent resolves a def whose harness/model/instructions compose the launch` |
| `SPA1` override wins | the same def, plus an explicit --harness | `an explicit --harness overrides the resolved def's own harness` |
| `SPMF -- yes` → `SPA3` | a bare --harness spawn with --model and --effort | `--model and --effort on a bare --harness spawn launch with those settings` |
| `SPA1` model override wins | a def with its own model and instructions, plus --model | `--model overrides the resolved def's own model and keeps its instructions` |
| `SPA1` effort override wins | a def with its own effort, plus --effort | `--effort overrides the resolved def's own effort` |
| `SPA1` → reported launch | a def with its own model and effort, no flag | `a def's own model and effort are reported when no flag overrides them` |
| `SPA2` → reported launch | a plain --harness spawn, no def, no flag | `a spawn with no model or effort from any source reports the harness default for both` |
| `SPA3 → SPEF -- no` | a cursor spawn with --effort and no model, grok executable does not resolve | `--effort on a cursor spawn with no model launches at the harness default and says the effort was not applied` |
| `SPA1 → SPEF -- no` | a cursor def with effort and no model, grok executable does not resolve | `a cursor def's effort with no model from any source launches at the harness default and says the effort was not applied` |
| `SPEF -- yes` | a cursor spawn with --effort and --model, the flat id listed, grok executable does not resolve | `--effort on a cursor spawn with a model launches the flat model id cursor lists for that level` |
| `SPA3 → SPEF -- no` | a cursor spawn with --effort and --model, no flat id listed, grok executable does not resolve | `--effort on a cursor spawn with a model cursor lists no flat id for launches the model without the effort and warns` |
| `SPEFG -- yes` | a grok spawn with --effort and no model, resolver returned grok | `--effort on a grok spawn with no model is a flag on the grok command` |
| `SPEFG -- yes` | a cursor input with --effort and no model, resolver returned grok and the alias | `--effort on a cursor spawn with no model launches grok with that effort when the grok executable resolves` |
| `SPEFG -- yes` | a grok spawn with --model and --effort, resolver returned grok | `--model and --effort on a grok spawn are flags on the grok command` |
| `SPEFG -- yes` | a cursor input with --model and --effort, resolver returned grok and the alias | `--model and --effort on a cursor spawn launch grok with those flags when the grok executable resolves` |

### spawn registers the peer it opened

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPN` the record and pane pointer | a spawn by a caller that has its own unit id | `spawn registers the peer it opened, active and attributed to its caller` |
| `SPN` spawnedBy omitted | a spawn by a caller that is no registered unit | `a spawn by a caller with no unit id of its own records no spawnedBy at all` |
| `SPN` handle from --handle | a spawn given --handle | `--handle names the unit on its own record` |
| `SPN` handle defaulted | a spawn with no --handle | `a spawn with no --handle defaults the handle to the unit's 6-character short id` |
| `SPN` launch recorded | any spawn | `spawn records the launch command on the peer's record` |
| `SPN` repository recorded | a spawn creating a new worktree | `spawn records the primary checkout of the repository its worktree belongs to` |

### The brief is delivered by file, never typed

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPN` brief by file, not by command | any spawn carrying a brief | `the resolved brief is written to the peer's brief file, not into the launch command` |
| `SPC` the stdin branch | --task - with text piped in | `--task - reads the brief from stdin` |
| `SPC` the file branch | --brief-file naming a file with content | `--brief-file reads the brief from the file it names` |
| `SPIB -- yes` | a cursor agent def carrying instructions, grok executable does not resolve | `a cursor --agent spawn writes the def's instructions in front of the brief under their own heading` |
| `SPIB -- no` | a grok agent def carrying instructions, grok executable resolves | `a grok --agent spawn passes the def's instructions as rules and leaves the brief as the task` |
| `SPIB -- no` | a cursor agent def carrying instructions, grok executable resolves | `a cursor --agent spawn passes instructions as rules on grok when the grok executable resolves` |
| `SPIB -- no` | a claude agent def carrying instructions | `a claude --agent spawn's brief file holds the task alone` |

### The spawned session can invoke the CLI that spawned it

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPS` shim written, PATH prefixed, CYBERLEGION_CLI set | a spawn from an installed cyberlegion | `spawn puts a cyberlegion command on the new session's PATH that re-invokes the caller's own CLI` |
| `SPS` before the open | any spawn that opens a session | `the shim is on disk before the session opens` |
| `SPF -- no` writes no shim | a --cwd naming a missing directory | `a spawn refused at a guard writes no shim` |

### The refusals, and the ordering they promise

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPB -- no` | `--harness grok`, grok executable does not resolve | `an unmapped --harness errors without opening a worktree or session` |
| `SPAL` | resolver returned cursor, no effort | `unit spawn --harness cursor launches cursor-agent and does not say cursor is deprecated when the grok executable does not resolve` |
| `SPALG` | resolver returned grok, not the alias | `unit spawn --harness grok launches grok when the grok executable resolves` |
| `SPALC` | resolver returned grok and the cursor alias | `unit spawn --harness cursor launches grok and says cursor is deprecated when the grok executable resolves` |
| `SPC -- no` | no --task, --task -, or --brief-file | `spawn with no --task, --task -, or --brief-file errors` |

### Spawn resolves the default placement by mode

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPI` new-worktree default | a new-worktree spawn with no --at | `a new-worktree spawn with no --at defaults to its own visible space (workspace)` |
| `SPO` --cwd default | a --cwd spawn with no --at | `a --cwd spawn with no --at defaults to a tab in the caller's current space, not its own workspace` |
| `SPI` explicit --at overrides | a new-worktree spawn with an explicit --at | `an explicit --at overrides the new-worktree default of workspace` |
| `SPO` explicit --at overrides | a --cwd spawn with an explicit --at | `an explicit --at overrides the --cwd default of tab` |

### The new worktree is always distinct from the primary checkout

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPJ -- yes` refuse before creating | a --worktree-path resolving onto the primary checkout | `spawn refuses a --worktree-path that resolves onto the primary checkout` |
| `SPJ -- no` admit | a --worktree-path outside the primary checkout | `a --worktree-path outside the primary checkout is accepted and the worktree created there` |
| `SPAQ` default path | a new-worktree spawn with no --worktree-path | `a spawn with no --worktree-path checks out beside the primary checkout, never inside it` |
| `SPAQ` lease | a new-worktree spawn with no --worktree-path, real git | `a worktree spawn leases its worktree under a holder naming the unit` |
| `SPAQ` recycle | a closed unit's released, clean, landed worktree | `a spawn recycles a worktree a closed unit released` |
| `SPAQ` held | a live unit holding its lease | `a worktree a live unit still holds is never handed to another spawn` |
| `SPWP -- yes` → `SPWP1` | a --worktree-path outside the primary checkout, real git | `a --worktree-path spawn bypasses the worktree library and holds no lease` |
| `SPI` default branch | a new-worktree spawn with no --branch | `a spawn with no --branch creates the worktree on a branch named for the unit` |
| `SPI` explicit branch | a new-worktree spawn given --branch | `--branch names the branch the worktree is created on` |
| `SPI` --repo names the repository | a new-worktree spawn given --repo inside another repository | `--repo creates the worktree from the repository containing the path it names, not the caller's` |
| `SPR -- yes` | --repo naming a path in no git repository | `--repo naming a path outside any git repository errors before anything is created` |

### Which commit the worktree's branch starts from

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPBB -- yes` | no --base, origin fetches and records its default branch | `a spawn with no --base fetches origin and cuts the worktree from origin's default branch` |
| `SPBA -- yes` | --base naming a ref | `--base cuts the worktree from the ref it names, without fetching` |
| `SPBB -- no` fetch fails | no --base, origin cannot be fetched | `a spawn whose fetch of origin fails falls back to local HEAD and says so` |
| `SPBB -- no` no remote | no --base, no origin remote | `a spawn in a repository with no origin remote falls back to local HEAD and says so` |
| `SPBB -- no` no origin/HEAD | no --base, origin fetches but records no default branch | `a spawn whose origin has no default branch recorded falls back to local HEAD and says so` |
| `SPK -- yes` carries the base | a workspace spawn on a backend that creates worktrees | `the atomic route cuts the worktree from the same base as the plain route` |

### Which route creates the worktree

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPK -- yes` → `SPK1` | at = workspace on a backend that creates worktrees | `a workspace spawn on a backend that can create worktrees takes the atomic route` |
| `SPK -- no` → `SPK2` | at = workspace on a backend that does not | `a workspace spawn on a backend that cannot create worktrees takes the plain route` |
| `SPK -- no` → `SPK2` | at = tab on a backend that does create worktrees | `a tab placement takes the plain route even on a backend that can create worktrees` |
| `SPL` marker stamped | any (either creation route) | `the created worktree carries its own tracked cyberlegion marker, whichever route created it` |
| `SPOP1` atomic reopen | a workspace spawn on a worktree-creating backend, the library recycling an idle worktree | `a recycled worktree on the atomic route opens in a workspace bound to it, creating no worktree` |

### A workspace placement is labeled so a human can find it by eye

| Edge | Path (Given) | Scenario |
|---|---|---|
| `LBOUT` code + subject | a workspace spawn whose brief leads with a build action | `a workspace spawn labels the space with a code and a subject drawn from the brief` |
| `LBC` three disjoint classes | briefs whose leading actions fall in each class | `the brief's leading action selects the code from three disjoint action classes` |
| `LBART -- yes` | a brief opening with a recognized action and an article | `a matched leading action and article are dropped from the subject, never repeated in it` |
| `LBC -- none` → `LB2BK` | a brief whose leading word matches no action | `a leading word that matches no action is kept — only a recognized action is dropped` |
| `LB1` first line with content | a brief opening with blank lines | `the subject is drawn from the brief's first line that has content` |
| `LBW -- no` → `LBF` | a multi-word brief longer than the subject cap | `a brief too long for the cap is cut at a word boundary, not mid-word` |
| `LBW -- yes` → `LBT` | a brief whose FIRST word alone exceeds the budget | `a single first word wider than the whole budget is truncated rather than dropped` |
| `LBH -- yes` | a workspace spawn with --handle | `--handle supplies the subject in place of the brief-derived one, and the code still comes from the brief` |
| `LBE -- no` → `LBID` | a brief with no usable subject | `a brief with no usable subject falls back to the unit's own short id` |
| `LB0 -- no` → `LB0N` | a pane or tab placement | `no label is derived at all for a pane or tab placement` |

### Spawn into an existing dir without a worktree (--cwd)

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SPE -- yes` → `SPO` | --cwd naming an existing directory | `--cwd spawns a session into an existing directory and creates no worktree` |
| `SPF -- no` | --cwd naming a directory that does not exist | `--cwd requires the directory to already exist` |
| `SPG -- yes` | --cwd naming the primary checkout | `--cwd refuses the primary checkout, the same as a created worktree` |
| `SPD -- yes` | --cwd combined with --branch/--worktree-path/--repo/--base | `--cwd is mutually exclusive with the worktree-creating flags` |
| `SPO` shared checkout | --cwd naming a directory inside a worktree another unit owns | `--cwd into a worktree another unit owns records it as a shared worktree naming its owner` |
| `SPO` no checkout | --cwd naming a directory in no git repository | `--cwd into a directory in no repository records no shared worktree` |

### spawn delivers the peer's first turn

| Edge | Path (Given) | Scenario |
|---|---|---|
| `WK2` ring the instruction | a paned spawn that opened cleanly | `spawn delivers a first turn to the freshly-opened pane so the peer acts on its brief` |
| `WK5 -- yes` → `WK6` | a freshly-launched harness still booting | `the first turn is delivered as a taken turn, robust to the harness boot race` |
| `WK6X` → `WKC` | a pane that never takes the turn within the cap | `a first-turn ring that never completes never fails the spawn` |
| `WK5P -- no, lost` → `WK6X` → `WKC` | a harness that drops every typed doorbell unposted | `a first-turn doorbell that vanishes without the harness posting it is not reported rung` |
| `WK5P -- no, lost` → `WK7` | a harness that drops the first doorbell, then posts a re-typed one | `a first-turn doorbell lost to a booting harness is typed again and rung once posted` |
| `WK3 -- no` → `WKC` | a pane the backend reports as already gone | `a first-turn ring against a pane the backend reports as gone never fails the spawn` |
| `WK1` no backend → `WKC` | an environment naming no session backend at ring time | `a first-turn ring with no session backend left to resolve never fails the spawn` |
| `WK0 -- yes` | a spawn passing --no-wake | `--no-wake spawns without delivering the first turn` |

### spawn answers the folder-trust prompt

| Edge | Path (Given) | Scenario |
|---|---|---|
| `TR2 -- yes` → `TR3` → `TRN` | a worktree spawn whose pane shows Claude Code's trust prompt | `a worktree spawn accepts the harness's folder-trust prompt, then rings the first turn` |
| `TR3` per harness | a worktree spawn whose pane shows each harness's trust prompt | `a worktree spawn accepts each harness's own trust prompt with that harness's own keys` |
| `TR1 -- no` | a pane that boots straight to its input prompt | `a spawn whose pane settles without a trust prompt sends no trust keys` |
| `TR4 -- no` → `TRX` | a pane whose trust prompt survives the accept keys | `a trust prompt that does not clear after the accept keys is reported and rings nothing` |
| `TR2 -- no` → `TRH` | a --cwd spawn whose pane shows a trust prompt | `a --cwd spawn leaves the trust prompt for a person and rings nothing` |
| `TR3` under `--no-wake` | a --no-wake worktree spawn whose pane shows a trust prompt | `--no-wake still accepts a worktree spawn's trust prompt` |
| `TR5 -- yes` → `TRB` | a spawn whose pane shows an unknown trust question, or has exited to the shell | `a spawn whose pane is not an agent sends no first message` |
| `TRN` → `TRB` | a pane that shows one only after the screen settled | `nothing is typed into a pane that stops being an agent after it settled` |

### close tears down and reaps (spawn's inverse)

| Edge | Path (Given) | Scenario |
|---|---|---|
| `CLL -- yes` → `CLL1` | a leased unit with a live pane, real git | `close of a leased unit releases the lease and leaves the worktree on disk` |
| `CLL1` no dirty check | a leased unit with uncommitted changes, real git | `close of a leased unit with uncommitted changes releases it without refusing` |
| `CLL1` lost | a leased unit whose worktree was unlocked, real git | `close of a unit whose lease was taken away reports it lost and still reaps` |
| `CL10` full teardown + reap | a unit with a clean worktree it holds no lease on and a live pane, no --force | `close removes the worktree, tears down the session, and reaps the registry record` |
| `CL3 -- no` nothing to remove | a unit spawned with --cwd (owns no worktree) | `close on a unit spawned with --cwd removes no worktree` |
| `CL3 -- no` shared checkout untouched | a unit owning no worktree whose record shares a dirty worktree another unit holds a lease on, with --force | `close never touches a shared worktree or its owner's lease` |
| `CL2 -- yes` → `CL2K` live seat | a unit with a live pane, a pane pointer, a brief and uncommitted changes, whose worktree is the primary checkout | `close ends a live seat on the primary checkout and reaps it, leaving the checkout untouched` |
| `CL2 -- yes` → `CL2K` exited record | an exited unit with no pane whose worktree is the primary checkout | `close reaps an exited record pointing at the primary checkout` |
| `CL2F -- yes` | a unit with a live pane whose worktree is the primary checkout, with --force | `--force is refused for a unit on the primary checkout` |
| `CLR` → `CL10`, any caller directory | a real git worktree, close run from another repository, from outside any repository, and from the unit's own worktree | `close removes the unit's worktree whatever directory the caller runs it from` |
| `CLR` → `CL2K` | a unit whose worktree is its own repository's primary checkout holding uncommitted work, close run from another repository | `close reaps a unit on its own repository's primary checkout from another repository, leaving the checkout as it was` |
| `CL4 -- yes` | a unit with a live pane, a pane pointer and a stored brief, uncommitted changes, no --force | `close refuses a unit with uncommitted changes in its worktree` |
| `CL4 -- no` under --force | the same, with --force | `--force discards uncommitted changes and completes the close` |
| `CL4 -- no` under --force, real git | untracked and modified files in a real git worktree, with --force | `--force removes a worktree holding untracked and modified files` |
| `CL4 -- no` marker only | a real git worktree whose only change is the untracked stamped marker, no --force | `close does not count the stamped marker as uncommitted work` |
| `CL4 -- yes` beside the marker | the same, plus another untracked file beside the marker, no --force | `close still refuses when the unit left work beside the marker` |
| `CL3 -- no` worktree already gone | a unit whose worktree is no longer on disk | `close completes the reap when the worktree no longer exists on disk` |
| `CL3 -- no` → `CLP` prune | a real git worktree gone from disk but still listed by its repository, the record naming that repository, close run from another repository | `close of a worktree already gone from disk prunes its stale registration in the unit's repository` |
| `CLK -- yes` → `CLK1` | a unit with a clean worktree and a live pane, with --keep-worktree | `--keep-worktree leaves the worktree on disk and reaps everything else` |
| `CLK -- no` (no retained path) | the same, without the flag | `an ordinary close names no retained worktree` |
| `CLK -- yes` skips the dirty check | a unit with uncommitted changes, with --keep-worktree and no --force | `--keep-worktree keeps a dirty worktree without --force` |
| `CL3 -- no` under the flag | a unit whose worktree is no longer on disk, with --keep-worktree | `--keep-worktree names no retained worktree when the worktree was already gone` |
| `CL2K` under the flag | a unit whose worktree is the primary checkout, with --keep-worktree | `--keep-worktree closes a unit on the primary checkout the same way` |
| `CL2F -- yes` under both flags | the same, with --keep-worktree --force | `--keep-worktree with --force is still refused for a unit on the primary checkout` |
| `CL9` swallowed teardown failure | a unit whose pane the backend can no longer find | `close completes the reap when the session pane no longer exists` |
| `CL7 -- no` → `CL8` | a unit with no pane locator and a pane index holding another unit’s entry | `close reaps a unit no pane can be resolved for, tearing nothing down` |
| `CL5 -- no` → `CL5X` | a unit with a live pane whose worktree removal genuinely fails | `a genuine worktree-removal failure aborts the close and leaves the record intact` |
| `CL1 -- no` | an id that resolves to no unit, with one other unit registered | `closing an unresolvable id errors` |
| `CL10` mailbox | a unit with read and unread mail, and a second unit with mail | `close deletes the unit's mailbox, read and unread` |
| `CL10` reaps only the target | two registered units, one closed | `close leaves another unit's state untouched` |

### focus, nudge and read drive a live pane

| Edge | Path (Given) | Scenario |
|---|---|---|
| `FC2` land focus | a registered peer with a live pane | `focus moves input focus to a peer's session` |
| `PT2` via the pane index | a herdr peer whose record carries no pane locator | `a peer whose record carries no pane locator is reached through the pane index` |
| `FC2` ordered beam | a peer whose pane sits in another workspace and tab | `focus beams the attached client across workspace and tab to a peer's pane` |
| `ND1 -- no` → `ND1N` | a registered peer with a live pane, no --message | `nudge delivers a default check-mail doorbell message to a peer's session` |
| `ND1 -- yes` → `ND1Y` | the same, with a non-empty --message | `nudge carries a caller-supplied message with --message` |
| `ND1 -- no` → `ND1N` | the same, with --message given as an empty string | `an empty --message falls back to the default check-mail doorbell` |
| `ND4 -- yes` taken first time | a pane that takes the first submit | `nudge confirms the turn was taken and reports success without re-submitting` |
| `ND3` re-submit | a harness still booting, first submit staged | `nudge re-submits when the harness boot swallows the first submit` |
| `ND3` flush, never re-type | the same staged-first-submit path | `a boot-race re-submit does not duplicate the message` |
| `ND4 -- yes` taken, text put back | a harness that takes the turn and restores the text into its input box | `nudge does not re-ring a turn the harness took and put back in its input box` |
| `ND4 -- no` → `ND4X` | a pane that keeps it staged past the cap | `nudge fails loud when the turn is never taken within the bounded retry cap` |
| `ND2 -- no` → `ND2X` | a recorded pane the backend no longer knows | `nudge on a pane the backend no longer knows fails naming the gone pane` |
| `RD1 -- yes` → `RD1Y` | a peer whose pane holds some output, --lines given | `read scrapes a peer's session screen, bounded by --lines` |
| `RD1 -- no` → `RD1N` | the same, no --lines | `read with no --lines takes the backend's own default capture` |
| `RD2 -- yes` → `RD2Y` | a peer whose pane holds some output, --format json | `read --format json wraps the scrape in an envelope naming the ref and the pane` |
| `RD2 -- no` → `RD2N` | the same, no --format | `read in the default format prints the raw scrape alone` |

### focus picks a unit by its worktree

| Edge | Path (Given) | Scenario |
|---|---|---|
| `FS2 -- one` by branch | two live units on different branches | `focus --branch focuses the single live unit whose worktree is on that branch` |
| `FS2 -- one` by repo | two live units in different repositories | `focus --repo focuses the single live unit in that repository` |
| `FS2 -- one` by cwd | a live unit with no worktree | `focus --repo matches a unit with no worktree by the folder it runs in` |
| `FS2 -- one` both | two live units in one repository, different branches | `focus --repo and --branch together focus only the unit matching both` |
| `FS2 -- more than one` → `FS2M` | two live units on one branch | `focus by a selector that matches more than one live unit fails with the candidates` |
| `FS2 -- none` → `FS2X` | live units on other branches, an exited unit on the branch | `focus by a selector that matches no live unit fails naming the selector` |
| `FS1 -- no` both | a ref and a selector | `focus refuses a ref given together with a selector` |
| `FS1 -- no` neither | no ref and no selector | `focus with neither a ref nor a selector fails` |

### focus, nudge, read: error cases

| Edge | Path (Given) | Scenario |
|---|---|---|
| `PT1 -- no` (focus) | a ref resolving to no unit | `focus on an unresolvable ref errors and focuses nothing` |
| `PT2 -- no` (focus) | a unit with no recorded pane | `focus on a unit with no known session pane errors and focuses nothing` |
| `FC1 -- no` | a recorded pane the backend no longer knows | `focus surfaces an error instead of a false success when the recorded pane no longer resolves in the backend` |
| `PT1 -- no` (nudge) | a ref resolving to no unit | `nudge on an unresolvable ref errors and delivers nothing` |
| `PT2 -- no` (nudge) | a unit with no recorded pane | `nudge on a unit with no known session pane errors and delivers nothing` |
| `PT1 -- no` (read) | a ref resolving to no unit | `read on an unresolvable ref errors and scrapes nothing` |
| `PT2 -- no` (read) | a unit with no recorded pane | `read on a unit with no known session pane errors and scrapes nothing` |

### clear resets context while keeping the pane warm

| Edge | Path (Given) | Scenario |
|---|---|---|
| `CR4` submit, not sendText | a warm claude peer with a live pane and its own worktree | `clear injects the harness's own in-session reset into a warm peer and tears nothing down` |
| `CR2Y` per-harness command | peers on each spawnable mapped harness | `clear resolves each harness's own fresh-context command from a per-harness map` |
| `CR3 -- yes` false friend | a harness whose reset clears only the screen | `clear fails loud on a harness whose reset would not truly empty the context` |
| `CR3 -- no` unmapped | a harness absent from the reset map | `clear errors on an unmapped harness rather than guessing a command` |
| `CR1 -- no` | a record whose harness field is empty | `clear on a record with an empty harness field fails loud before any command is resolved` |
| `PT1 -- no` (clear) | a ref resolving to no unit | `clear on an unresolvable ref errors and sends nothing` |
| `PT2 -- no` (clear) | a unit with no recorded pane | `clear on a unit with no known session pane errors and sends nothing` |
