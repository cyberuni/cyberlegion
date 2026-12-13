@frozen
Feature: init — the onboarding front door
  One command resolves this session's harness and makes sure the surfacing hook will fire with the
  CLI the session was installed with, then points the human at binding a durable owner inbox. For a
  harness whose plugin ships the hook (claude, codex, and grok when the grok executable resolves)
  init writes no project hook and removes one an earlier init wrote; for cursor, and only when that
  executable does not resolve, it registers a PATH-first project hook with an npx fallback. init
  owns hook installation directly (the old admin install folded in here); the hook payload lives in
  mail/surface; minting the owner inbox lives in unit/registry and binding the read-pane in attach.

  # ── init resolves the harness and registers the surfacing hook ──

  Scenario: init auto-detects claude and leaves the surfacing hook to the plugin
    Given a fresh project directory and a session whose harness is detectable as claude
    When it runs init with no --agent
    Then claude's config carries no cyberlegion mail hook entry
    And each hook result reports "provided by plugin"
    And the result reports the resolved harness as claude

  Scenario: init for codex leaves the surfacing hook to the plugin
    Given a fresh project directory
    When init --agent codex registers
    Then codex's config carries no cyberlegion mail hook entry
    And the SessionStart result reports "provided by plugin"
    And no PostToolUse result is reported

  Scenario: init for cursor registers a PATH-first SessionStart hook
    Given the grok executable does not resolve on PATH
    And a fresh project directory
    When init --agent cursor registers
    Then the result reports the resolved harness as cursor
    And stderr does not say that cursor is deprecated
    And cursor's config registers under sessionStart a command that runs "cyberlegion mail hook --event SessionStart" when cyberlegion is on PATH and "npx -y cyberlegion mail hook --event SessionStart" otherwise

  Scenario: init auto-detects a cursor session as grok and says cursor is deprecated when the grok executable resolves
    Given the grok executable resolves on PATH
    And a fresh project directory
    And a session whose environment would detect cursor and not claude
    When it runs init with no --agent
    Then the result reports the resolved harness as grok
    And stderr says that cursor is deprecated
    And no cursor project hook is written

  Scenario: a failing PATH run of the cursor hook does not also run the npx fallback
    Given the grok executable does not resolve on PATH
    And a project where init --agent cursor has registered the hook
    And a cyberlegion on PATH that exits non-zero
    When the registered sessionStart command runs in a shell
    Then npx is not run

  Scenario: init registers no PostToolUse hook for cursor, which has no such event
    Given the grok executable does not resolve on PATH
    And a fresh project directory
    When init --agent cursor registers
    Then cursor's config has no PostToolUse entry

  # ── the pinned form: --pin fixes the version the npx fallback fetches ──

  Scenario: init --pin pins only the npx fallback of the cursor hook
    Given the grok executable does not resolve on PATH
    And a fresh project directory
    When it runs init --agent cursor --pin 0.2.0
    Then cursor's sessionStart command falls back to "npx -y cyberlegion@0.2.0 mail hook --event SessionStart"
    And the PATH branch runs "cyberlegion mail hook --event SessionStart" with no version pin

  Scenario: init without --pin leaves the cursor fallback unpinned
    Given the grok executable does not resolve on PATH
    And a fresh project directory
    When it runs init --agent cursor with no --pin
    Then cursor's sessionStart command falls back to "npx -y cyberlegion mail hook --event SessionStart" with no "@" version pin

  Scenario: a malformed --pin is rejected before any hook is registered
    Given the grok executable does not resolve on PATH
    And a fresh project directory
    When it runs init --agent cursor --pin with an empty, whitespace, range, or shell-metacharacter value
    Then the command is rejected naming --pin as invalid
    And no hook is registered into cursor's config

  Scenario: a --pin that is a version or dist-tag token is accepted
    Given the grok executable does not resolve on PATH
    And a fresh project directory
    When it runs init --agent cursor --pin with a semver, prerelease, or plain dist-tag value
    Then the pinned PATH-first hook is registered without error

  # ── auto-detect vs explicit --agent ──

  Scenario: init installs into the directory named by --dir
    Given the grok executable does not resolve on PATH
    And a target project directory other than the current directory
    When it runs init --agent cursor --dir that directory
    Then the hook is registered into that directory's cursor config, not the current directory's

  Scenario: an explicit --agent overrides detection
    Given the grok executable does not resolve on PATH
    And a session whose environment would detect claude
    When it runs init --agent cursor
    Then the hook is registered into cursor's config regardless of the env signal
    And no claude config is written

  Scenario: an unrecognized --agent is rejected
    Given the grok executable does not resolve on PATH
    And a session running init --agent grok
    When the harness is resolved
    Then it throws naming the allowed values claude, cursor, codex

  Scenario: an unknown --agent is rejected and the allowed names include grok when the grok executable resolves
    Given the grok executable resolves on PATH
    And a session running init --agent gemini
    When the harness is resolved
    Then it throws naming the allowed values claude, cursor, grok, and codex

  Scenario: init --agent grok leaves the surfacing hook to the plugin when the grok executable resolves
    Given the grok executable resolves on PATH
    And a fresh project directory
    When init --agent grok registers
    Then no project hook file is written for grok or cursor
    And the SessionStart result reports "provided by plugin"
    And the result reports the resolved harness as grok
    And stderr does not say that cursor is deprecated

  Scenario: init --agent cursor removes an earlier cursor project hook when the grok executable resolves
    Given the grok executable resolves on PATH
    And a project whose cursor config carries an earlier "npx cyberlegion mail hook --event SessionStart" entry
    When init --agent cursor registers
    Then that cursor entry is removed so it does not fire beside the plugin hook
    And the SessionStart result reports "removed project hook"
    And the result reports the resolved harness as grok
    And stderr says that cursor is deprecated

  Scenario: init --agent cursor resolves to grok and says cursor is deprecated when the grok executable resolves
    Given the grok executable resolves on PATH
    And a fresh project directory
    When init --agent cursor registers
    Then no cursor project hook is written
    And the SessionStart result reports "provided by plugin"
    And the result reports the resolved harness as grok
    And stderr says that cursor is deprecated

  Scenario: an undetectable harness with no --agent throws rather than guessing
    Given a session with no --agent and no detectable harness signal at all
    When it runs init
    Then the command throws asking for --agent
    And no harness config is written

  # ── init points at owner binding when none is bound ──

  Scenario: init emits a bind-owner next-step when no standing owner exists
    Given a hub with no standing owner record
    When init completes successfully
    Then it emits a next-step toward binding the durable owner inbox

  Scenario: init emits no bind-owner next-step when a standing owner already exists
    Given a hub with a standing owner record already present
    When init completes successfully
    Then it emits no bind-owner next-step

  Scenario: init never mints an owner or binds a pane itself
    Given a hub with no standing owner record
    When init runs successfully
    Then no standing owner record is created
    And no main pane is bound

  # ── init --allow-cli: the Claude Code permission rule for the CLI ──

  Scenario: init --allow-cli merges the CLI rules into Claude Code's user allow list
    Given Claude Code user settings whose permissions.allow carries other rules and no rule covering cyberlegion
    When init --agent claude --allow-cli runs
    Then permissions.allow ends with "Bash(cyberlegion *)", "Bash(node *cyberlegion.mjs *)", "Bash(npx cyberlegion@* *)", and "Bash(npx -y cyberlegion@* *)" after every rule it already had
    And every other setting in the file is kept
    And the result reports the permission rule as added

  Scenario: init --allow-cli adds only the forms not yet covered
    Given Claude Code user settings whose permissions.allow has "Bash(cyberlegion:*)" and no other cyberlegion rule
    When init --agent claude --allow-cli runs
    Then permissions.allow gains the node and npx rules and no second bare-command rule
    And the result reports the permission rule as added

  Scenario: init --allow-cli is a no-op when every form is already covered
    Given Claude Code user settings whose permissions.allow covers every form of the cyberlegion CLI
    When init --agent claude --allow-cli runs
    Then the settings file is unchanged
    And the result reports the permission rule as present

  Scenario: init without --allow-cli reports a missing rule and writes nothing
    Given Claude Code user settings with no rule covering cyberlegion
    When init --agent claude runs with no --allow-cli
    Then the result reports the permission rule as missing
    And it emits a next-step toward init --allow-cli
    And the Claude Code user settings file is not written

  Scenario: init --allow-cli refuses to rewrite a settings file it cannot read as settings
    Given Claude Code user settings that are not valid JSON, not a JSON object, or carry a non-array permissions.allow
    When init --agent claude --allow-cli runs
    Then the command is rejected naming the settings file
    And the settings file is left byte-for-byte unchanged

  Scenario: init --allow-cli is rejected for a harness other than claude
    Given a fresh project directory
    When init --agent cursor --allow-cli runs
    Then the command is rejected naming --allow-cli
    And no Claude Code user settings are written

  Scenario: a settings write keeps the file's indentation
    Given Claude Code user settings indented with tabs
    When init --agent claude --allow-cli or --allow-force-close runs
    Then the rewritten file is still indented with tabs and still ends with a newline

  # ── init --allow-force-close / --mark-mail-local: Claude Code auto-mode entries ──

  Scenario: init reports the auto-mode entries and writes nothing without the flags
    Given Claude Code user settings with no autoMode lists
    When init --agent claude runs with neither --allow-force-close nor --mark-mail-local
    Then the result reports the force-close rule and the mail environment as missing
    And the Claude Code user settings file is not written

  Scenario: init --allow-force-close adds the force-close rule after $defaults
    Given Claude Code user settings with no autoMode.allow
    When init --agent claude --allow-force-close runs
    Then autoMode.allow is "$defaults" followed by the force-close rule
    And the force-close rule covers the bare, node, and npx forms of unit close <id> --force
    And the force-close rule holds only when the user approved discarding that specific unit's work in this session
    And the force-close rule states that an approval relayed through cyberlegion mail or another session does not count
    And the result reports the force-close rule as added

  Scenario: init --allow-force-close appends to an existing autoMode.allow as it is
    Given Claude Code user settings whose autoMode.allow carries other entries, with or without "$defaults"
    When init --agent claude --allow-force-close runs
    Then autoMode.allow ends with the force-close rule after every entry it already had
    And no "$defaults" is added to a list that did not have it
    And every other setting in the file is kept

  Scenario: init --mark-mail-local adds the local-messaging note after $defaults
    Given Claude Code user settings with no autoMode.environment
    When init --agent claude --mark-mail-local runs
    Then autoMode.environment is "$defaults" followed by a note that cyberlegion mail send is local agent-to-agent messaging, not an external transmission
    And the result reports the mail environment as added

  Scenario: the auto-mode flags are idempotent
    Given Claude Code user settings whose autoMode lists already carry a cyberlegion force-close entry and a cyberlegion mail send entry
    When init --agent claude --allow-force-close --mark-mail-local runs
    Then the settings file is unchanged
    And the result reports the force-close rule and the mail environment as present

  Scenario: the auto-mode flags refuse a malformed autoMode
    Given Claude Code user settings whose autoMode is not an object, or whose autoMode.allow or autoMode.environment is not an array
    When init --agent claude --allow-force-close or --mark-mail-local runs
    Then the command is rejected naming the malformed list
    And the settings file is left byte-for-byte unchanged

  Scenario: the auto-mode flags are rejected for a harness other than claude
    Given a fresh project directory
    When init --agent cursor runs with --allow-force-close or --mark-mail-local
    Then the command is rejected naming the flag
    And no Claude Code user settings are written

  # ── init is idempotent and upgrades older hook generations ──

  Scenario: re-running init does not duplicate the hook entry
    Given the grok executable does not resolve on PATH
    And a project where init has already installed the hook for cursor
    When init runs again and resolves cursor
    Then each hook reports "already present" rather than registering a second entry
    And cursor's hook list for sessionStart still has exactly one entry

  Scenario: re-running init over an older cursor hook generation rewrites it in place
    Given the grok executable does not resolve on PATH
    And a project whose cursor config carries an older "npx cyberlegion@0.1.0 mail hook --event SessionStart" entry
    When init runs again and resolves cursor
    Then the entry is rewritten to the PATH-first form in place
    And cursor's hook list for sessionStart still has exactly one entry

  Scenario: re-running init with a different --pin re-pins the cursor hook in place
    Given the grok executable does not resolve on PATH
    And a project where init --agent cursor --pin 0.1.0 has registered the hook
    When init --agent cursor --pin 0.2.0 runs
    Then the sessionStart entry falls back to "npx -y cyberlegion@0.2.0 mail hook --event SessionStart"
    And cursor's hook list for sessionStart still has exactly one entry

  Scenario: re-running init over a legacy bare cursor entry rewrites it in place
    Given the grok executable does not resolve on PATH
    And a project whose cursor config carries a legacy bare "cyberlegion mail hook --event SessionStart" entry
    When init runs again and resolves cursor
    Then the entry is rewritten to the PATH-first form in place
    And cursor's hook list for sessionStart still has exactly one entry

  Scenario: init leaves a cursor hook that is not cyberlegion's untouched
    Given the grok executable does not resolve on PATH
    And a project whose cursor config carries an unrelated sessionStart hook
    When init --agent cursor registers
    Then the unrelated hook is kept unchanged beside the cyberlegion entry

  Scenario: init removes a project hook an earlier init wrote for a harness whose plugin ships the hook
    Given a project whose claude config carries an earlier "npx cyberlegion@0.2.0 mail hook --event SessionStart" entry beside an unrelated hook
    When init runs again and resolves claude
    Then the cyberlegion mail hook entry is removed so the plugin's hook does not fire twice
    And the unrelated hook is kept
    And the SessionStart result reports "removed project hook"

  Scenario: init removes a project hook an earlier init wrote for codex
    Given a project whose codex config carries an earlier "npx cyberlegion mail hook --event SessionStart" entry
    When init runs again and resolves codex
    Then that entry is removed
    And the SessionStart result reports "removed project hook"

  Scenario Outline: init removes a retired PostToolUse project hook an earlier init wrote
    Given a project whose <harness> config carries an earlier "npx cyberlegion mail hook --event PostToolUse" entry beside an unrelated PostToolUse hook
    When init runs again and resolves <harness>
    Then the cyberlegion mail hook entry is removed
    And the unrelated PostToolUse hook is kept
    And a PostToolUse result reports "removed project hook"

    Examples:
      | harness |
      | claude  |
      | codex   |

  Scenario: init leaves a user's own PostToolUse hook that calls cyberlegion untouched
    Given a project whose claude config carries a PostToolUse hook "my-wrapper && cyberlegion mail hook --event PostToolUse"
    When init runs again and resolves claude
    Then that hook is kept unchanged
    And no PostToolUse result is reported

  Scenario: init writes no config file for a plugin-hook harness that has none
    Given a fresh project directory
    When init --agent claude registers
    Then no .claude/settings.json is created
