---
spec-type: behavioral
concept: [cyberlegion]
---

# agent — resolve reusable agent definitions

## What

`agent` reads one agent definition — a Markdown file with a frontmatter block on top — and turns
it into something a caller can act on: a typed record of its tags and instructions, or the shell
command that launches a harness session carrying them. Callers are routing layers and the
`unit spawn` verb; a person reaches it through `agent list`, `show`, `resolve`, and `path` to look at
a def before anything is launched. The problem it solves is that a def is plain text, while every
harness wants its model, effort, and system prompt spelled its own way on its own command line —
and one harness, cursor, has no command-line place for a system prompt when the `grok` executable
does not resolve, so its def's instructions are then handed back for the brief instead. When the
executable resolves, that cursor tag is the grok launch, and the instructions go on `--rules`.

**Non-goals** — deciding *how* a def should run (warm peer, inline, or cold subagent); launching
anything (the launch command is a string, never executed here); building a cold subagent's
instruction; and finding defs by any plugin's directory convention.

**Key terms** — **def**: one agent-definition `.md` file. **Frontmatter**: the `---`-fenced block
of `key: value` tags at the top of a def; the text after it is the def's **instructions**.
**Routing tags**: `harness`, `warm`, and `interactive`, which only cyberlegion reads. **Harness**:
the agent CLI a session runs in (`claude`, `cursor`, `codex`, and `grok` when the `grok` executable
resolves on PATH). **Effort control**: the harness's own way of setting reasoning effort, which
differs per harness. **Instruction channel**: the harness's own way of taking a def's instructions —
a flag on claude, a config override on codex, `--rules` on grok, and, only when the `grok`
executable does not resolve, none on cursor, whose instructions then travel in the brief.

Resolve a universal agent-definition `.md` file (YAML frontmatter + Markdown body, as used under
`.agents/agents/*.md` and `plugins/*/agents/*.md`) into a machine payload or a channel launch command.
`model`/`description`/`effort` are the ordinary agent-def tags; `harness`/`warm`/`interactive` are
cyberlegion-only routing tags a future gateway (`legion-gateway-legate`, CR-5) reads to choose
between a warm peer, an inline run, and a cold subagent. Resolving a def reads a **file only** — no
knowledge of plugin namespacing, SDD, or the def's author; a plugin-scoped def is passed in by
explicit `--agent-file <path>`, never resolved by convention. Authored in `legion-agentdef` (CR-4b).

## Use Cases

**Subject** — turning one named `.md` def into the concrete thing a caller does with it, and the CLI
surface that inspects a def before that:

- **Resolve by name under the project convention** — `agent resolve <name>` (and the internal
  `resolveAgentDef`) searches `.agents/agents/<name>.md` under the project root — the nearest folder
  holding `.git` above the folder resolution starts from, else that folder itself. Resolution starts
  from the caller's working directory unless the caller names another: a standing owner's home is
  resolved from the home (`unit/registry`, `mail/doorbell`). It parses the leading
  `---`-delimited frontmatter block, and treats everything after it as the def's `instructions`
  body verbatim.
- **Resolve an exact file, bypassing name search entirely** — `agent resolve --file <path>` (and
  `unit spawn --agent-file <path>`, or `resolveAgentDef({ file })`) reads that path directly. This
  is the only way a plugin-scoped def (`plugins/<plugin>/agents/*.md`) is ever resolved —
  cyberlegion never walks a plugin's own directory convention itself.
- **Frontmatter tags parse into typed fields** — `name`, `description`, `model`, `effort` (ordinary
  agent-def tags) and `harness` (`claude`, `cursor`, `codex`, and `grok` when the `grok` executable
  resolves on PATH), `warm`, `interactive` (cyberlegion-only routing tags, booleans) are each read
  off the top-level frontmatter block. A `harness` outside the names this machine accepts throws,
  naming the value and the valid set — a typo has no binary to launch. A folded
  `>` or literal `|` block scalar is supported. A tag the def omits resolves to `undefined` — `warm`
  and `interactive` included, so a def opts in to either explicitly — rather than raising an error or
  taking a guessed default; only a wholly unresolvable name/file, or an unknown `harness`, raises.
- **A def missing `model` is not an error** — resolution still succeeds; the model field is absent
  and a launch/realize step applies its own harness default rather than the resolver inventing one.
