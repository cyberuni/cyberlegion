---
spec-type: behavioral
concept: routing
---

# dispatch — the Legate's routing brain

## What

`dispatch` is the Legate's routing brain: the judgment that turns one **dispatch intent** —
fulfill role `R` with brief `B`, expecting a verdict matching schema `V` — into exactly one of
three ways of getting that role fulfilled, and then relays the answer home. The three are
**channel** (spawn a warm peer that can converse and mail back over rounds), **subagent** (a
cold one-shot the caller's own harness runs, whose returned message is the verdict), and
**run-inline** (the caller does the work in its own session). The problem it solves is that the
`cyberlegion` CLI deliberately carries no routing judgment at all, so without this node a
dispatch intent has nobody to decide what shape it should take.

**Non-goals** — the CLI primitives themselves (`agent resolve`, `mux doctor`, `unit spawn`,
`mail await`, `unit nudge`, which belong to the sibling `cyberlegion` CLI project); auto-routing
inside the CLI (there is no `--backend auto`); switching strategy mid-flight once one is picked;
and structured validation of the returned result against schema `V`, which no shipped capability
performs today.

**Key terms** — **seat**: whether the Legate holds a live caller channel (*attended*) or not
(*headless*). **Multiplexer**: the terminal pane host `mux doctor` probes; with none, there is no
pane for a warm peer to live in. **Frame**: a caller waiting on a callee's return — a *framed*
callee reports by returning, a *bare* one by mail. **Decision request**: a question a unit escalated
up the relay for ratification, naming the action, the target, and — where the target is versioned —
the revision it asks about; a relayed decision is the answer to one. **Ownership chain**: the
owner-to-unit relationship, as against a *peer* relationship between two units neither of which
dispatched the other.

The **one realization** of the Legate role — resolving a dispatch intent (fulfill role `R` with
brief `B`, expect a verdict matching schema `V`) into exactly one of three strategies, whichever
surface it runs on. By default it is the **attended session** (loads `dispatch-governance`
in-session, holds the caller's channel); in the **headless fallback** it is the spawned `headless-legate`
agent, batching `needsInput` instead of asking live. Both loads run the identical procedure; this
node covers both, the same way SDD's `mission/conductor` node covers its in-session and automaton
realizations in one spec.

The `cyberlegion` CLI is deliberately dumb hands: it never auto-routes, never picks a backend, never
invokes a Task tool. All routing judgment lives in this node. When a strategy runs, it is **composed
from surviving CLI primitives** — `agent resolve` (read the def's tags), `mux doctor` (probe the
multiplexer), `unit spawn` + `mail await` (the channel path), `unit nudge` (the doorbell wake), and
the caller's **own** harness Task tool (the subagent path). There is no `dispatch` command group:
`dispatch prep`, `dispatch channel`, `dispatch collect`, the result file, and `Store.result` were all
dropped — the node composes the primitives directly.

This node also covers `subagent-backend-governance` — the concrete three-step procedure the
**subagent** strategy runs once picked: resolve the agent def → invoke the caller's own Task tool →
take the subagent's **Task-result** (its own final returned message) as the verdict. There is no
`prep`/`collect`, no result file, and no schema-validation step; it is a sub-procedure of this
behavior, not a separate capability.

It further covers `relay-governance` — the **report/ask contract** orthogonal to strategy choice:
once a result (or an unanswerable question) exists, how it gets home is keyed on the *reporting
agent's own lifecycle*, not on which strategy dispatched it. A framed callee (Task-spawned subagent,
or a peer a spawner awaits) returns `needsInput` up its frame; a **bare top-level / cron** session
with no frame pushes `mail send` to the standing owner and exits, and the report surfaces into the
human's next root session (the CLI's `surfacing` node). This is where the headless "batch needs-input
and relay" behavior lives now — `dispatch-governance` and `headless-legate` load it rather than
restating it. `relay-governance` states transport only; the standing owner identity, owner mail, and
surfacing are the sibling `cyberlegion` CLI's mechanism.

Mail that goes home this way is marked by whether the sender's work waits on it. A unit that holds
its work until the recipient answers (a question it cannot answer, a decision request, a pull
request it will not move without a reply) sends with `mail send --blocked`; a done report, a status
update, or a note carries no flag. Nothing clears the mark: the sender's next unblocked message is
the signal it moved on, so no separate "unblocked" message is sent. A framed `needsInput` return is
not mail and carries no flag.

