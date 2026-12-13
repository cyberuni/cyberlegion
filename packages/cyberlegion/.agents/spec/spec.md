---
status: approved
project-path: packages/cyberlegion
approval:
  spec:
    verdict: approve
    by: agent
    cause: clearance
    why:
      floor: clearance — pre-authorized by issue 326 before drafting, recorded as seq 1 of this CR's ledger shard. The edit class on the four touched suites is mixed. Each modified scenario is narrowed to the machine where the grok executable does not resolve, and the installed machine is new scenarios.
      blast: high — four nodes of the CLI spec. registry, lifecycle, init, and agent.
      novelty: low — detection, launch, and the hook installer already exist. This adds grok when its executable resolves, and makes cursor the deprecated alias of that result.
      confidence: high — cold spec-judge, five rounds. The last round passed oracle, builder, and architect, with no failing scenario and no blocker. The init node still lacks What, Control Flow, and a Scenario map. That is a conformance warning and not a lens failure.
      judge: cold sdd-spec-judge round 5 — all three lenses pass, aligned, no blocker.
      cr: github-326-grok-harness
produced-by:
  spec-producer: sdd:sdd-automaton
---

# cyberlegion — the CLI: harness-agnostic agent spawn and messaging

> Root project spec — the **descriptive** top index for the `cyberlegion` **CLI** (the npm package at
> `packages/cyberlegion`). Behaviors live in the capability folders below.

`cyberlegion` is the metaphor-free foundation both SDD and the `cyberfleet` fleet-persona layer depend
**up** on: it spawns and reaps agent sessions and carries durable inter-agent mail. A caller delegates
work and awaits a verdict by composing those primitives — spawn a peer and await its **mail**, or run
a cold subagent and take its **Task result** — not through any CLI result-slot. It carries **no** fleet
metaphor and **no** SDD knowledge.

The CLI is **pure mechanism** — dumb hands a caller (the Legate routing brain, in the `cyberlegion`
plugin) composes. It never selects a backend and never invokes a harness subagent tool; routing
(warm-peer vs cold-subagent vs run-inline) is the caller's judgment.

State lives in a global hub at `~/.agents/cyberlegion/` (identity + mail data, addressable
across project and worktree boundaries) plus a project-local `<project>/.agents/cyberlegion/` (tracked
marker only). A spawned unit's own git worktree is leased from the worktree library
(`cyber-agentkit/worktrees`) and checks out as a **sibling** of the primary checkout
(`<parent>/<repo>.worktrees/<repo>-<n>`), never nested inside the primary's own tree. All
mailbox + registry access goes through a domain `Store` interface (a `FileStore` impl today).

## Capabilities

| Node | Concern |
|---|---|
| [`mux/`](./mux/README.md) | the unit-agnostic pane abstraction — backend selection, placement, multiplexer detection |
| [`unit/`](./unit/registry/README.md) | the instance registry (`unit/registry`) + warm session lifecycle (`unit/lifecycle`) + runtime stop/restart/rebind and the read-only runtime view (`unit/runtime`) + the units mirrored into cynapse as participants (`unit/participants`) |
| [`service/`](./service/endpoint/README.md) | project services (ADR-0033) — the endpoint record, a service's durable address that outlives every owner (`service/endpoint`) + the fenced ownership lease: reserve, bind, release, handoff, and the generation check (`service/lease`) |
| [`mail/`](./mail/README.md) | durable inter-agent messaging — plain send/inbox/read/ack/delete (`mail/core`), thread correlation and bounded await/watch (`mail/wait`), hook injection and owner-mail surfacing / the pull side (`mail/surface`), waking the recipient on delivery / the push-side doorbell (`mail/doorbell`) |
| [`prompt-guard/`](./prompt-guard/README.md) | every ring into a peer's input box first waits out a human's unsent draft — typed around it once it sits idle, never typed over while it changes |
| [`agent/`](./agent/README.md) | resolve reusable agent definitions |
| [`attach/`](./attach/README.md) | the human's read-pane — an attention pointer to the hub's main pane |
| [`init/`](./init/README.md) | the onboarding front door — auto-detect the harness and register the surfacing hook (owns the per-harness installer) |
| [`admin/`](./admin/README.md) | hub-state maintenance (`admin migrate`) |
| [`metaphor-free/`](./metaphor-free/README.md) | the vocabulary-boundary guard — a mechanical check that fails when a banned fleet-persona term appears unsanctioned in the CLI, the plugin layer, or the plugin's project spec (enforces the metaphor-free charter above) |

> CR-2 (`cyberlegion-cli-realign`, ADR-0024) realigned this tree to command groups + one node per
> real architectural layer (`mux`); `identity`/`session` dissolved into `unit`, `surfacing`/`wake`
> dissolved into `mail`/`mux`/`init`, `attach`/`admin` are new. **CR-4 dissolved `dispatch/`
> entirely**: the result-slot (`prep`/`collect`/`Store.result`) is dropped — a caller composes
> `unit spawn` + `mail await` (channel) or a cold Task subagent that returns via Task-result — and the
> routing brain (warm-peer vs subagent vs run-inline) lives in the Legate plugin, not the CLI. See
> `.agents/plans/cyberlegion-cli-realign.migration-map.md` for the full scenario→target contract.

<!-- BEGIN generated: by-concept (project-spec/concept-index) -->

## By concept

> Generated from `concept:` frontmatter by `project-spec/concept-index` — do not edit by hand.

| Concept | Facets |
|---|---|
| `cyberlegion` | `admin/` (behavior) · `agent/` (behavior) · `attach/` (behavior) · `init/` (behavior) · `mail/` (index) · `mail/core/` (behavior) · `mail/doorbell/` (behavior) · `mail/surface/` (behavior) · `mail/wait/` (behavior) · `metaphor-free/` (behavior) · `mux/` (behavior) · `service/endpoint/` (behavior) · `service/lease/` (behavior) · `unit/lifecycle/` (behavior) · `unit/participants/` (behavior) · `unit/registry/` (behavior) · `unit/runtime/` (behavior) |

<!-- END generated: by-concept -->