- **realizeLaunch turns a def into a CHANNEL launch invocation** — applies the def's `model` +
  `instructions` (and any `harness`) into the harness's own launch command (`claude`/`cursor-agent`/`grok`/
  `codex`), for the warm-peer / channel family. An explicit `model`/`effort`/`harness` override (passed
  by the caller) wins over the def's own tags, which win over the harness default (`claude`). A def's
  `effort` travels through each harness's own effort control, since no two spell it alike: `claude
  --effort <level>`; codex's config override `-c model_reasoning_effort="<level>"` (it has no
  dedicated flag); grok's `--effort <level>` (and `--model` beside it); cursor's flat model id,
  `--model '<model>-<level>'`, and only when the `grok` executable does not resolve. When it does,
  a cursor def is the grok launch. Cursor, on a machine where it does not, has no effort flag,
  and the `<model>[effort=<level>]` bracket parameter its `--help` documents is refused as an unknown
  model by cursor-agent 2026.09.26 (#72); `cursor-agent models` lists effort baked into flat ids
  (`claude-opus-5-high`) instead. So a cursor def with a `model` and an `effort` launches the listed
  id `<model>-<level>`, or the model as it is when its own id already ends `-<level>` and is listed;
  realizeLaunch reads the listing through a caller-supplied lister, consulted only for a cursor launch
  carrying both, and never probes cursor itself. When no such id is listed (or the listing failed and
  came back empty) it **launches the model without the effort** and names the dropped level in
  `effortNotApplied`; it never emits the bracket form. Cursor has no effort control apart from the
  model, and none that names no model: checked live
  against cursor-agent 2026.09.26 (#63), `auto[effort=high]` and the local config's default id
  `default[effort=high]` are both refused as unknown models. So a cursor def with an `effort` but no
  `model` **launches at the harness default without the effort** and says so: the realized launch
  carries no effort (`effort` absent) and names the dropped level in `effortNotApplied`, for the
  caller to warn about and report. It never throws — cursor always has a default model to launch. A def with no
  `effort` carries no effort control at all; the harness default applies. A def's `instructions`
  body likewise travels through each harness's own instruction channel, since only claude has an
  append-to-system-prompt flag: `claude --append-system-prompt '<body>'`; grok's `--rules '<body>'`;
  codex's config override
  `-c developer_instructions="<body>"` (no dedicated flag; the value is a TOML basic string, so a
  multi-line body or one carrying quotes and backslashes arrives intact, and it adds to codex's own
  base instructions rather than replacing them). When the `grok` executable does not resolve,
  cursor's CLI has **no** instruction channel — no flag, no config override — so for cursor the
  realized launch carries no instruction argument and instead **hands the body to the brief** (a
  returned `briefInstructions` field), which `unit spawn` writes in front of the task under its own
  heading (`unit/lifecycle`). That demotes the instructions from a system prompt to the peer's first
  user turn; the heading makes the demotion visible rather than silent. When the executable resolves,
  cursor is the grok launch and the body is `--rules`, never a brief hand-off. Claude, codex, and
  grok never hand instructions to the brief, and a
  def whose body is empty carries no instruction argument and hands nothing to the brief on any
  harness. This realizes
  the **channel** (warm-peer) launch only; a caller composing a cold Task subagent builds that
  instruction itself from the `resolve` payload (there is no CLI subagent-instruction realizer — the
  result-slot and its instruction builder were dropped in CR-4).
- **agent list / show / resolve / path** — `list` enumerates every resolvable def under
  `.agents/agents/` (name/model/harness rows, a definitive empty state); `show` prints the resolved
  model/effort/harness/warm/interactive plus the instructions body, truncated unless `--full`;
  `resolve` emits the full machine `AgentDef` payload (TOON default, full JSON under
  `--format json`) for a routing caller to compose a launch/spawn from; `path` prints just the
  resolved file path. A bad name/file fails loud (nonzero exit, structured stderr error) rather than
  falling back to a default def, and so does `list` when any def it finds carries an unknown
  `harness`.

**Non-goals** — the gateway/Legate routing brain that decides warm-peer vs run-inline vs subagent
from a def's `warm`/`interactive` tags and mux availability (`legion-gateway-legate`, CR-5); actually
spawning anything (`realizeLaunch` is a pure builder — it returns a launch command, plus a
`briefInstructions` string for cursor, and the CLI never invokes a Task tool or opens a session
itself); building the cold-subagent instruction (a caller composes that from the
`resolve` payload — the CLI has no subagent-instruction realizer since CR-4); plugin/SDD def
discovery conventions (an upward dependency cyberlegion never takes on).

Every scenario in [`agent.feature`](./agent.feature) maps to one of these behaviors:

| Behavior | What it covers |
|---|---|
| **resolve by name** | `.agents/agents/<name>.md` lookup; body becomes instructions |
| **resolve an exact file** | `agent resolve --file` / `unit spawn --agent-file` / `file` bypasses name search; plugin-scoped defs |
| **frontmatter tags parse into typed fields** | model/effort/harness/warm/interactive; folded block scalar; missing tags stay undefined |
| **a def missing model is not an error** | resolution succeeds; harness default applies later |
| **realizeLaunch** | per-harness channel launch command; explicit override precedence; per-harness effort control; cursor's effort-not-applied launch with no model only when the grok executable does not resolve; grok's `--effort` and `--rules`, which a cursor tag uses when the executable resolves |
| **agent list / show / resolve / path** | empty state; truncation + `--full`; JSON payload; bad-name fail-loud |

## Control Flow

A call makes one pass through one of four sub-graphs. Every `## Use Cases` row names the sub-graph
it enters, and several rows share one. Sub-graph 1 locates the file and hands it to 2, which parses
it; 3 consumes the parsed def; 4 is the CLI surface, which runs 1 and 2 and then prints.

