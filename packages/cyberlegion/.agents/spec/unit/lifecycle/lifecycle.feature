@frozen
Feature: unit lifecycle — warm peer session lifecycle over a multiplexer
  Spawn a new peer session — in a new git worktree it creates, or in an existing directory a caller
  supplies (--cwd) — and its session pane, then tear it back down cleanly — spawn and close are a
  deterministic inverse pair. Registry/discovery lives in unit/registry; backend selection and
  placement live in mux; sending/reading mail lives in mail; hook-based mail injection lives
  in mail/surface.

  # ── spawn resolves its launch before its own guards run ──
  # cli-input translates the CLI options into the spawn input — resolving an --agent/--agent-file
  # def into a harness and a composed launch command — BEFORE spawn's own guards, so a spawn that
  # can name no harness at all is refused ahead of a missing --task. Resolving the def itself is
  # agent/'s; this node owns only the seam where the realized command reaches unit spawn.

  Scenario: spawn with neither --harness nor a def-resolving --agent errors naming both routes
    Given a caller running unit spawn --task "seal the north greenhouse vents" with no --harness
    And no --agent or --agent-file on that command line
    When unit spawn runs
    Then it throws naming both --harness and --agent/--agent-file as the two ways to resolve one
    And no worktree is created
    And no session is opened
    And no unit is registered

  Scenario: a spawn with no --agent launches the harness's own default command, unadorned
    Given a caller running unit spawn --harness claude --task "seal the north greenhouse vents"
    And no --agent or --agent-file on that command line
    When unit spawn runs
    Then the launch command the spawn reports is the harness's own default binary
    And it carries no model flag and no appended-instructions flag

  Scenario: --agent resolves a def whose harness/model/instructions compose the launch
    Given an agent def named reviewer with harness claude and model sonnet
    When a caller runs unit spawn --agent reviewer --task t
    Then the spawned peer's harness is claude
    And the launch command carries that def's model and instructions

  Scenario: an explicit --harness overrides the resolved def's own harness
    Given an agent def with harness claude
    When a caller runs unit spawn --agent <name> --harness codex --task t
    Then the spawned peer's harness is codex

  Scenario: --model and --effort on a bare --harness spawn launch with those settings
    Given the command line is exactly unit spawn --harness claude --model sonnet --effort high --task "water the east beds"
    When unit spawn runs
    Then the launch command carries model sonnet and effort high
    And the spawn output reports model sonnet and effort high

  Scenario: --model overrides the resolved def's own model and keeps its instructions
    Given an agent def with harness claude, model sonnet, and instructions "check the soil pH first"
    When a caller runs unit spawn --agent <name> --model opus --task t
    Then the launch command carries model opus and does not carry model sonnet
    And the launch command carries the instructions "check the soil pH first"
    And the spawn output reports model opus

  Scenario: --effort overrides the resolved def's own effort
    Given an agent def with harness claude, model sonnet, and effort low
    When a caller runs unit spawn --agent <name> --effort max --task t
    Then the launch command carries effort max and does not carry effort low
    And the spawn output reports effort max

  Scenario: a def's own model and effort are reported when no flag overrides them
    Given an agent def with harness claude, model sonnet, and effort high
    When a caller runs unit spawn --agent <name> --task t
    Then the spawn output reports model sonnet and effort high

  Scenario: a spawn with no model or effort from any source reports the harness default for both
    Given the command line is exactly unit spawn --harness codex --task t
    When unit spawn runs
    Then the spawn output reports model "(harness default)" and effort "(harness default)"

  Scenario: --effort on a cursor spawn with no model launches at the harness default and says the effort was not applied
    Given the grok executable does not resolve on PATH
    And the command line is exactly unit spawn --harness cursor --effort high --task t
    When unit spawn runs
    Then the peer is spawned with a launch command that starts with cursor-agent and contains no "--model" and no "effort=" text
    And stderr carries a warning naming cursor, the effort "high", and the missing model
    And stderr does not say that cursor is deprecated
    And the spawn output reports effort "high (not applied)"

  Scenario: a cursor def's effort with no model from any source launches at the harness default and says the effort was not applied
    Given the grok executable does not resolve on PATH
    And an agent def with harness cursor and effort high and no model
    When a caller runs unit spawn --agent <name> --task t
    Then the peer is spawned with a launch command containing no "--model" and no "effort=" text
    And stderr carries a warning naming cursor, the effort "high", and the missing model
    And the spawn output reports effort "high (not applied)"

  Scenario: --effort on a cursor spawn with a model launches the flat model id cursor lists for that level
    Given the grok executable does not resolve on PATH
    And cursor-agent models lists the id "gpt-5-high"
    And the command line is exactly unit spawn --harness cursor --model gpt-5 --effort high --task t
    When unit spawn runs
    Then the launch command carries the model argument 'gpt-5-high'
    And the spawn output reports model gpt-5-high and effort high

  Scenario: --effort on a cursor spawn with a model cursor lists no flat id for launches the model without the effort and warns
    Given the grok executable does not resolve on PATH
    And cursor-agent models lists no id "gpt-5-high"
    And the command line is exactly unit spawn --harness cursor --model gpt-5 --effort high --task t
    When unit spawn runs
    Then the launch command carries the model argument 'gpt-5' and no "effort=" text
    And stderr carries a warning naming cursor, the effort "high", and the unlisted id "gpt-5-high"
    And the spawn output reports effort "high (not applied)"

  Scenario: --effort on a grok spawn with no model is a flag on the grok command
    Given the grok executable resolves on PATH
    And the command line is exactly unit spawn --harness grok --effort high --task t
    When unit spawn runs
    Then the launch command starts with grok and carries --effort high and no --model
    And the spawn output reports effort high
    And stderr does not warn that the effort was not applied

  Scenario: --effort on a cursor spawn with no model launches grok with that effort when the grok executable resolves
    Given the grok executable resolves on PATH
    And the command line is exactly unit spawn --harness cursor --effort high --task t
    When unit spawn runs
    Then the launch command starts with grok and carries --effort high
    And stderr says that cursor is deprecated
    And stderr does not warn that the effort was not applied
    And the spawn output reports effort high

  Scenario: --model and --effort on a grok spawn are flags on the grok command
    Given the grok executable resolves on PATH
    And the command line is exactly unit spawn --harness grok --model gpt-5 --effort high --task t
    When unit spawn runs
    Then the launch command starts with grok and carries --model gpt-5 and --effort high
    And the spawn output reports model gpt-5 and effort high

  Scenario: --model and --effort on a cursor spawn launch grok with those flags when the grok executable resolves
    Given the grok executable resolves on PATH
    And the command line is exactly unit spawn --harness cursor --model gpt-5 --effort high --task t
    When unit spawn runs
    Then the launch command starts with grok and carries --model gpt-5 and --effort high
    And stderr says that cursor is deprecated
    And the spawn output reports model gpt-5 and effort high

  # ── spawn registers the peer it opened ──
  # The title and section comment used to claim registration PRECEDED the launch. Nothing in the
  # child reads the record or the brief any more (the peer learns of its brief from the wake, rung
  # after spawn returns), so that ordering carries no contract and no Then ever asserted it. Retitled
  # under the Clearance this re-spec carries, rather than leaving a title the suite does not back.

  Scenario: spawn registers the peer it opened, active and attributed to its caller
    Given a caller spawning a new peer with --harness claude --task "reply to alice"
    When unit spawn runs
    Then the peer is registered with status active and spawnedBy the caller's id
    And its brief file and pane pointer are written

  Scenario: a spawn by a caller with no unit id of its own records no spawnedBy at all
    Given a caller that is itself no registered cyberlegion unit
    And that caller running unit spawn --harness claude --task "seal the north greenhouse vents"
    When unit spawn runs
    Then the peer is registered with status active
    And its record carries no spawnedBy field — neither an empty one nor a fabricated parent

  Scenario: --handle names the unit on its own record
    Given a caller running unit spawn --handle vinekeeper --harness claude --task t
    When unit spawn runs
    Then the peer's record carries the handle vinekeeper

  Scenario: a spawn with no --handle defaults the handle to the unit's 6-character short id
    Given a caller running unit spawn --harness claude --task t
    And no --handle on that command line
    When unit spawn runs
    Then the peer's record carries a handle equal to the first 6 characters of its id
    And the default worktree directory it created ends in that same 6-character slice

  Scenario: spawn records the launch command on the peer's record
    Given a caller running unit spawn --harness claude --model opus --task t
    When unit spawn runs
    Then the peer's record carries a launch field equal to the launch the spawn reports

  Scenario: spawn records the primary checkout of the repository its worktree belongs to
    Given a caller running unit spawn creating a new worktree
    When unit spawn runs
    Then the peer's record carries the primary checkout of the repository the worktree was added to

  # ── The brief is delivered by file, never typed ──

  Scenario: the resolved brief is written to the peer's brief file, not into the launch command
    Given a caller running unit spawn --task "do the thing"
    When unit spawn runs
    Then the peer's brief file contains "do the thing"
    And the typed launch command carries no brief text

  Scenario: --task - reads the brief from stdin
    Given a caller running unit spawn --harness claude --task -
    And the text "seal the north greenhouse vents" piped in on stdin
    When unit spawn runs
    Then the peer's brief file contains "seal the north greenhouse vents"

  Scenario: --brief-file reads the brief from the file it names
    Given a file holding the text "seal the north greenhouse vents"
    And a caller running unit spawn --harness claude --brief-file pointed at that file
    When unit spawn runs
    Then the peer's brief file contains "seal the north greenhouse vents"

  Scenario: a cursor --agent spawn writes the def's instructions in front of the brief under their own heading
    Given the grok executable does not resolve on PATH
    And an agent def with harness cursor and instructions "log every soil reading in metric"
    When a caller runs unit spawn --agent <name> --task "sample the west plots"
    Then the peer's brief file opens with an "## Agent instructions" heading followed by "log every soil reading in metric"
    And after that comes a "## Brief" heading followed by "sample the west plots"
    And the launch command carries no "log every soil reading in metric" text

  Scenario: a grok --agent spawn passes the def's instructions as rules and leaves the brief as the task
    Given the grok executable resolves on PATH
    And an agent def with harness grok and instructions "log every soil reading in metric"
    When a caller runs unit spawn --agent <name> --task "sample the west plots"
    Then the launch command starts with grok and carries --rules and the text "log every soil reading in metric"
    And the peer's brief file is exactly "sample the west plots"
    And stderr does not say that cursor is deprecated

  Scenario: a cursor --agent spawn passes instructions as rules on grok when the grok executable resolves
    Given the grok executable resolves on PATH
    And an agent def with harness cursor and instructions "log every soil reading in metric"
    When a caller runs unit spawn --agent <name> --task "sample the west plots"
    Then the launch command starts with grok and carries --rules and the text "log every soil reading in metric"
    And the peer's brief file is exactly "sample the west plots"
    And stderr says that cursor is deprecated

  Scenario: a claude --agent spawn's brief file holds the task alone
    Given an agent def with harness claude and instructions "log every soil reading in metric"
    When a caller runs unit spawn --agent <name> --task "sample the west plots"
    Then the peer's brief file is exactly "sample the west plots"

  # ── An unmapped harness errors before anything launches ──
  # "Before anything launches" is an ORDERING promise, so each refusal below names the artifacts that
  # must not exist afterwards, not merely the throw. One artifact is deliberately NOT claimed: the
  # hub's own marker directory is created ahead of every guard, so "nothing at all is created" would
  # be false. Worktree, session and record are the three the refusals do guarantee.

  Scenario: an unmapped --harness errors without opening a worktree or session
    Given the grok executable does not resolve on PATH
    And a caller running unit spawn --harness grok --task t
    When unit spawn runs
    Then it throws naming the launch map
    And no worktree is created
    And no session is opened
    And no unit is registered

  Scenario: unit spawn --harness cursor launches cursor-agent and does not say cursor is deprecated when the grok executable does not resolve
    Given the grok executable does not resolve on PATH
    And a caller running unit spawn --harness cursor --task t
    When unit spawn runs
    Then the peer is registered with harness cursor
    And the launch command starts with cursor-agent
    And stderr does not say that cursor is deprecated

  Scenario: unit spawn --harness grok launches grok when the grok executable resolves
    Given the grok executable resolves on PATH
    And a caller running unit spawn --harness grok --task t
    When unit spawn runs
    Then the peer is registered with harness grok
    And the launch command starts with grok
    And stderr does not say that cursor is deprecated

  Scenario: unit spawn --harness cursor launches grok and says cursor is deprecated when the grok executable resolves
    Given the grok executable resolves on PATH
    And a caller running unit spawn --harness cursor --task t
    When unit spawn runs
    Then the peer is registered with harness grok
    And the launch command starts with grok
    And stderr says that cursor is deprecated

  # ── No brief source errors ──

  Scenario: spawn with no --task, --task -, or --brief-file errors
    Given a caller running unit spawn --harness claude with no brief source at all
    When unit spawn runs
    Then it throws asking for a brief
    And no worktree is created
    And no session is opened
    And no unit is registered

  # ── Spawn resolves the default placement by mode: own visible space vs the caller's current space ──
  # The fleet-layer caller (Operator) is mux-agnostic — it expresses intent ("own isolated, visible
  # space"), never a mux placement. A new-worktree spawn is that intent, so it defaults to `workspace`
  # (mapped per-mux in mux/); a --cwd spawn opted into an existing space, so it defaults to a tab there.

  Scenario: a new-worktree spawn with no --at defaults to its own visible space (workspace)
    Given a caller running unit spawn with no --at (creating a new worktree)
    When unit spawn runs
    Then the session opens at workspace — its own isolated, visible space

  Scenario: a --cwd spawn with no --at defaults to a tab in the caller's current space, not its own workspace
    Given a caller running unit spawn --cwd <an existing directory outside the primary checkout> with no --at
    When unit spawn runs
    Then the session opens at tab in the caller's current space

  Scenario: an explicit --at overrides the new-worktree default of workspace
    Given a caller running unit spawn --at tab (creating a new worktree)
    When unit spawn runs
    Then the session opens at tab, not the new-worktree default of workspace

  Scenario: an explicit --at overrides the --cwd default of tab
    Given a caller running unit spawn --cwd <an existing directory outside the primary checkout> --at workspace
    When unit spawn runs
    Then the session opens at workspace, not the --cwd default of tab

  # ── The new worktree is always distinct from the primary checkout ──
  # The load-bearing half of this refusal is WHEN it runs, not that it throws: the backstop asserts
  # that fire after creation already strand a worktree (and, on the atomic route, a pane) that
  # nothing rolls back. So the refusal is observed as the ABSENCE of the created artifacts.

  Scenario: spawn refuses a --worktree-path that resolves onto the primary checkout
    Given a caller running unit spawn with --worktree-path set to the primary checkout's own root
    When unit spawn runs
    Then it throws refusing to run a unit in the primary checkout
    And no session is opened
    And no worktree was added at that path
    And no unit is registered

  Scenario: a --worktree-path outside the primary checkout is accepted and the worktree created there
    Given a caller running unit spawn with --worktree-path set to a path outside the primary checkout
    When unit spawn runs
    Then the worktree is created at that path
    And the session opens with its cwd set to that path
    And the peer's record carries that worktree root

  Scenario: a spawn with no --worktree-path checks out beside the primary checkout, never inside it
    Given a caller running unit spawn with no --worktree-path (creating a new worktree)
    When unit spawn runs
    Then the worktree is created under a sibling directory of the primary checkout named <the primary's own directory name>.worktrees
    And its directory name is <the primary's own directory name>- followed by a slot number
    And that path is not nested inside the primary checkout

  # ── A worktree spawn leases its worktree from the worktree library ──
  # The worktree comes from cyber-agentkit/worktrees' acquire, not a fresh checkout per unit:
  # an idle worktree a closed unit released is recycled onto the new unit's branch, and only when none
  # is idle is a new slot created. The lease is git's own lock on the worktree, so it is observed in
  # git, and the unit holds it until close releases it.

  Scenario: a worktree spawn leases its worktree under a holder naming the unit
    Given a caller running unit spawn with no --worktree-path (creating a new worktree)
    When unit spawn runs
    Then git lists the new worktree as locked with a reason naming cyberlegion and the unit's id
    And the peer's record carries the lease id that lock records

  Scenario: a spawn recycles a worktree a closed unit released
    Given a unit spawned with no --worktree-path and then closed, its branch landed and its worktree clean
    When a caller runs unit spawn with no --worktree-path
    Then the new unit's worktree is the released worktree's path
    And that worktree is checked out on the new unit's branch
    And the spawn reports the worktree as reused

  Scenario: a worktree a live unit still holds is never handed to another spawn
    Given a live unit spawned with no --worktree-path
    When a caller runs unit spawn with no --worktree-path
    Then the new unit's worktree is a different slot from the live unit's

  Scenario: a --worktree-path spawn bypasses the worktree library and holds no lease
    Given a caller running unit spawn with --worktree-path set to a path outside the primary checkout
    When unit spawn runs
    Then the worktree is created at that path
    And git does not list it as locked
    And the peer's record carries no lease

  Scenario: --repo creates the worktree from the repository containing the path it names, not the caller's
    Given a caller whose current directory is in one repository
    And it runs unit spawn --repo <a path inside a second repository> with no --worktree-path
    When unit spawn runs
    Then the worktree is added against the second repository's primary checkout
    And it is created under a sibling directory of that primary checkout named <its own directory name>.worktrees
    And the peer's record carries that primary checkout as its repository's

  Scenario: --repo naming a path outside any git repository errors before anything is created
    Given a caller running unit spawn --repo <a directory that is in no git repository>
    When unit spawn runs
    Then it throws that the --repo path is not inside a git repository
    And no worktree is created
    And no session is opened
    And no unit is registered

  Scenario: a spawn with no --branch creates the worktree on a branch named for the unit
    Given a caller running unit spawn with no --branch (creating a new worktree)
    When unit spawn runs
    Then the worktree is created on branch cyberlegion/unit- followed by the unit's id
    And the peer's record carries that branch

  Scenario: --branch names the branch the worktree is created on
    Given a caller running unit spawn --branch legion/greenhouse-vents (creating a new worktree)
    When unit spawn runs
    Then the worktree is created on branch legion/greenhouse-vents
    And the peer's record carries that branch

  # ── Which commit the worktree's branch starts from ──
  # The caller's local HEAD is often behind its upstream, and a unit cut from it starts stale. The
  # default base is the freshly fetched upstream default branch; local HEAD is the fallback, never
  # the silent default.

  Scenario: a spawn with no --base fetches origin and cuts the worktree from origin's default branch
    Given a primary checkout with an origin remote whose default branch is main
    And a caller running unit spawn with no --base (creating a new worktree)
    When unit spawn runs
    Then origin is fetched before the worktree is created
    And the worktree's branch is created starting from origin/main
    And the spawn reports origin/main as its base

  Scenario: --base cuts the worktree from the ref it names, without fetching
    Given a primary checkout with an origin remote
    And a caller running unit spawn --base feature/stack-on-me (creating a new worktree)
    When unit spawn runs
    Then the worktree's branch is created starting from feature/stack-on-me
    And nothing is fetched
    And the spawn reports feature/stack-on-me as its base

  Scenario: a spawn whose fetch of origin fails falls back to local HEAD and says so
    Given a primary checkout with an origin remote that cannot be fetched
    And a caller running unit spawn with no --base (creating a new worktree)
    When unit spawn runs
    Then the worktree's branch is created starting from local HEAD
    And the spawn reports HEAD as its base
    And it says the base fell back to local HEAD because the fetch of origin failed

  Scenario: a spawn in a repository with no origin remote falls back to local HEAD and says so
    Given a primary checkout with no origin remote
    And a caller running unit spawn with no --base (creating a new worktree)
    When unit spawn runs
    Then nothing is fetched
    And the worktree's branch is created starting from local HEAD
    And the spawn reports HEAD as its base
    And it says the base fell back to local HEAD because there is no origin remote

  Scenario: a spawn whose origin has no default branch recorded falls back to local HEAD and says so
    Given a primary checkout with an origin remote that fetches but has no origin/HEAD
    And a caller running unit spawn with no --base (creating a new worktree)
    When unit spawn runs
    Then the worktree's branch is created starting from local HEAD
    And the spawn reports HEAD as its base
    And it says the base fell back to local HEAD because origin's default branch is unknown

  Scenario: the atomic route cuts the worktree from the same base as the plain route
    Given a primary checkout with an origin remote whose default branch is main
    And a caller running unit spawn --at workspace on a backend that offers worktree creation
    When unit spawn runs
    Then the backend is asked to create the worktree starting from origin/main

  # ── Which route creates the worktree: the backend's atomic call, or git worktree add then open ──
  # A compound guard — the atomic route runs only when the backend offers worktree creation AND the
  # placement is `workspace`. The same plain branch is therefore reached two ways, so both halves of
  # the guard need their own scenario or an implementation keyed on only one half passes.

  Scenario: a workspace spawn on a backend that can create worktrees takes the atomic route
    Given a caller running unit spawn --at workspace (creating a new worktree)
    And a selected session backend that offers worktree creation
    When unit spawn runs
    Then the backend is asked to create the worktree and open its workspace in a single call
    And no separate git worktree add is issued

  Scenario: a workspace spawn on a backend that cannot create worktrees takes the plain route
    Given a caller running unit spawn --at workspace (creating a new worktree)
    And a selected session backend that offers no worktree creation
    When unit spawn runs
    Then git worktree add creates the worktree
    And the session is opened by a separate backend call with its cwd set to that worktree

  Scenario: a tab placement takes the plain route even on a backend that can create worktrees
    Given a caller running unit spawn --at tab (creating a new worktree)
    And a selected session backend that offers worktree creation
    When unit spawn runs
    Then git worktree add creates the worktree
    And the session is opened by a separate backend call
    And the backend's atomic worktree-and-workspace call is not used

  Scenario: the created worktree carries its own tracked cyberlegion marker, whichever route created it
    Given a caller running unit spawn creating a new worktree
    When unit spawn runs
    Then a cyberlegion marker file exists under .agents/cyberlegion inside the new worktree
    And that marker is present whether the atomic route or the plain route created the worktree

  Scenario: a recycled worktree on the atomic route opens in a workspace bound to it, creating no worktree
    Given a caller running unit spawn --at workspace on a backend that offers worktree creation
    And the worktree library recycles an idle worktree for it
    When unit spawn runs
    Then the backend is asked to open the existing worktree in a bound workspace
    And the backend's worktree-creating call is not used
    And the recycled worktree carries the cyberlegion marker

  # ── A workspace placement is labeled so a human can find it by eye ──
  # A unit's own visible space is what the human scans to locate a session, so spawn resolves a
  # LABEL for it — `<code>-<subject>`, capped at 30 characters INCLUDING the code. The code is a
  # NieR YoRHa unit class picked from the brief's leading action: A2 for teardown, 9S for read-only
  # recon, else 2B. The three action sets are pairwise disjoint, so no brief can be in two of them —
  # the classes are what the suite pins, not the order the code happens to test them in. Only a
  # `workspace` placement is named; the handoff of a resolved name onto the backend is mux/'s.

  Scenario: a workspace spawn labels the space with a code and a subject drawn from the brief
    Given a caller running unit spawn --at workspace --task "add a retry budget to the mail poller"
    When unit spawn runs
    Then the space is opened under the label 2B-retry-budget-to-the-mail
    And the label is at most 30 characters including the code

  Scenario Outline: the brief's leading action selects the code from three disjoint action classes
    Given a caller running unit spawn --at workspace --task "<brief>"
    When unit spawn runs
    Then the space's label starts with <code>

    Examples:
      | brief                             | code |
      | remove the dead reconcile branch  | A2-  |
      | investigate the flaky mail wait   | 9S-  |
      | rename the pane index to locator  | 2B-  |

  Scenario: a matched leading action and article are dropped from the subject, never repeated in it
    Given a caller running unit spawn --at workspace --task "audit the governance provenance check"
    When unit spawn runs
    Then the space is opened under the label 9S-governance-provenance-check
    And the subject repeats neither the matched action word nor the article it led with

  Scenario: a leading word that matches no action is kept — only a recognized action is dropped
    Given a caller running unit spawn --at workspace --task "governance provenance check"
    When unit spawn runs
    Then the space is opened under the label 2B-governance-provenance-check
    And the subject still leads with its own first noun

  Scenario: the subject is drawn from the brief's first line that has content
    Given a caller running unit spawn --at workspace
    And a brief whose first two lines are blank and whose third line reads "prune the orchard netting"
    When unit spawn runs
    Then the space is opened under the label A2-orchard-netting

  Scenario: a brief too long for the cap is cut at a word boundary, not mid-word
    Given a caller running unit spawn --at workspace --task "refactor the session adapter placement resolution"
    When unit spawn runs
    Then the space is opened under the label 2B-session-adapter-placement
    And the label ends on a whole word rather than a partial one

  Scenario: a single first word wider than the whole budget is truncated rather than dropped
    Given a caller running unit spawn --at workspace --task "supercalifragilisticexpialidocious vents"
    When unit spawn runs
    Then the space is opened under the label 2B-supercalifragilisticexpiali
    And the label is 30 characters — the one case a subject legitimately ends mid-word

  Scenario: --handle supplies the subject in place of the brief-derived one, and the code still comes from the brief
    Given a caller running unit spawn --at workspace --handle scribe --task "diagnose the boot race"
    When unit spawn runs
    Then the space is opened under the label 9S-scribe

  Scenario: a brief with no usable subject falls back to the unit's own short id
    Given a caller running unit spawn --at workspace --task "!!! ???"
    When unit spawn runs
    Then the space is opened under a label whose subject is the unit's 6-character short id
    And the label still carries a code

  Scenario: no label is derived at all for a pane or tab placement
    Given a caller running unit spawn --at tab --task "add a retry budget to the mail poller"
    When unit spawn runs
    Then no label is derived — a pane or tab opens into a space the caller is already in

  # ── Spawn into an existing dir without a worktree (--cwd) ──

  Scenario: --cwd spawns a session into an existing directory and creates no worktree
    Given a caller running unit spawn --cwd <an existing directory outside the primary checkout> --harness claude --task t
    When unit spawn runs
    Then no worktree is created
    And the session opens in that directory
    And the peer is registered with that directory as its cwd and no created worktree

  Scenario: --cwd into a worktree another unit owns records it as a shared worktree naming its owner
    Given a registered unit whose record owns a linked worktree
    And a caller running unit spawn --cwd <a directory inside that worktree> --harness claude --task t
    When unit spawn runs
    Then the peer's record has no worktree of its own
    And the peer's record carries that worktree's root as its shared worktree
    And the shared worktree names the owning unit's id as its owner
    And the owning unit's record is unchanged

  Scenario: --cwd into a directory in no repository records no shared worktree
    Given a caller running unit spawn --cwd <an existing directory in no git repository> --harness claude --task t
    When unit spawn runs
    Then the peer's record has no worktree of its own
    And the peer's record carries no shared worktree

  Scenario: --cwd requires the directory to already exist
    Given a caller running unit spawn --cwd pointed at a path that does not exist
    When unit spawn runs
    Then it throws that the --cwd directory must already exist
    And no worktree is created
    And no session is opened
    And no unit is registered

  Scenario: --cwd refuses the primary checkout, the same as a created worktree
    Given a caller running unit spawn --cwd set to the primary checkout's own root
    When unit spawn runs
    Then it throws refusing to run a unit in the primary checkout
    And no worktree is created
    And no session is opened
    And no unit is registered

  Scenario: --cwd is mutually exclusive with the worktree-creating flags
    Given a caller running unit spawn --cwd <dir> together with --worktree-path, --branch, --repo, or --base
    When unit spawn runs
    Then it throws that --cwd cannot combine with worktree-creating flags
    And no worktree is created
    And no session is opened
    And no unit is registered

  # ── the spawned session can invoke the CLI that spawned it ──
  # A brief tells its unit to report with `cyberlegion mail send`, and the new session need not have
  # `cyberlegion` on its PATH. So spawn writes a `cyberlegion` shim into the unit's data dir that
  # re-invokes the caller's own CLI — the same node, loader flags and entry file — and puts that dir
  # first on the launched session's PATH. The brief's command works as written, and the version a
  # unit reports through is the one that spawned it, never one resolved from the registry later.
  # The launch also names the shim in CYBERLEGION_CLI, for a caller that runs outside that PATH
  # lookup — the plugin's SessionStart hook — and cannot tell the shim from a stale global install.

  Scenario: spawn puts a cyberlegion command on the new session's PATH that re-invokes the caller's own CLI
    Given a caller running unit spawn --harness claude --task "report back" from an installed cyberlegion
    When unit spawn runs
    Then the unit's data dir holds an executable cyberlegion shim that runs the caller's own CLI entry with the arguments it is given
    And the typed launch command puts that shim's directory first on PATH
    And the typed launch command sets CYBERLEGION_CLI to that shim's path

  Scenario: the shim is on disk before the session opens
    Given a caller running unit spawn --harness claude --task "report back" from an installed cyberlegion
    When unit spawn runs
    Then the shim exists by the time the session backend is asked to open the pane

  Scenario: a spawn refused at a guard writes no shim
    Given a caller running unit spawn --harness claude --task "report back" --cwd <a directory that does not exist>
    When unit spawn runs
    Then it errors that the directory must already exist
    And no shim is written

  # ── spawn delivers the peer's first turn (a fresh paned session boots idle) ──
  # For a paned agent, payload-delivery (the brief file) and turn-delivery (a taken turn) are two
  # acts. The brief stays on disk and no hook injects it; the model also takes no turn on its own —
  # it boots to an idle prompt until something rings it. So spawn rings a best-effort first-turn
  # doorbell over the same boot-race nudge submit-verify path, and that ring carries the instruction
  # to read the brief at its path and begin — pointing at the file, never re-typing its body.
  # Best-effort like mail/doorbell's delivery ring: the ring has THREE ways to fail — the pane is
  # gone, the turn is never taken within the cap, or no session backend can be resolved at all — and
  # every one of them is a warning, never a failed spawn.

  Scenario: spawn delivers a first turn to the freshly-opened pane so the peer acts on its brief
    Given a caller running unit spawn --harness claude --task "do the thing"
    When unit spawn runs
    Then the peer's brief is written to its brief file, not typed into the pane
    And after the session opens, the peer's pane is rung with a first-turn doorbell
    And the first-turn doorbell instructs the peer to read the brief at its file path and begin
    And it names that path rather than carrying the brief's body

  Scenario: the first turn is delivered as a taken turn, robust to the harness boot race
    Given a caller running unit spawn whose freshly-launched harness is still booting so the first submit stages the doorbell unsent
    When unit spawn runs
    Then the first-turn ring re-submits the staged doorbell until the peer takes the turn
    And the doorbell is delivered exactly once, never re-typed per retry

  Scenario: a first-turn ring that never completes never fails the spawn
    Given a caller running unit spawn whose pane keeps the first-turn doorbell staged past the retry cap
    When unit spawn runs
    Then the peer is still registered and its worktree and session are still created
    And the spawn succeeds
    And the un-taken first turn is reported as a best-effort warning, not a spawn error

  Scenario: a first-turn doorbell that vanishes without the harness posting it is not reported rung
    Given a caller running unit spawn whose freshly-launched harness drops the typed doorbell without staging it or posting it to its transcript
    When unit spawn runs
    Then the spawn succeeds
    And the first turn is reported as not rung, with a warning that the doorbell vanished

  Scenario: a first-turn doorbell lost to a booting harness is typed again and rung once posted
    Given a caller running unit spawn whose freshly-launched harness drops the first typed doorbell and posts a later one to its transcript
    When unit spawn runs
    Then the first-turn ring types the doorbell again after the lost one
    And the first turn is reported as rung only once the harness has posted the doorbell

  Scenario: a first-turn ring against a pane the backend reports as gone never fails the spawn
    Given a caller running unit spawn whose freshly-opened pane the session backend reports as no longer existing
    When unit spawn runs
    Then the peer is still registered and its worktree and session are still created
    And the spawn succeeds
    And the gone pane is reported as a best-effort warning, not a spawn error

  Scenario: a first-turn ring with no session backend left to resolve never fails the spawn
    Given a caller running unit spawn whose environment no longer names a session backend by the time the ring runs
    When unit spawn runs
    Then the peer is still registered and its worktree and session are still created
    And the spawn succeeds
    And the unresolvable backend is reported as a best-effort warning, not a spawn error

  Scenario: --no-wake spawns without delivering the first turn
    Given a caller running unit spawn --harness claude --task t --no-wake
    When unit spawn runs
    Then the peer is registered and its session opens with the brief written to its brief file
    And no first-turn doorbell is delivered to any pane

  # ── spawn answers the harness's folder-trust prompt before the first turn ──
  # A harness opened in a folder it does not trust stops at a trust prompt and waits for a person;
  # hooks do not run and the unit never reads its brief. Typing the doorbell into that prompt is
  # worse than silence: Claude Code focuses "No, exit", so the doorbell's Enter quits it, and an
  # "a" in the doorbell text answers cursor-agent's prompt. So spawn watches the new pane until the
  # harness either shows its trust prompt or settles without one, and only then rings.
  # A worktree spawn created the folder from the caller's own repository, so spawn accepts the
  # prompt. A --cwd spawn names a folder spawn did not create, such as a new repository, so a person
  # must answer the prompt: spawn leaves it on screen and rings nothing.

  Scenario: a worktree spawn accepts the harness's folder-trust prompt, then rings the first turn
    Given a caller running unit spawn --harness claude --task t whose new pane shows Claude Code's folder-trust prompt
    When unit spawn runs
    Then spawn sends the keys that accept the trust prompt
    And spawn moves the selection onto the trust option before it presses Enter
    And the first-turn doorbell is rung only after the trust prompt has cleared

  Scenario Outline: a worktree spawn accepts each harness's own trust prompt with that harness's own keys
    Given a caller running unit spawn --harness <harness> --task t whose new pane shows <harness>'s folder-trust prompt
    When unit spawn runs
    Then spawn answers the prompt with <keys>
    And the first-turn doorbell is rung only after the trust prompt has cleared

    Examples:
      | harness | keys            |
      | claude  | Down, then Enter |
      | codex   | 1, then Enter    |
      | cursor  | a                |

  Scenario: a spawn whose pane settles without a trust prompt sends no trust keys
    Given a caller running unit spawn --harness claude --task t whose new pane boots straight to its input prompt
    When unit spawn runs
    Then spawn sends no trust keys
    And the first-turn doorbell is rung

  Scenario: a trust prompt that does not clear after the accept keys is reported and rings nothing
    Given a caller running unit spawn --harness cursor --task t whose new pane keeps showing its trust prompt after every accept key
    When unit spawn runs
    Then the peer is still registered and its worktree and session are still created
    And no first-turn doorbell is delivered to any pane
    And the result reports that the trust prompt is still showing, naming the folder and the harness

  Scenario: a --cwd spawn leaves the trust prompt for a person and rings nothing
    Given a caller running unit spawn --harness claude --cwd <existing dir> --task t whose new pane shows Claude Code's folder-trust prompt
    When unit spawn runs
    Then spawn sends no trust keys
    And no first-turn doorbell is delivered to any pane
    And the result reports that a person must answer the trust prompt, naming the folder, the harness, and the unit's pane

  Scenario: --no-wake still accepts a worktree spawn's trust prompt
    Given a caller running unit spawn --harness codex --task t --no-wake whose new pane shows Codex's folder-trust prompt
    When unit spawn runs
    Then spawn sends the keys that accept the trust prompt
    And no first-turn doorbell is delivered to any pane

  Scenario Outline: a spawn whose pane is not an agent sends no first message
    Given a caller running unit spawn --harness claude --task t whose new pane <shows>
    When unit spawn runs
    Then no first-turn doorbell is delivered to any pane
    And the result reports what a person must do

    Examples:
      | shows                                              |
      | shows a trust question spawn does not recognize    |
      | has exited back to the shell                       |

  Scenario: nothing is typed into a pane that stops being an agent after it settled
    Given a caller running unit spawn --harness claude --task t whose new pane shows an unrecognized trust question only after its screen settled
    When unit spawn runs
    Then no first-turn doorbell is delivered to any pane
    And the result reports what a person must do

  # ── close releases a leased worktree rather than removing it ──
  # Release does not recycle: an occupant may still be working there, and the library's next acquire
  # recycles only an idle, clean, landed worktree. Nothing is discarded, so neither the dirty refusal
  # nor --force applies to a leased worktree.

  Scenario: close of a leased unit releases the lease and leaves the worktree on disk
    Given a unit spawned with no --worktree-path, holding a lease on its worktree, with a live session pane
    When a caller runs unit close <id>
    Then git no longer lists the worktree as locked
    And the worktree is still on disk
    And the session pane is torn down
    And the unit's registry record, pane pointer, and stored data are gone
    And the result reports the lease released and names the worktree as retained

  Scenario: close of a leased unit with uncommitted changes releases it without refusing
    Given a unit spawned with no --worktree-path whose worktree has uncommitted changes
    When a caller runs unit close <id>
    Then it does not throw about uncommitted changes
    And the uncommitted changes are still on disk
    And the next unit spawn does not recycle that worktree

  Scenario: close of a unit whose lease was taken away reports it lost and still reaps
    Given a unit spawned with no --worktree-path whose worktree someone unlocked with git worktree unlock
    When a caller runs unit close <id>
    Then the result reports the lease lost
    And the worktree is still on disk
    And the unit's registry record is gone

  # ── close tears down the worktree + session and reaps the state (spawn's inverse) ──
  # Every close scenario from here on is about a worktree the unit holds no lease on — a
  # --worktree-path spawn, or a unit spawned before spawn leased — which close removes.

  Scenario: close removes the worktree, tears down the session, and reaps the registry record
    Given a registered unit with a worktree it holds no lease on and a live session pane
    When a caller runs unit close <id>
    Then the worktree is removed
    And the session pane is torn down
    And the unit's registry record, pane pointer, and stored data are gone

  # ── close finds the unit's repository from the unit, never from the caller's directory ──
  # A fleet-level caller closes units from wherever its own session runs, usually another
  # repository. Git asked from there to remove the unit's worktree refuses, and the close aborts.

  Scenario Outline: close removes the unit's worktree whatever directory the caller runs it from
    Given a registered unit whose worktree is a git worktree of repository A
    And a caller whose working directory is <caller directory>
    When the caller runs unit close on that unit
    Then the worktree is removed from disk
    And repository A no longer lists the worktree
    And the unit's record is gone

    Examples:
      | caller directory                  |
      | a checkout of another repository  |
      | a directory outside any repository |
      | the unit's own worktree           |

  Scenario: close reaps a unit on its own repository's primary checkout from another repository, leaving the checkout as it was
    Given a registered unit whose worktree root is the primary checkout of repository A
    And repository A's primary checkout holds uncommitted work
    And a caller whose working directory is a checkout of another repository
    When the caller runs unit close <id>
    Then repository A's primary checkout and its uncommitted work are still on disk
    And repository A still lists its primary checkout
    And the unit's record is gone

  # A removal interrupted after the directory went leaves git's registration of the worktree behind,
  # holding its branch. The retry finds no directory, so it clears the registration in the unit's
  # own repository, found through the primary checkout spawn recorded.
  Scenario: close of a worktree already gone from disk prunes its stale registration in the unit's repository
    Given a registered unit whose record carries repository A's primary checkout
    And the unit's worktree directory is gone while repository A still lists the worktree
    And a caller whose working directory is a checkout of another repository
    When the caller runs unit close <id>
    Then repository A no longer lists the worktree
    And the unit's record is gone

  # ── close on a --cwd unit tears down the session but touches no worktree ──

  Scenario: close on a unit spawned with --cwd removes no worktree
    Given a registered unit spawned with --cwd (a recorded cwd and no created worktree)
    When a caller runs unit close <id>
    Then no worktree removal is attempted
    And the directory the caller supplied still exists on disk
    And the session pane is torn down
    And the unit's registry record, pane pointer, and stored data are gone

  Scenario: close never touches a shared worktree or its owner's lease
    Given a registered unit that owns no worktree and whose record shares a worktree another unit holds a lease on
    And that shared worktree has uncommitted changes
    When a caller runs unit close <id> --force
    Then no git command is run against the shared worktree
    And the shared worktree still exists on disk
    And the owning unit's record still carries its worktree and lease
    And the closed unit's registry record is gone

  # ── Closes a unit on the primary checkout without touching the checkout ──

  Scenario: close ends a live seat on the primary checkout and reaps it, leaving the checkout untouched
    Given a registered unit with a live session pane, a pane pointer and a stored brief, whose worktree root equals the primary checkout
    And the primary checkout has uncommitted changes
    When a caller runs unit close <id>
    Then no worktree removal is attempted
    And the primary checkout is still on disk
    And the session pane is torn down
    And the unit's registry record, pane pointer, and stored data are gone
    And the result names no retained worktree

  Scenario: close reaps an exited record pointing at the primary checkout
    Given an exited registered unit with no session pane whose worktree root equals the primary checkout
    When a caller runs unit close <id>
    Then no worktree removal is attempted
    And no session pane is torn down
    And the primary checkout is still on disk
    And the unit's registry record and stored data are gone

  Scenario: --force is refused for a unit on the primary checkout
    Given a registered unit with a live session pane whose worktree root equals the primary checkout
    When a caller runs unit close <id> --force
    Then it throws refusing to alter the primary checkout
    And the unit's record still exists
    And no worktree removal is attempted
    And its session pane is not torn down

  # ── Refuses a dirty worktree unless --force ──

  Scenario: close refuses a unit with uncommitted changes in its worktree
    Given a registered unit with a live session pane, a pane pointer and a stored brief, whose worktree has uncommitted changes
    When a caller runs unit close <id>
    Then it throws about uncommitted changes
    And its worktree and its uncommitted changes are still on disk
    And the unit's record still exists
    And its pane pointer and stored brief still exist, so the close is retryable

  Scenario: --force discards uncommitted changes and completes the close
    Given a registered unit whose worktree has uncommitted changes
    When a caller runs unit close <id> --force
    Then the worktree is removed
    And the unit's record is gone

  # A real git worktree, not a faked one: git refuses `worktree remove` on untracked or modified
  # files unless the removal itself is forced (#37).
  Scenario: --force removes a worktree holding untracked and modified files
    Given a registered unit whose real git worktree has an untracked file and a modified tracked file
    When a caller runs unit close <id> --force
    Then the worktree is removed
    And the unit's record is gone

  # The marker spawn stamps is cyberlegion's own file; untracked, it would make every spawned
  # worktree dirty in a project that does not track it.
  Scenario: close does not count the stamped marker as uncommitted work
    Given a registered unit whose real git worktree's only change is the untracked cyberlegion marker spawn stamped
    When a caller runs unit close <id>
    Then the worktree is removed
    And the unit's record is gone

  Scenario: close still refuses when the unit left work beside the marker
    Given a registered unit whose real git worktree has the untracked cyberlegion marker and another untracked file beside it
    When a caller runs unit close <id>
    Then it throws about uncommitted changes
    And the other untracked file is still on disk
    And the unit's record still exists

  # ── --keep-worktree reaps everything but the checkout ──
  # The motivating workflow is a POOL: after a unit's work merges, its worktree is detached back to
  # main and the next unit is spawned into it with --cwd — far cheaper than a fresh checkout each
  # time. Without this flag the operator must choose between leaking unit records (skip close) and
  # paying for a rebuild. The dirty check is deliberately RELAXED here: it exists only to protect
  # uncommitted work from `git worktree remove`, and under this flag nothing is removed.

  Scenario: --keep-worktree leaves the worktree on disk and reaps everything else
    Given a registered unit with a worktree and a live session pane
    When a caller runs unit close <id> --keep-worktree
    Then no worktree removal is attempted
    And its worktree is still on disk
    And the session pane is torn down
    And the unit's registry record, pane pointer, and stored data are gone
    And the result names the retained worktree path

  Scenario: an ordinary close names no retained worktree
    Given a registered unit with a worktree and a live session pane
    When a caller runs unit close <id>
    Then the worktree is removed
    And the result names no retained worktree

  Scenario: --keep-worktree keeps a dirty worktree without --force
    Given a registered unit whose worktree has uncommitted changes
    When a caller runs unit close <id> --keep-worktree
    Then it does not throw about uncommitted changes
    And no worktree removal is attempted
    And its worktree and its uncommitted changes are still on disk
    And the unit's registry record and stored data are gone
    And the result names the retained worktree path

  Scenario: --keep-worktree names no retained worktree when the worktree was already gone
    Given a registered unit whose worktree root no longer exists on disk
    When a caller runs unit close <id> --keep-worktree
    Then no worktree removal is attempted
    And the unit's record and stored data are gone
    And the result names no retained worktree

  Scenario: --keep-worktree closes a unit on the primary checkout the same way
    Given a registered unit with a live session pane whose worktree root equals the primary checkout
    When a caller runs unit close <id> --keep-worktree
    Then no worktree removal is attempted
    And the session pane is torn down
    And the unit's record and pane pointer are gone
    And the result names no retained worktree

  Scenario: --keep-worktree with --force is still refused for a unit on the primary checkout
    Given a registered unit with a live session pane whose worktree root equals the primary checkout
    When a caller runs unit close <id> --keep-worktree --force
    Then it throws refusing to alter the primary checkout
    And the unit's record still exists
    And no worktree removal is attempted
    And its session pane is not torn down

  # ── Completes the reap when the worktree/pane is already gone ──

  Scenario: close completes the reap when the worktree no longer exists on disk
    Given a registered unit whose worktree root no longer exists on disk
    When a caller runs unit close <id>
    Then no worktree removal is attempted
    And the unit's record and stored data are gone

  Scenario: close completes the reap when the session pane no longer exists
    Given a registered unit whose session pane the backend can no longer find
    When a caller runs unit close <id>
    Then the unit's record and stored data are gone regardless

  Scenario: close reaps a unit no pane can be resolved for, tearing nothing down
    Given a registered unit whose record carries no pane locator
    And a pane index holding an entry for a different unit
    When a caller runs unit close <id>
    Then no session pane teardown is attempted
    And that other unit's pane index entry is unchanged
    And the unit's record and stored data are gone
    And the result names no pane

  # ── A genuine teardown failure aborts before any reap ──
  # The contract is the ORDERING, not the throw: the abort happens before the pane teardown, so a
  # retry still has a pane to tear down. An implementation that tears the pane down and only then
  # throws would satisfy an error-only assertion while destroying exactly what the retry needs.

  Scenario: a genuine worktree-removal failure aborts the close and leaves the record intact
    Given a registered unit with a live session pane whose worktree removal genuinely fails
    When a caller runs unit close <id>
    Then it throws that removal failed
    And the unit's record and stored data are left intact for a retry
    And its session pane is not torn down

  # ── An unresolvable id errors ──

  Scenario: closing an unresolvable id errors
    Given no unit addressable under a given id
    And one other registered unit with its own record, pane pointer and stored data
    When a caller runs unit close <id>
    Then it throws that no unit is addressable under that id
    And no unit's record or stored data is removed

  # ── close deletes the unit's mailbox through the mail side ──

  Scenario: close deletes the unit's mailbox, read and unread
    Given a registered unit with a live session pane
    And the unit's inbox holds one unread message and one read message
    And another registered unit whose inbox holds one unread message
    When a caller runs unit close <id>
    Then the closed unit's inbox lists no messages, read or unread
    And the other unit's inbox still lists its message as unread

  # ── Reaps only the targeted unit ──

  Scenario: close leaves another unit's state untouched
    Given two registered units, a and b, each with their own worktree/pane/data
    When a caller runs unit close a
    Then unit a's state is gone
    And unit b's registry record, pane pointer, and stored data are unchanged

  # ── focus, nudge, read ──

  Scenario: focus moves input focus to a peer's session
    Given a registered peer with a live session pane
    When a caller runs unit focus <ref>
    Then the session adapter focuses that peer's pane

  # ── A pane comes from the record's own locator, else from the pane index ──
  # Two resolution routes reach one live target. The index route is the herdr route — a herdr peer
  # stores its pane only there. FOLLOW-UP, not blessed here: the index route returns a filename stem
  # with every character outside [A-Za-z0-9_-] replaced by "_", so a tmux pane "%3" comes back as
  # "_3" and addresses nothing. This scenario is written on the herdr route the code intends; the
  # tmux round-trip is filed as an implementation defect, not specified as correct.

  Scenario: a peer whose record carries no pane locator is reached through the pane index
    Given a registered herdr peer whose record carries no pane locator
    And a pane index entry mapping that unit's id to its live pane
    When a caller runs unit focus <ref>
    Then the session adapter focuses the pane the index named

  # ── focus beams the attached view all the way to the peer, across workspace and tab ──

  Scenario: focus beams the attached client across workspace and tab to a peer's pane
    Given a registered peer whose live pane sits in a different workspace and tab than the attached view
    When a caller runs unit focus <ref>
    Then the session adapter resolves that pane's own workspace and tab from the backend
    And it switches the attached client's active workspace to that pane's workspace
    And then switches its active tab to that pane's tab
    And then lands input focus on that pane
    And the attached view ends on the peer's pane rather than no-opping in the caller's current workspace

  # ── focus by a unit's worktree: --branch / --repo pick the unit by its record ──
  # A caller that knows the branch or repo (a PR's head branch, say) need not look the handle up.
  # The selector matches live records only, and never picks among several.

  Scenario: focus --branch focuses the single live unit whose worktree is on that branch
    Given two live units with session panes, one on worktree branch "fix/login" and one on another branch
    When a caller runs unit focus --branch fix/login
    Then the session adapter focuses the pane of the unit on "fix/login"
    And the other unit's pane is not focused

  Scenario: focus --repo focuses the single live unit in that repository
    Given two live units with session panes, one whose worktree's primary checkout is named "color-map" and one in another repository
    When a caller runs unit focus --repo color-map
    Then the session adapter focuses the pane of the unit in "color-map"
    And the other unit's pane is not focused

  Scenario: focus --repo matches a unit with no worktree by the folder it runs in
    Given a live unit with a session pane and no worktree, whose cwd folder is named "color-map"
    When a caller runs unit focus --repo color-map
    Then the session adapter focuses that unit's pane

  Scenario: focus --repo and --branch together focus only the unit matching both
    Given two live units in repository "color-map", one on branch "fix/login" and one on another branch
    When a caller runs unit focus --repo color-map --branch fix/login
    Then the session adapter focuses the pane of the unit on "fix/login"

  Scenario: focus by a selector that matches more than one live unit fails with the candidates
    Given two live units with session panes, both on worktree branch "fix/login"
    When a caller runs unit focus --branch fix/login
    Then it throws that the selector matches more than one unit
    And the error lists each matching unit's id
    And no pane is focused

  Scenario: focus by a selector that matches no live unit fails naming the selector
    Given live units with session panes, none on worktree branch "fix/login"
    And an exited unit on worktree branch "fix/login"
    When a caller runs unit focus --branch fix/login
    Then it throws that no live unit matches --branch "fix/login"
    And no pane is focused

  Scenario: focus refuses a ref given together with a selector
    Given a registered peer with a live session pane
    When a caller runs unit focus <ref> --branch fix/login
    Then it throws that a ref and a selector cannot be combined
    And no pane is focused

  Scenario: focus with neither a ref nor a selector fails
    Given a registered peer with a live session pane
    When a caller runs unit focus with no ref, no --repo, and no --branch
    Then it throws that a ref, --repo, or --branch is required
    And no pane is focused

  Scenario: nudge delivers a default check-mail doorbell message to a peer's session
    Given a registered peer with a live session pane
    When a caller runs unit nudge <ref>
    Then the session adapter delivers the default check-mail message as a turn to that peer's pane

  Scenario: nudge carries a caller-supplied message with --message
    Given a registered peer with a live session pane
    When a caller runs unit nudge <ref> --message "<text>"
    Then the session adapter delivers that message as a turn to the peer's pane

  Scenario: an empty --message falls back to the default check-mail doorbell
    Given a registered peer with a live session pane
    When a caller runs unit nudge <ref> --message ""
    Then the session adapter delivers the default check-mail message as a turn to that peer's pane

  # ── nudge is robust to the harness boot race: a successful nudge means the turn was taken ──

  Scenario: nudge confirms the turn was taken and reports success without re-submitting
    Given a registered peer whose pane takes the first submit immediately
    When a caller runs unit nudge <ref>
    Then nudge reads the pane back, confirms the nudge text is no longer staged, and reports success
    And it issues no re-submit

  Scenario: nudge re-submits when the harness boot swallows the first submit
    Given a registered peer whose harness is still booting so the first submit stages the nudge text unsent
    When a caller runs unit nudge <ref>
    Then nudge re-submits the staged input until the peer takes the turn
    And it reports success only once the nudge text is no longer staged

  Scenario: a boot-race re-submit does not duplicate the message
    Given a registered peer whose first submit staged the nudge text unsent
    When a caller runs unit nudge <ref>
    Then nudge flushes the already-staged buffer rather than re-typing to complete the turn, so the peer's turn carries the message once

  Scenario: nudge does not re-ring a turn the harness took and put back in its input box
    Given a registered peer whose harness takes the nudge text as a turn and then restores the same text into its input box
    When a caller runs unit nudge <ref>
    Then nudge submits the nudge text once and issues no re-submit

  Scenario: nudge fails loud when the turn is never taken within the bounded retry cap
    Given a registered peer whose pane keeps the nudge text staged unsent past the retry cap
    When a caller runs unit nudge <ref>
    Then it throws that the peer never took the turn
    And it does not report success

  Scenario: nudge on a pane the backend no longer knows fails naming the gone pane
    Given a registered peer whose recorded pane no longer exists in the session backend
    When a caller runs unit nudge <ref>
    Then it throws that the pane no longer exists
    And the error is not the never-took-the-turn message the retry cap raises

  Scenario: read scrapes a peer's session screen, bounded by --lines
    Given a registered peer with a live session pane holding some output
    When a caller runs unit read <ref> --lines 20
    Then the capture asked of the session adapter is bounded to 20 lines
    And the captured trailing output from that pane is printed

  Scenario: read with no --lines takes the backend's own default capture
    Given a registered peer with a live session pane holding some output
    When a caller runs unit read <ref> with no --lines
    Then the capture asked of the session adapter carries no line bound
    And the captured trailing output from that pane is printed

  Scenario: read --format json wraps the scrape in an envelope naming the ref and the pane
    Given a registered peer with a live session pane holding the text "vents sealed"
    When a caller runs unit read <ref> --format json
    Then the printed output is a JSON envelope carrying the ref, the pane, and the scraped output

  Scenario: read in the default format prints the raw scrape alone
    Given a registered peer with a live session pane holding the text "vents sealed"
    When a caller runs unit read <ref> with no --format
    Then the printed output is the scraped output itself, with no envelope around it

  # ── focus, nudge, read: error cases (unresolvable ref, no live pane) ──

  Scenario: focus on an unresolvable ref errors and focuses nothing
    Given no unit addressable under a given ref
    When a caller runs unit focus <ref>
    Then it throws that no unit is addressable under that ref
    And no pane is focused

  Scenario: focus on a unit with no known session pane errors and focuses nothing
    Given a registered unit with no known session pane
    When a caller runs unit focus <ref>
    Then it throws that the unit has no known session pane
    And no pane is focused

  Scenario: focus surfaces an error instead of a false success when the recorded pane no longer resolves in the backend
    Given a registered peer whose recorded pane no longer resolves to a live pane in the session backend
    When a caller runs unit focus <ref>
    Then it throws that the peer's pane could not be resolved to beam to
    And it does not report a successful focus
    And no workspace, tab, or pane is switched

  Scenario: nudge on an unresolvable ref errors and delivers nothing
    Given no unit addressable under a given ref
    When a caller runs unit nudge <ref>
    Then it throws that no unit is addressable under that ref
    And nothing is delivered to any pane

  Scenario: nudge on a unit with no known session pane errors and delivers nothing
    Given a registered unit with no known session pane
    When a caller runs unit nudge <ref>
    Then it throws that the unit has no known session pane
    And nothing is delivered to any pane

  Scenario: read on an unresolvable ref errors and scrapes nothing
    Given no unit addressable under a given ref
    When a caller runs unit read <ref>
    Then it throws that no unit is addressable under that ref
    And no pane output is captured

  Scenario: read on a unit with no known session pane errors and scrapes nothing
    Given a registered unit with no known session pane
    When a caller runs unit read <ref>
    Then it throws that the unit has no known session pane
    And no pane output is captured

  # ── clear resets a warm peer's context while keeping its pane/process warm ──
  # `submit`, never `sendText`: sendText types the characters and presses no Enter, leaving the
  # reset staged in the input box where it never runs. A one-shot reset has to actually execute, so
  # every clear scenario below separates "typed and entered" from "typed".

  Scenario: clear injects the harness's own in-session reset into a warm peer and tears nothing down
    Given a registered peer with harness claude, a live session pane, and its own worktree still on disk
    When a caller runs unit clear <ref>
    Then the session adapter types "/clear" into that peer's pane and then presses Enter
    And the reset command is not left staged unsent in the pane's input box
    And no session pane is torn down
    And no worktree is removed
    And the unit's registry record, pane pointer, and worktree are unchanged

  Scenario Outline: clear resolves each harness's own fresh-context command from a per-harness map
    Given a registered peer with harness <harness> and a live session pane
    When a caller runs unit clear on that peer
    Then the session adapter types "<command>" into that peer's pane and then presses Enter

    Examples:
      | harness | command   |
      | claude  | /clear    |
      | codex   | /clear    |
      | cursor  | /new-chat |
      | grok    | /new      |

  # ── A harness with no honest fresh-context command fails loud ──

  Scenario: clear fails loud on a harness whose reset would not truly empty the context
    Given a registered peer with harness gemini and a live session pane
    When a caller runs unit clear <ref>
    Then it throws naming the harness and its missing reset mapping
    And nothing is sent to any pane

  Scenario: clear errors on an unmapped harness rather than guessing a command
    Given a registered peer with harness mercury and a live session pane
    When a caller runs unit clear <ref>
    Then it throws naming the reset map
    And nothing is sent to any pane

  Scenario: clear on a record with an empty harness field fails loud before any command is resolved
    Given a registered peer with a live session pane whose record carries an empty harness field
    When a caller runs unit clear <ref>
    Then it throws that the unit has no harness on record
    And nothing is sent to any pane

  # ── clear needs a live target, like nudge and focus ──

  Scenario: clear on an unresolvable ref errors and sends nothing
    Given no unit addressable under a given ref
    When a caller runs unit clear <ref>
    Then it throws that no unit is addressable under that ref
    And nothing is sent to any pane

  Scenario: clear on a unit with no known session pane errors and sends nothing
    Given a registered unit with no known session pane
    When a caller runs unit clear <ref>
    Then it throws that the unit has no known session pane
    And nothing is sent to any pane
