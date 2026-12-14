---
cr-ref: github-326-grok-harness
project: cyberlegion
status: active
todos:
  - content: "explore: revise registry, lifecycle, init, and agent so grok is a harness when its executable resolves, and cursor is the deprecated alias"
    status: completed
  - content: "spec gate: cold spec-judge over the four touched suites; Clearance pre-authorized by issue 326"
    status: completed
  - content: "deliver: detection, launch, deprecation on stderr, grok effort and rules, reset, init"
    status: completed
  - content: "impl gate: cold impl-judge, every frozen scenario's verification passing"
    status: completed
  - content: "handoff: PR against main, Closes #326"
    status: pending
---

# github-326 — grok replaces cursor when the grok CLI is installed

CR source: cyberuni/cyberlegion issue #326.

**Change.** On a machine where the `grok` executable resolves on PATH, `grok` is a harness beside
claude and codex. Registering a Grok Build session records grok. `unit spawn --harness grok` launches
grok. Explicit `cursor`, a cursor-only env signal, and a pane command `cursor-agent` record and launch
grok, and stderr says cursor is deprecated. `agent` and `grok` pane commands record grok with no
deprecation. Where the executable does not resolve, those cursor inputs stay cursor, and the name grok
is still unrecognized. An unknown name still fails.

**Clearance.** Issue 326 pre-authorizes rewriting frozen scenarios that treat grok as always unknown
and cursor as always the cursor-agent launch. Each such scenario is narrowed to the machine where the
grok executable does not resolve, and the installed machine is a new scenario.

**Out of scope.** What a pane list reports (cyber-mux 321). Operator passing the harness through
(cyberfleet 232).

## NEXT

The impl gate passed on round 4. Next is handoff: a PR against main that closes #326.

The env signal for grok was revised after cyber-agentkit 2.27.0: it is the Grok Build session signal
that cyber-agentkit's detectHarness counts (GROK_AGENT=1), not any GROK* key, with the user's
clearance (ledger seq 3).

Held observations:

- Grok's folder-trust keys are unstated. The trust outline still names Claude Code, Codex, and cursor-agent.
- The spawn graph reuses the id SPR for both the --repo guard and the first-turn ring. Pre-existing.
- Many older scenarios in the four suites are bound only by describe titles, so the scenario bridge
  binds none of them. A test-naming fix, separate from this change.