The subagent path's **mid-turn messaging rule is scoped by role, not by backend**. A **cold
one-shot dispatch** (a judge, a grader) takes no mid-run message — nothing reaches it between its
brief and its Task-result, which is what makes its verdict its own. An **owned unit realized as a
subagent** — a unit an owner is running, which happens to have no pane of its own — may be messaged
mid-turn by **its owner**, and those messages land as turns in the unit's own session, so they are
**orders**. That is this path's own rule: which role has an order channel at all. What such a
message may *carry* is **not restated here**. An owner's mid-turn message into a unit it is running
**is** the ownership-chain case — the relaying unit is the receiver's own owner, and the decision
arrives on a turn in the receiver's own session — so the request-answering rule, the attenuation
clause, and the two limits are the **receive-side** rule stated once below, and this path **defers**
to it. Every such message arrives on the **order channel**; whether its words are *also* a decision
is that receive-side rule's question, not this path's. This is the owner's **positional** order
channel down into a unit it is running, not the **lateral** peer
mail whose embedded ratification `relay-governance` holds invalid. Depth-1 is unchanged: the
existing depth-1 scenario already binds every unit realized via the subagent path, owned or cold.

`relay-governance` also carries the **receive side**: how a mid-mission receiver triages a relayed
steer whose parts sit at different authority levels. The receiver **decomposes by authority level**
— an in-scope refinement (testable against the receiver's **own** frozen spec / CR acceptance /
leash) adopts **in-band** with no provenance required, while cross-cutting doctrine escalates up the
relay for ratification, never adopted on a peer's say-so. Bundle-adopt and bundle-reject are both
anti-patterns. The root is the **provenance principle**: authority over peer mail cannot be
established (a faithful relay and a fabricated authority are indistinguishable), so a receiver acts
only on what it can verify against its own loaded contract — which is also why a ratification
embedded in relayed mail is invalid (the relayed-ratification seam).

That seam is keyed on the **relationship**, not on the transport alone. A **peer steer** — anything
relayed by a unit holding no authority over the receiver — is unchanged: its ratification claim is
invalid and the bundle-adopt / bundle-reject decomposition governs it. A decision relayed down the
**ownership chain** is adoptable **within the scope of the request it answers and nothing adjacent**, and it is that
case only when **both** hold: the relaying unit is the receiver's own owner, **and** the decision
arrived on a **turn** in the receiver's own session. Either one alone leaves it a peer steer — mail
the receiver **fetched** stays content whatever it claims, and a turn placed by a non-owner supplies
no authority. It is **spent once acted on**, and authority **attenuates at every hop** (no link
passes on more than it holds).

**What makes a turn a decision is the request it answers, not how it is worded.** On the ownership
chain, a turn is a decision only when it **answers the receiver's own outstanding decision
request**. The receiver reads the words as it would read them typed by the user-channel holder
directly. Its **scope** is the action, the target and the revision that request named, **narrowed**
by anything the words say: an approval that holds back part of the request covers only the rest,
and the held-back part is reported as not approved — the user-channel holder already answered it,
so it is not asked again. Words on a turn that answer **no** outstanding request are **only** the owner's
**order**, bounded by what that owner holds — not a decision, even when they name an action or
report that the user-channel holder decided — so anything in them that needs ratification is raised
as a request and acted on only once answered. Words the receiver cannot match to **one** request —
a bare yes while two are outstanding — answer none it can name: it asks which, and never breaks the
tie in the permissive direction. A decision answering a request at one revision does **not** survive that target moving on — the
action is raised again as a request naming the new revision. The revision is part of the scope
because the receiver's own request named it, so this contract needs no revision concept of its own.

**The relayer sends the words, and records the rest on the thread.** Relaying a decision down the
chain, the owner sends the user-channel holder's words **as they were said**, dropping only the
words addressed to the relayer itself and adding nothing: no report *that* a decision was made, no
label naming where it was said, who relays it, or what it covers, and no next steps — the receiver
owns its own next steps. A one-word yes is a complete relay. A wrapper that reports a decision is a
claim: a receiver reads only the user-channel holder's words inside it, and never its labels. Where the words were said, the relaying
unit, and the scope go on the **work item's mail thread** as the audit record; the delivered text
carries none of them, and the receiver reads scope from its own request, never from that record or
from a label in the text — a record naming a wider scope than the request widens nothing. A relayer that cannot tell whether the words reach the whole of what was
asked sends the user-channel holder a decision request of its own and relays nothing until it is
answered.

**What answering a request buys, and what it does not — both halves hold.** Whether a turn answers
one of the receiver's **own** outstanding requests is **checkable in the moment** — the receiver
knows what it asked — so it **gates adoption**. It is **not a verification of truth**: a turn that
answers a request can still be fabricated or over-attenuated, and the receiver cannot tell the
difference from the turn alone. The thread record's value is **audit** — what a later reader checks
the relay against — never verification in the moment; and nothing in it **widens** the scope, which
stays capped by what the relaying unit itself holds.

Two limits are stated, not worked around. The rule is **not forgery-proof**: `unit nudge --message`
writes caller-controlled text into any addressable pane and records no caller identity, so position
is a structural fact about the Legion's shape rather than a proof. And a receiver **cannot detect**
a relay that passed on more than the relayer held — attenuation is sender-side discipline, not a
receiver-side check.

## Use Cases

**Fit:** partial