### 1 — Locate the def file

*Entered by:* resolve by name · resolve an exact file

```mermaid
graph TD
  INPUT{resolveAgentDef input} -->|file given| FILE{file exists?}
  INPUT -->|name given, no file| SEARCH{name.md under a search root?}
  INPUT -->|neither| NEITHER[throw: needs --agent or --agent-file]
  FILE -->|yes| READ[read that exact path, no name search]
  FILE -->|no| NOFILE[throw: file does not exist]
  SEARCH -->|first root that has it| READ
  SEARCH -->|no root has it| NOTFOUND[throw naming the missing name]
  READ --> PARSE[parse the def: sub-graph 2]
```

A given `file` wins over a given `name`: name search never runs once a file is named. Extra search
roots are checked ahead of `.agents/agents/`.

### 2 — Parse the frontmatter into typed fields

*Entered by:* frontmatter tags parse into typed fields · a def missing model is not an error

```mermaid
graph TD
  PARSE{leading --- block?} -->|yes| TAG{each top-level tag}
  PARSE -->|no| WHOLE[whole text is the instructions, no tags]
  PARSE -->|yes| BODY[text after the block becomes instructions, trimmed]
  TAG -->|scalar value| SCALAR[typed field: string, or true/false for warm and interactive]
  TAG -->|folded or literal block scalar| BLOCK[indented lines joined into one string]
  TAG -->|tag absent| ABSENT[field left undefined, never a guessed default]
  TAG -->|resolver accepts the name grok| GROK[typed field: harness grok]
  TAG -->|resolver rejects the name grok| BADHARNESS
  TAG -->|harness outside the names this machine accepts| BADHARNESS[throw naming the value and the valid set]
  GROK --> DEF
  SCALAR --> DEF[AgentDef]
  BLOCK --> DEF
  ABSENT --> DEF
  BODY --> DEF
  WHOLE --> DEF
```

An absent tag is not an error for any field, `model` included: the def still resolves, and the
launch step (sub-graph 3) applies the harness default. A missing `name` falls back to the file
stem. A `harness` this machine does not accept is the one tag that fails a resolve: it has no launch
binary, so it throws here rather than reaching a launch command. `grok` is accepted when the `grok`
executable resolves, and rejected when it does not. Every other failure is one of sub-graph 1's
three throws.

### 3 — Realize a channel launch command

*Entered by:* realizeLaunch turns a def into a CHANNEL launch invocation

