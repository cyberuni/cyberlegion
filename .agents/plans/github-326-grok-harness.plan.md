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
    status: pending
  - content: "impl gate: cold impl-judge, every frozen scenario's verification passing"
    status: pending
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

Spec gate self-asserted. The four suites stay frozen. Next is deliver: implement detection, launch,
deprecation on stderr, grok effort and rules, reset, and init against that contract.

Held observations:

- Grok's folder-trust keys are unstated. Do not retrofit a PATH exclusion into the frozen general trust Given.
- The spawn graph reuses the id SPR for both the --repo guard and the first-turn ring. Pre-existing. Not this change.

Observations from that judge, held out of the spec:

- Grok's folder-trust keys are unstated. The trust outline still names Claude Code, Codex, and cursor-agent.
- Held, not specified, until the keys are known.

Readings written into the draft, from issue 326 and the installed grok CLI:

- Installed means the `grok` executable resolves on PATH.
- Deprecation is stderr only. The recorded harness is grok. Stdout stays the machine result.
- A `GROK*` env key is read before a `CURSOR*` key. Both set records grok and does not say cursor is deprecated.
- Pane command `agent` is grok with no deprecation when the executable resolves, and cursor when it does not. `cursor-agent` is the deprecated alias.
- Grok's launch takes `--model` and `--effort`. Instructions go on `--rules`. `unit clear` types `/new`. `init` leaves grok's hook to the plugin.