**Subject** — given an intent to fulfill a role with a brief, deciding whether that role runs as a
warm interactive peer (**channel**), a cold one-shot subagent (**subagent**), or inline in the
caller's own session (**run-inline**) — and executing that choice by composing the surviving
`cyberlegion` CLI primitives.

**Non-goals** — the CLI primitives themselves (`agent resolve`, `mux doctor`, `unit spawn`,
`mail await`, `unit nudge` — those are the sibling `cyberlegion` CLI project); auto-routing inside
the CLI (there is no `--backend auto` — the CLI never chooses on its own); a mid-flight strategy
switch once one is picked; structured verdict-schema validation of the result (deferred to a future
`mail --verdict-schema` capability, absent today).

| Behavior | Trigger | Outcome |
|---|---|---|
| **write the brief** | any dispatch intent reaches this node | brief `B` states the goal, a pass-or-fail done check, the proof, what is known, and the constraints, and leaves out the how ([0011](https://cyber-uni.github.io/decisions/0011-goals-and-done-checks-are-settled/)); a cause or method in the request goes under what is known as a hypothesis to test; with no pass-or-fail done check, the Legate asks for one (headless: `needsInput`) instead of inventing it |
| **resolve tags + environment** | any dispatch intent reaches this node | `agent resolve <R>` reads `warm`/`interactive`; `mux doctor` reads multiplexer presence |
| **resolve by definition path** | a dispatch intent carries an agent definition file path | `agent resolve --file <P>` replaces the by-name lookup, and a channel spawn passes `--agent-file <P>` instead of `--agent <R>` |
| **pick channel** | `warm` + `interactive` + a multiplexer is present | compose `unit spawn --agent R --brief-file B --at <placement>` then `mail await --thread <t>` — a warm peer that can converse and mail back over rounds |
| **pick run-inline (attended)** | `warm` + `interactive` + no multiplexer, in-session | returns a `run-inline` verdict; the caller does the work itself — no cold subagent substitute |
| **run-inline has no seat (headless)** | `warm` + `interactive` + no multiplexer, under `headless-legate` | the Legate cannot run the work itself; returns `needsInput` naming the role + brief for its own relay to resolve |
| **pick subagent** | `interactive` unset (`false`) — a cold, one-shot role (either `warm` value) | realized via `subagent-backend-governance`: resolve the def → caller's **own** Task tool → the Task-result is the verdict (no result file) |
| **reject an unroutable def** | `interactive` set but `warm` unset (`false`) | **fail loud** naming the def + the contradictory tags — an `interactive` role must be `warm`, a cold one-shot must not be `interactive`; never swept into **subagent**, never a `needsInput` (a malformed def is an author bug) |
| **choose the channel wake sub-mode** | channel was picked | bounded await (A-loop) by default; A-prime when a Claude-Code background task is observable; doorbell (B, `unit nudge` + `mail await`) only behind a **verified** mux; never a doorbell when mux is `none` |
| **fan out N briefs (headless only)** | `headless-legate` receives a batch of briefs | resolves and runs each independently; subagent dispatches may run concurrently, channel dispatches are capped by the environment's multiplexer |
| **retry a failed dispatch** | a dispatched unit failed, or its result did not pass its done check | a **fresh unit** is dispatched through strategy resolution again, its brief carrying the failure evidence under what is known (what was tried, the output or verdict that failed, the done check it missed); the failed unit's context is not reused, except by `unit clear` or `unit restart` when its state is costly to move, and then the brief and the report say why; a higher model tier only for producing work after two failures, never for judging or measuring it ([0013](https://cyber-uni.github.io/decisions/0013-model-choice-and-escalation/)) |
| **report the result uniformly** | any strategy completes | returns a `DispatchResult` (`strategy`, `id`, `verdict`, `result`, `needsInput`) the caller handles the same way regardless of strategy; `result` holds the unit's summary plus a pointer to the proof (PR URL, file path), not raw output |
| **cold one-shot takes no mid-run message** | a judge or grader is realized via the subagent path | nothing reaches it between brief and Task-result — its independence is the reason the ban holds here |
| **an owner may message its own unit mid-turn** | an owned unit is realized as a subagent and its owner needs to change its course | the owner's mid-turn message lands as a turn in the unit's session and is an **order**; a non-owner acquires no such channel |
| **authority attenuates across the hop** | a mid-turn message from the owner carries a decision of the user-channel holder | the mid-turn path adds no rule of its own here — it is the ownership-chain case, so `relay-governance`'s request-answering rule, attenuation, and limits govern it; the owner passes on no more than it holds |
| **the `subagent \| channel` seam** | a dependent (e.g. SDD) needs a role fulfilled | the dependent states intent only (role, brief, verdict schema) — never pins a literal command name — and this node decides the mechanism |
| **relay by lifecycle** (`relay-governance`) | a headless agent has a result or an unanswerable question | framed callee → return `needsInput`; bare top-level/cron → `mail send` to the standing owner + exit; owner report surfaces to the human, read is a deliberate `mail ack --owner` |
| **decompose a received steer** (`relay-governance`) | a relayed steer reaches a mid-mission receiver | split by authority level: in-scope refinement (verifiable against the receiver's own frozen spec/leash) adopts in-band; cross-cutting doctrine escalates for ratification; never bundle-adopt or bundle-reject |
| **relay a decision down the chain** (`relay-governance`) | an owner holds the user-channel holder's answer to a decision request a unit it dispatched raised | sends the words as they were said — no report that a decision was made, no where / relayer / scope labels, no next steps; records where they were said, the relaying unit, and the scope on the work item's mail thread; unsure the words cover the whole request → asks the user-channel holder first and relays nothing until answered |
| **adopt an ownership-chain decision** (`relay-governance`) | a turn from the receiver's **own owner** in its own session that **answers the receiver's own outstanding decision request** | adoptable within the action, target and revision that request named, narrowed by the words (a held-back part reported as not approved, never re-asked) and nothing adjacent; spent once acted on; dies when the target moves past the named revision; attenuates at every hop; a turn answering no request is the owner's order, not a decision; fetched mail or a turn from a non-owner drops to peer-steer triage |
| **answering a request gates, and audits — it does not verify** (`relay-governance`) | a receiver weighs whether a turn is a decision | whether it answers one of the receiver's own requests is checkable in the moment, so it gates adoption; truth is not checkable, so an answering turn may still be fabricated or over-attenuated and the thread record buys **audit** after the fact, never verification in the moment |
| **one home for the relayed-decision rule** | a reader loads either skill covering this node | `relay-governance` states the request-answering rule, attenuation, spent-once, and both limits **once**; `subagent-backend-governance` references that statement instead of restating it |

## Control Flow

One dispatch intent makes one pass through the graph below; a retry is a new pass (sub-graph 9).
It is drawn as nine sub-graphs
because the decision logic genuinely differs between them; every `## Use Cases` row names the
sub-graph it enters, and several rows share one (many-to-one). Sub-graphs 4 and 6 are the two
contracts this node also covers — `subagent-backend-governance`'s mid-turn rule and
`relay-governance`'s receive side — and 4 hands off to 6 rather than deciding for itself.

### 1 — Strategy resolution

*Entered by:* write the brief · resolve tags + environment · pick channel · pick run-inline (attended) ·
run-inline has no seat (headless) · pick subagent · reject an unroutable def ·
the `subagent | channel` seam

```mermaid
graph TD
  INTENT[dispatch intent: role R, brief B, verdict schema V] --> PROBE{probe both, decide neither}
  INTENT --> BRIEF[brief B: goal, done check, proof, known, constraints; no how]
  BRIEF -->|the request names a cause or method| HYP[recorded under known as a hypothesis to test, not an order]
  BRIEF -->|no done check that can pass or fail| NOCHECK[ask for one, or needsInput headless; never invent one]
  PROBE -->|agent resolve R| TAGS[warm and interactive tags]
  PROBE -->|mux doctor| ENV[multiplexer: verified / none / unknown]
  TAGS --> PICK{pick exactly one strategy}
  ENV --> PICK
  PICK -->|interactive true, warm false| FAILLOUD[fail loud: contradictory def]
  PICK -->|interactive false| SUB[subagent]
  PICK -->|warm and interactive, multiplexer present| CHAN[channel]
  PICK -->|warm and interactive, no multiplexer, attended| INLINE[run-inline]
  PICK -->|warm and interactive, no multiplexer, headless| NOSEAT[needsInput: no seat to run it]
  CHAN --> EXEC[execute the one picked strategy]
  SUB --> EXEC
  INLINE --> EXEC
  EXEC -->|the picked strategy fails| TERMINAL[its own terminal outcome, never a second strategy]
  EXEC --> RESULT[DispatchResult]
  TERMINAL --> RESULT
  NOSEAT --> RESULT
```

The five `PICK` branch edges are exhausted **as a set** by one `@trigger` Scenario Outline, which
is why the map binds them as one row; each branch's own downstream behavior then carries its own
scenario. The `subagent | channel` seam is not a separate edge — it is the claim that `PICK` is
where the mechanism is chosen at all, which the same outline and the `CLI never auto-routes`
scenario hold between them.

### 2 — Channel wake sub-mode

*Entered by:* pick channel · choose the channel wake sub-mode

```mermaid
graph TD
  CHAN[channel picked] --> WAKE{read the environment}
  WAKE -->|portable default, mux unknown or unverified| BOUND[bounded await, A-loop]
  WAKE -->|Claude Code background task observable| APRIME[A-prime]
  WAKE -->|verified multiplexer reporting tmux or herdr| DOOR[doorbell: unit nudge then mail await]
  WAKE -->|multiplexer reports none| BOUND
  BOUND --> REARM[re-arm mail await on a waiting outcome]
```

### 3 — Subagent realization

*Entered by:* pick subagent

```mermaid
graph TD
  SUB[subagent picked] --> RESOLVE[agent resolve R: model, effort, instructions]
  RESOLVE --> INSTR[build the subagent instruction from the resolved def plus the brief]
  INSTR --> TASK[invoke the calling harness's own Task tool]
  TASK --> VERDICT[the Task-result is the verdict]
  VERDICT --> NOFILE[no dispatch prep, no dispatch collect, no result file, no schema check]
  TASK --> DEPTH{the dispatched unit wants to dispatch further}
  DEPTH -->|capped at one hop| NODEEPER[no caller-to-subagent-to-subagent chain]
```

### 4 — Mid-turn messaging into a unit realized as a subagent

*Entered by:* cold one-shot takes no mid-run message · an owner may message its own unit mid-turn ·
authority attenuates across the hop

```mermaid
graph TD
  INFLIGHT[a subagent dispatch is in flight] --> WHO{read the receiving unit's role, then the sender}
  WHO -->|cold one-shot, any sender| BANNED[not permitted: nothing reaches it between brief and Task-result]
  WHO -->|owned unit, sender is its own owner| ORDER[lands as a turn in the unit's own session: an order]
  WHO -->|owned unit, sender is a third party| NOTORDER[not an order: a non-owner acquires no channel]
  ORDER --> ATTEN[act only within what the owner itself holds]
  ORDER --> DEFER[carries words of the user-channel holder: defer to the receive-side rule in sub-graph 6]
```

### 5 — Relay by lifecycle

*Entered by:* relay by lifecycle

```mermaid
graph TD
  HAVE[a result, or a question it cannot answer] --> LIFE{read the reporting agent's own lifecycle}
  LIFE -->|Task-spawned subagent with a caller frame| UPFRAME[return needsInput up the frame]
  LIFE -->|spawned peer a spawner awaits on a thread| THREAD[return or reply on the thread]
  LIFE -->|bare top-level or cron, no frame| OWNER{resolve the standing owner}
  OWNER -->|report-to, CYBERLEGION_OWNER, or the hub's standing record| SEND[mail send to the owner, then exit]
  OWNER -->|none resolves| LOUD[exit nonzero naming the missing owner and the fix]
  SEND --> SURFACE[surfaces each turn in the human's next root session until mail ack --owner]
  THREAD --> MARK{does the sender's work wait on the answer?}
  SEND --> MARK
  MARK -->|yes| BLOCKED[mail send --blocked]
  MARK -->|no| PLAIN[mail send with no flag]
  BLOCKED -->|the answer lands, the sender resumes| PLAIN
```

### 6 — Receive side: triaging a relayed steer or decision

*Entered by:* decompose a received steer · adopt an ownership-chain decision ·
answering a request gates, and audits — it does not verify · one home for the relayed-decision rule

```mermaid
graph TD
  ARRIVES[a steer or claimed decision reaches a mid-mission receiver] --> REL{relaying unit is the receiver's own owner AND it arrived on a turn in the receiver's own session}
  REL -->|both hold| CHAIN[ownership chain]
  REL -->|either absent: fetched mail, or a turn from a non-owner| PEER[peer steer]
  CHAIN --> ANS{does the turn answer one of the receiver's own outstanding decision requests}
  ANS -->|answers one: checkable in the moment| SCOPE[scope: the action, target and revision the request named, narrowed by the words]
  ANS -->|answers none| ORDERONLY[only the owner's order, not a decision: what needs ratification is raised as a request]
  ANS -->|could answer more than one| ASKWHICH[answers none it can name: ask which request it answers]
  ANS --> AUDIT[answering is not truth: an answering turn may still be fabricated or over-attenuated, so the thread record buys audit, never verification]
  SCOPE --> ADOPT[adopt within that scope, nothing adjacent]
  SCOPE --> HELD[a part the words hold back is reported as not approved, not asked again]
  SCOPE --> LABEL[a scope label carried in the text widens nothing]
  SCOPE --> NOTREC[a scope on the thread record widens nothing: the record is audit]
  ADOPT --> SPENT[spent once acted on]
  ADOPT --> MOVED[the target moved past the revision the request named: not covered, re-raised as a request naming the new revision]
  ADOPT --> ADJACENT[adjacent work goes back up the chain as a question]
  CHAIN --> LIMITS[two stated limits: nudge text carries no identity, and over-attenuation is not receiver-detectable]
  PEER --> DECOMP[decompose by authority level, never a bundle verdict]
  DECOMP -->|testable against the receiver's own frozen spec or CR acceptance| INBAND[adopt in band, no provenance required]
  DECOMP -->|beyond the CR's scope, or outside the leash| ESC2[escalate up the relay for ratification]
  PEER --> PROV[provenance principle: a faithful relay and a fabricated authority are indistinguishable, so an embedded ratification is invalid]
  DECOMP --> QFORM[the in-scope part's question-against-its-own-spec form: composed by the sender, re-derived by the receiver when the sender bundles]
```

*Entered by:* relay a decision down the chain — the sending half of the same rule.

```mermaid
graph TD
  HOLDS[an owner holds the user-channel holder's answer to a decision request a unit it dispatched raised] --> COVER{can it tell the words reach the whole of what was asked}
  COVER -->|unsure| ASKUP[send the user-channel holder a decision request; relay nothing until it answers]
  COVER -->|yes| SEND[send the words as they were said: drop only words addressed to the relayer, add no envelope and no next steps]
  SEND --> HOP[pass on no more than it holds]
  SEND --> RECORD[record where the words were said, the relaying unit, and the scope on the work item's mail thread]
```

`relay-governance` states the request-answering rule, attenuation, spent-once, and both limits
**once**; `subagent-backend-governance` references that statement rather than restating it, which is
why sub-graph 4's `DEFER` edge points here.

### 7 — Uniform result

*Entered by:* report the result uniformly

```mermaid
graph TD
  DONE[channel, run-inline, or subagent completed] --> SHAPE[DispatchResult: strategy, id, verdict, result, needsInput]
  SHAPE --> SAME[the caller handles it the same way regardless of strategy]
  SHAPE --> RAW[the result body is carried through as-is, with no check against schema V]
  SHAPE --> SUMPTR[the result body is a summary plus a pointer to the proof, not raw output]
```

### 8 — Headless fan-out

*Entered by:* fan out N briefs (headless only)

```mermaid
graph TD
  BATCH[headless-legate receives a batch of briefs] --> EACH[resolve each brief on its own tags and a fresh mux doctor probe]
  EACH --> SCHED{schedule the dispatches}
  SCHED -->|subagent| CONC[may run concurrently]
  SCHED -->|channel| CAP[capped by what the multiplexer can host]
  CONC --> COLLECT[batch every callee's needsInput into one returned packet, never ask a human live]
  CAP --> COLLECT
  EACH --> NONEST[a dispatched unit needing to dispatch re-enters this flow in its own context: no nested Legate]
```

### 9 — Retry

*Entered by:* retry a failed dispatch

```mermaid
graph TD
  FAILED[a dispatched unit failed, or its result did not pass its done check] --> COSTLY{is the failed unit's state costly to move}
  COSTLY -->|no| FRESH[dispatch a fresh unit through sub-graph 1; its brief carries what was tried, the output or verdict that failed, and the done check it missed]
  COSTLY -->|yes: a long build, a large context the retry needs| REUSE[unit clear or unit restart the same unit; the brief and the report say why]
  FRESH --> TIER{what does the unit do}
  TIER -->|produces work, two attempts failed| UP[may run on a higher model tier]
  TIER -->|judges or measures work| SAME_TIER[runs on the same tier]
```

## Scenario map

Every row is one **(path class, edge)** pair from `## Control Flow`, bound to exactly one
scenario in `dispatch.feature`; every scenario in that suite has exactly one row. A repeated
edge carries a different path class, and a `Path` reading *any* is a convergence claim — the
outcome does not depend on how the edge was reached.

### write the brief

| Edge | Path (Given) | Scenario |
|---|---|---|
| `INTENT → BRIEF` | any dispatch intent | `the brief states five parts and leaves out the how` |
| `BRIEF → HYP` | a request naming a cause and a method | `a cause or method in the request reaches the unit as a hypothesis, not an order` |
| `BRIEF → NOCHECK` | a request with no done check that can pass or fail | `a request with no pass-or-fail done check is not dispatched on an invented one` |

### resolve tags + environment

| Edge | Path (Given) | Scenario |
|---|---|---|
| `INTENT → PROBE` | any dispatch intent | `the Legate probes both the agent def and the environment before deciding` |
| `INTENT → PROBE` (by path) | a dispatch intent carries an agent definition path | `a dispatch intent carrying an agent definition path resolves and spawns by that file` |
| `PICK → {channel, run-inline, subagent, needsInput}` | each warm / interactive / mux / seat combination in turn | `the resolved tags, multiplexer, and seat select exactly one strategy` |
| `PICK` (who owns the choice) | the routing choice is attributed | `the CLI never auto-routes` |

### reject an unroutable def

| Edge | Path (Given) | Scenario |
|---|---|---|
| `PICK → FAILLOUD` | warm false with interactive true | `a non-warm interactive def is unroutable and fails loud` |

### pick run-inline (attended)

| Edge | Path (Given) | Scenario |
|---|---|---|
| `PICK → INLINE` | warm and interactive, no multiplexer, attended seat | `run-inline delegates nothing — the caller does the work in-session` |

### pick channel, and choose the wake sub-mode

| Edge | Path (Given) | Scenario |
|---|---|---|
| `CHAN → WAKE` | each environment in turn | `once channel is picked, the environment selects the wake sub-mode` |
| `WAKE → DOOR` | mux doctor reports a verified multiplexer that is not none | `the doorbell path rings the peer's pane then awaits, only behind a verified mux` |
| `WAKE → BOUND` | mux doctor reports the multiplexer is none | `never ring a doorbell when there is no pane to ring` |

### pick subagent

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SUB → RESOLVE → INSTR → TASK` | subagent picked for a named role | `the subagent path is realized by the caller's own Task tool` |
| `TASK → VERDICT → NOFILE` | the dispatch is collecting its verdict | `the retired prep/collect/result-file path is gone` |
| `TASK → DEPTH → NODEEPER` | a unit that is itself realized via the subagent path | `a cold subagent does not itself dispatch another cold subagent` |

### exactly one strategy, start to finish

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SUB → EXEC` | subagent was the picked strategy | `exactly one strategy's primitives run, never a second` |
| `EXEC → TERMINAL` | the picked strategy failed | `no mid-flight strategy switch` |

### cold one-shot takes no mid-run message

| Edge | Path (Given) | Scenario |
|---|---|---|
| `WHO → BANNED` | a judge realized via the subagent path, whose worth is its independence | `a cold one-shot dispatch takes no mid-run message` |

### an owner may message its own unit mid-turn

| Edge | Path (Given) | Scenario |
|---|---|---|
| `INFLIGHT → WHO → {BANNED, ORDER, NOTORDER}` | each role and sender pair in turn | `the role and the sender decide whether a mid-turn message is an order` |
| `WHO → ORDER` | an owned unit with no pane of its own, messaged by its owner | `an owner may message mid-turn the unit it is running as a subagent` |

### authority attenuates across the hop

| Edge | Path (Given) | Scenario |
|---|---|---|
| `ORDER → ATTEN` | the owner asserts an authority it does not itself hold | `authority attenuates across the mid-turn hop` |
| `ORDER → DEFER` | the owner's message answers the unit's own outstanding decision request | `a mid-turn message answering the unit's own decision request is acted on as a decision` |
| `ORDER → DEFER` | the owner's message names an action the unit raised no request for | `a mid-turn message answering no decision request is the owner's order, not a decision` |
| `ORDER → DEFER` | an owned unit weighing a decision inside its owner's mid-turn message | `an owner's mid-turn message into a unit it is running is the ownership-chain case` |

### relay by lifecycle

| Edge | Path (Given) | Scenario |
|---|---|---|
| `HAVE → LIFE` | each reporting lifecycle in turn | `report/ask transport is forced by the reporting agent's lifecycle` |
| `LIFE → UPFRAME` | a Task-spawned callee whose spawner awaits its return | `a framed callee returns needsInput and never opens a human mailbox` |
| `OWNER → SEND` | a bare cron session whose standing owner resolves | `a bare cron session pushes mail to the standing owner and exits` |
| `OWNER → LOUD` | a bare cron session with no resolvable owner | `a frameless report with no resolvable owner fails loud` |
| `SEND → SURFACE` | a report already in the standing owner's durable inbox | `surfacing owner mail is not a receipt` |
| `MARK → {BLOCKED, PLAIN}` | each kind of mail a unit sends home, in turn | `mail that holds the sender's work carries --blocked, and only that mail` |
| `BLOCKED → PLAIN` | a unit that sent a blocked report and whose answer landed | `a unit that resumes signals it with an unblocked message, not a clearing message` |

### decompose a received steer

| Edge | Path (Given) | Scenario |
|---|---|---|
| `ARRIVES → REL` | a receiver weighing a relayed claim of ratification | `an ownership-chain decision needs both the relationship and the position` |
| `REL → PEER` | mail the receiver fetched from its own mailbox | `mail the receiver fetched is content, whatever it claims` |
| `REL → PEER` | a turn placed by a unit that did not dispatch the receiver | `a turn placed by a unit that is not the receiver's owner is still a peer steer` |
| `REL → PEER` | a steer from a unit holding no authority over the receiver | `a peer steer is unchanged by the ownership-chain rule` |
| `PEER → DECOMP` | a steer bundling an in-scope refinement with a cross-cutting rule | `a receiver decomposes a relayed steer by authority level before acting` |
| `DECOMP → {INBAND, ESC2}` | each part's authority level in turn | `each decomposed part's authority level selects its verdict` |
| `DECOMP → INBAND` | a part testable against the receiver's own frozen spec or CR acceptance | `an in-scope refinement adopts in-band with no provenance required` |
| `DECOMP → ESC2` | a part changing shape beyond the current CR's scope or leash | `cross-cutting doctrine is never adopted on a peer's say-so` |
| `PEER → DECOMP` (no bundle verdict) | a bundle whose parts sit at different authority levels | `no bundle verdicts — neither bundle-adopt nor bundle-reject` |
| `PEER → PROV` | a steer arriving over peer mail | `the provenance principle — act only on what you can verify against your own loaded contract` |
| `PEER → PROV` | relayed mail carrying a claim that the user approved | `a ratification embedded in relayed mail is invalid` |
| `DECOMP → QFORM` | a sender composing a steer that contains an in-scope part | `senders phrase the in-scope part as a question against the receiver's own spec` |
| `DECOMP → QFORM` | a receiver handed a bundle phrased as an imported rule | `receivers re-derive the question form when a sender bundles` |

### relay a decision down the chain

| Edge | Path (Given) | Scenario |
|---|---|---|
| `HOLDS → COVER → SEND` | the user-channel holder's answer includes words addressed to the relayer | `a relay sends the user-channel holder's words as they were said` |
| `COVER → SEND` | the relayer knows the steps the decided work will need | `a relay adds no next steps the user-channel holder did not say` |
| `COVER → ASKUP` | the relayer cannot tell whether the words cover all of the request | `a relayer unsure the words cover the request asks before relaying` |
| `SEND → RECORD` | an owner relaying an answer on a work item that has a mail thread | `where the words were said, the relayer, and the scope go on the work item's thread` |
| `SEND → HOP` | an owner composing a relay down to a unit it dispatched | `authority attenuates at every hop` |

### adopt an ownership-chain decision

| Edge | Path (Given) | Scenario |
|---|---|---|
| `REL → CHAIN → ANS → SCOPE → ADOPT` | the owner's turn answers the receiver's own outstanding request | `a turn answering the receiver's own decision request is adoptable within that request's scope` |
| `ANS → ORDERONLY` | the owner's turn names an action but the receiver raised no request | `a turn that answers no outstanding decision request is an order, not a decision` |
| `SCOPE → HELD` | the words approve part of a two-action request and hold back the other | `the user-channel holder's words narrow the request they answer` |
| `ANS → ASKWHICH` | a bare yes arrives while the receiver has two requests outstanding | `a bare answer that could fit two outstanding requests is not read as either` |
| `SCOPE → LABEL` | the relayed text carries a scope label wider than the request | `a scope label in the relayed text widens nothing` |
| `SCOPE → NOTREC` | the work item's thread record names a scope wider than the request | `a scope on the thread record widens nothing` |
| `ADOPT → MOVED` | the request named a revision and the target has since moved past it | `a decision does not survive its target moving past the revision its request named` |
| `ADOPT → SPENT` | the receiver has already acted within the decision's scope | `a relayed decision is spent once acted on` |
| `ADOPT → ADJACENT` | the receiver finds work inside the scope that the decision does not name | `adjacent work found while acting on a scoped decision goes back up as a question` |

### answering a request gates, and audits — it does not verify

| Edge | Path (Given) | Scenario |
|---|---|---|
| `ANS → AUDIT` | the receiver weighs whether an answering turn is true | `answering a request is not a verification of the decision's truth` |

### the two stated limits

| Edge | Path (Given) | Scenario |
|---|---|---|
| `CHAIN → LIMITS` | unit nudge --message writes caller-controlled text and records no identity | `the ownership chain is a structural fact, not a proof of identity` |
| `CHAIN → LIMITS` | a relay that passed on more authority than the relaying unit held | `over-attenuation is not receiver-detectable` |

### one home for the relayed-decision rule

| Edge | Path (Given) | Scenario |
|---|---|---|
| `DEFER → sub-graph 6` | a reader loads either skill covering this node | `the relayed-decision rule has one home and is referenced, not restated` |

### report the result uniformly

| Edge | Path (Given) | Scenario |
|---|---|---|
| `DONE → SHAPE → SAME` | any of channel, run-inline, or subagent completed | `every strategy returns the same DispatchResult shape` |
| `SHAPE → RAW` | the caller supplied a verdict schema V | `the result is carried through unvalidated today` |
| `SHAPE → SUMPTR` | a unit that finished work with a proof to point at | `a dispatched unit's result comes back as a summary plus a pointer` |

### retry a failed dispatch

| Edge | Path (Given) | Scenario |
|---|---|---|
| `COSTLY → FRESH` | a unit whose result did not pass its done check, with no costly state | `a retry is a fresh unit whose brief carries the failure evidence` |
| `COSTLY → REUSE` | a failed unit holding a long build the retry needs | `a retry reuses the failed unit only for costly state, and says why` |
| `TIER → UP` | a unit producing work that failed twice | `a producing unit may escalate its tier after two failures` |
| `TIER → SAME_TIER` | a judging unit that failed twice | `a judging unit's retry never escalates its tier` |

### fan out N briefs (headless only)

| Edge | Path (Given) | Scenario |
|---|---|---|
| `BATCH → EACH` | the headless Legate receives a batch of three briefs | `the headless Legate resolves each brief's strategy independently` |
| `EACH → SCHED → {CONC, CAP}` | a batch mixing channel and subagent dispatches | `fan-out concurrency respects the multiplexer's pane capacity` |
| `{CONC, CAP} → COLLECT` | N briefs already fanned out | `the headless Legate batches every callee's needsInput into one return` |
| `EACH → NONEST` | a dispatched unit that itself needs to dispatch further | `the Legate does not spawn another Legate` |