```mermaid
graph TD
  REALIZE[realizeLaunch def, overrides] --> HARNESS{harness}
  HARNESS -->|override given| OVH[override harness]
  HARNESS -->|no override, def tag set| DEFH[def harness]
  HARNESS -->|neither| DEFAULT[claude]
  OVH --> RESOLVED{the registry resolver's result for that harness name}
  DEFH --> RESOLVED
  RESOLVED -->|returned harness grok| GROK[binary grok]
  RESOLVED -->|returned harness claude, cursor, or codex| BINARY[that harness's launch binary]
  DEFAULT --> BINARY
  GROK --> GMODEL{model and effort on the grok launch}
  GMODEL --> GEFF{an effort is set?}
  GEFF -->|yes| GROKFLAG["--model when set, and --effort"]
  GEFF -->|no| NOEFFORT
  BINARY --> MODEL{model and effort: each its override, else the def tag}
  MODEL --> KIND{harness kind}
  KIND -->|claude or codex| FLAGMODEL[--model when a model is set]
  FLAGMODEL --> EFFORT{an effort is set?}
  EFFORT -->|no| NOEFFORT[no effort control at all]
  EFFORT -->|yes, claude| CLAUDE[--effort level]
  EFFORT -->|yes, codex| CODEX[-c model_reasoning_effort=level]
  KIND -->|returned harness cursor| CURSOR{effort and model?}
  CURSOR -->|effort, no model| DROPPED[no --model, no effort; effortNotApplied names the level]
  CURSOR -->|no effort| NOEFFORT
  CURSOR -->|effort and a model| LISTED{the lister lists model-level, or the model itself ending -level?}
  LISTED -->|yes| FLAT[--model the listed flat id]
  LISTED -->|no| UNLISTED[--model model, no effort; effortNotApplied names the level]
  NOEFFORT --> INSTR{instructions: body and harness}
  CLAUDE --> INSTR
  CODEX --> INSTR
  GROKFLAG --> INSTR
  FLAT --> INSTR
  UNLISTED --> INSTR
  DROPPED --> INSTR
  INSTR -->|empty body, any harness| NOINSTR[no instruction argument, nothing handed to the brief]
  INSTR -->|claude| APPEND[--append-system-prompt body, single-quoted so shell syntax is inert]
  INSTR -->|codex| DEVINSTR[-c developer_instructions=body as one TOML basic string, single-quoted]
  INSTR -->|grok| RULES[--rules body, nothing handed to the brief]
  INSTR -->|returned harness cursor| TOBRIEF[no instruction argument; body returned as briefInstructions]
  NOINSTR --> COMMAND[launch command string]
  APPEND --> COMMAND
  DEVINSTR --> COMMAND
  RULES --> COMMAND
  TOBRIEF --> COMMAND
```

The override precedence is one rule for `harness`, `model`, and `effort`: an explicit override
beats the def's tag, which beats the harness default. The command reports the model and effort it
launched with, whichever source won. A cursor tag is the grok binary when the registry resolver returns grok for that name, and only
then does the launch take `--effort` and `--rules`. Only a launch whose returned harness is cursor
returns `briefInstructions`; `unit spawn` writes them in front of the brief (the `unit/lifecycle`
node owns that brief file). The parse graph accepts a `harness: grok` tag when that same resolver
accepts the name, and rejects it when the resolver rejects it.

`unit spawn` enters this sub-graph through `resolveSpawnLaunch`, which passes its `--harness`,
`--model`, and `--effort` flags as the overrides. With no def, a `--model` or `--effort` on a bare
`--harness` realizes against an empty def; with neither, no command is built and the harness's own
default launch stands. Those `unit spawn` paths are bound in the `unit/lifecycle` node's suite.

### 4 — The agent CLI verbs

*Entered by:* agent list / show / resolve / path

```mermaid
graph TD
  VERB{agent verb} -->|list| LIST{any def under .agents/agents/?}
  LIST -->|none| EMPTY[0 agent definitions, plus a next step]
  LIST -->|some| ROWS[one row per def: name, model, harness]
  LIST -->|a def carries an unknown harness| FAIL[non-zero exit, structured stderr error]
  VERB -->|show, resolve, path| LOCATE[sub-graphs 1 and 2]
  LOCATE -->|throws| FAIL
  LOCATE -->|show| SHOW{--full?}
  SHOW -->|no| TRUNC[routing fields, instructions truncated with a --full note]
  SHOW -->|yes| FULL[routing fields, whole instructions]
  TRUNC -->|a field unset| PLACEHOLDER[harness-default placeholder, exit 0]
  LOCATE -->|resolve| PAYLOAD[full AgentDef payload, TOON or JSON]
  LOCATE -->|path| PATH[the resolved file path only]
```

`list` parses every def it finds, so a single def with an unknown `harness` fails the whole
listing rather than being dropped from it silently. `resolve` alone takes an exact-file option, so it can reach a plugin-scoped def; `show` and `path`
resolve by name only.

## Scenario map

Every row is one **(path class, edge)** pair from `## Control Flow`, bound to exactly one scenario
in `agent.feature`; every scenario in that suite has exactly one row. A repeated edge carries a
different path class.

### resolve by name

| Edge | Path (Given) | Scenario |
|---|---|---|
| `SEARCH → READ` | a name whose `.md` exists under `.agents/agents/` | `resolving by name finds <name>.md under .agents/agents/` |
| `PARSE → BODY` | a def with a frontmatter block and a Markdown body | `the Markdown body after the frontmatter block becomes instructions verbatim` |
| `SEARCH → NOTFOUND` | a name with no `.md` under any search root | `an unresolvable name errors with a clear message` |

### resolve an exact file

| Edge | Path (Given) | Scenario |
|---|---|---|
| `FILE → READ` | an existing file outside `.agents/agents/` | `--agent-file reads that exact path directly` |
| `FILE → NOFILE` | a file path that does not exist | `a nonexistent --agent-file errors with a clear message` |
| `INPUT → NEITHER` | neither a name nor a file | `neither name nor file given errors rather than guessing` |

### frontmatter tags parse into typed fields

| Edge | Path (Given) | Scenario |
|---|---|---|
| `TAG → SCALAR` | each scalar tag in turn: model, effort, harness, warm, interactive | `a scalar frontmatter tag parses into its typed field` |
| `TAG → BLOCK` | a folded `>` description over several indented lines | `a folded > block-scalar description spanning multiple lines parses into one string` |
| `TAG → ABSENT` | the routing tags harness, warm, and interactive absent | `a tag the def omits resolves to undefined rather than a guessed default` |
| `TAG → BADHARNESS` | `harness: claud`, grok executable does not resolve | `an unknown harness tag fails resolution naming the tag and the valid harnesses` |
| `TAG → BADHARNESS` | `harness: claud`, grok executable resolves | `an unknown harness tag names grok among the valid harnesses when the grok executable resolves` |
| `TAG → GROK` | `harness: grok`, grok executable resolves | `a grok harness tag resolves when the grok executable resolves` |
| `TAG → BADHARNESS` | `harness: grok`, grok executable does not resolve | `a grok harness tag is rejected when the grok executable does not resolve` |

### a def missing model is not an error

| Edge | Path (Given) | Scenario |
|---|---|---|
| `TAG → ABSENT` | the `model` tag absent | `a def with no model tag still resolves successfully` |

### realizeLaunch turns a def into a CHANNEL launch invocation

| Edge | Path (Given) | Scenario |
|---|---|---|
| `DEFH → BINARY` | each harness tag in turn, grok executable does not resolve, no override | `realizeLaunch maps a harness tag to its own launch binary` |
| `RESOLVED → GROK` | resolver returned grok, for a grok tag or a cursor tag | `realizeLaunch maps grok and the cursor alias to the grok binary when the grok executable resolves` |
| `HARNESS → DEFAULT` | no harness tag and no harness override | `realizeLaunch defaults to claude when neither the def nor an override sets a harness` |
| `MODEL → KIND` | the def's own model, no override | `realizeLaunch applies the def's own model and instructions` |
| `MODEL → KIND` | an effort override over the def's own effort | `an explicit effort override wins over the def's own effort` |
| `HARNESS → OVH` | a harness and model override over the def's own tags | `an explicit model/harness override wins over the def's own tags` |
| `INSTR → APPEND` | instructions carrying quotes and a `$()` sequence | `instructions containing shell-special characters are safely quoted` |
| `EFFORT → {CLAUDE, CODEX}` | each of claude and codex, a model and an effort | `realizeLaunch carries the def's effort in the harness's own effort control` |
| `EFFORT → NOEFFORT`, `CURSOR → NOEFFORT` | each harness in turn, a model and no effort | `a def with no effort launches with no effort control on any harness` |
| `CURSOR → LISTED`, `LISTED → FLAT` | cursor, an effort, a bare model, and `<model>-<level>` listed, grok executable does not resolve | `a cursor effort launches the flat model id cursor lists for that model and level` |
| `LISTED → FLAT` | cursor, an effort, and a listed model already ending `-<level>`, grok executable does not resolve | `a cursor model that already names the effort level launches as it is` |
| `LISTED → UNLISTED` | cursor, an effort, a model with no listed flat id, grok executable does not resolve | `a cursor effort with no listed flat id launches the model without the effort and reports it not applied` |
| `CURSOR → LISTED` only | each harness and model/effort combination in turn, grok executable does not resolve, a recording lister | `realizeLaunch consults the cursor model lister only for a cursor launch with both a model and an effort` |
| `CURSOR → DROPPED` | cursor, an effort, and no model, grok executable does not resolve | `a cursor effort with no model launches at the harness default and reports the effort not applied` |
| `GEFF → GROKFLAG` | grok, a model and an effort, grok executable resolves | `a grok effort is an effort flag and does not consult the cursor model lister` |
| `GEFF → GROKFLAG` | cursor, a model and an effort, grok executable resolves | `a cursor def's effort is a grok effort flag when the grok executable resolves` |
| `GEFF → GROKFLAG` | cursor, an effort and no model, grok executable resolves | `a cursor effort with no model is a grok effort flag when the grok executable resolves` |
| `INSTR → {APPEND, DEVINSTR}` | each of claude and codex, a one-line body | `realizeLaunch carries the def's instructions in the harness's own instruction channel` |
| `INSTR → DEVINSTR`, barred `INSTR → APPEND` | codex, a one-line body | `a codex def's instructions never reach codex as the claude-only flag` |
| `INSTR → DEVINSTR` | codex, a two-line body with a double quote and a backslash | `codex instructions spanning lines with quotes and backslashes arrive as one exact TOML string` |
| `INSTR → NOINSTR` | each of claude and codex, an empty body | `a def with an empty instructions body carries no instruction argument` |
| `INSTR → TOBRIEF` | cursor, a one-line body, grok executable does not resolve | `a cursor def's instructions are handed to the brief, not the launch command` |
| `INSTR → NOINSTR` | cursor, an empty body, grok executable does not resolve | `a cursor def with an empty instructions body hands nothing to the brief` |
| barred `{APPEND, DEVINSTR} → brief` | each of claude and codex, a one-line body, checked for a brief hand-off | `a claude or codex def's instructions stay in the launch command and never reach the brief` |
| `INSTR → RULES` | grok, a one-line body, grok executable resolves | `a grok def's instructions are rules and never reach the brief` |
| `INSTR → RULES` | cursor, a one-line body, grok executable resolves | `a cursor def's instructions are rules on grok when the grok executable resolves` |
| `HARNESS → OVH` then `INSTR → RULES` | a claude def, a cursor override, grok executable resolves | `an override to cursor is a grok launch when the grok executable resolves` |
| `HARNESS → OVH` then `INSTR → TOBRIEF` | a claude def with a one-line body and a cursor harness override, grok executable does not resolve | `an override to cursor moves a claude def's instructions from the command to the brief` |

### agent list / show / resolve / path

| Edge | Path (Given) | Scenario |
|---|---|---|
| `LIST → EMPTY` | no `.agents/agents/` directory, or an empty one | `agent list reports a definitive empty state when no defs exist` |
| `LIST → ROWS` | two defs under `.agents/agents/` | `agent list rows show name, model, and harness for every resolvable def` |
| `LIST → FAIL` | two defs, one with a harness value outside the names this machine accepts | `agent list fails loud when any def carries an unknown harness` |
| `SHOW → TRUNC` | a def with a long instructions body | `agent show prints the resolved routing fields and a truncated instructions body` |
| `SHOW → FULL` | a def with a long instructions body, `--full` | `agent show --full prints the entire instructions body` |
| `TRUNC → PLACEHOLDER` | a def with no model tag | `agent show reflects a missing model as the harness-default note, not an error` |
| `LOCATE → PAYLOAD` | a resolvable def, `--format json` | `agent resolve --format json emits the full AgentDef payload` |
| `FILE → READ` | through `agent resolve`, a file outside `.agents/agents/` | `agent resolve --file resolves an exact path, bypassing name search` |
| `LOCATE → PATH` | a resolvable def | `agent path prints only the resolved def file's path` |
| `LOCATE → FAIL` | a name with no matching def, through any verb | `a bad name/file fails loud rather than falling back to a default` |
