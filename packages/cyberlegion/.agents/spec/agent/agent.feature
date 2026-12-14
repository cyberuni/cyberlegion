@frozen
Feature: agent — resolve reusable agent definitions
  Resolve a universal `.md` agent def (YAML frontmatter + Markdown body, as used under
  `.agents/agents/*.md` and `plugins/*/agents/*.md`) into a machine payload or a CHANNEL launch
  command. Reads a file only — no knowledge of plugin namespacing, SDD, or the def's author. The
  gateway/Legate routing brain that decides warm-peer vs run-inline vs subagent lives in the future
  `legion-gateway-legate` (CR-5); this node only resolves + realizes the channel launch. A caller
  composing a cold Task subagent builds that instruction itself from the resolved payload.

  # ── Resolve by name under the project convention ──

  Scenario: resolving by name finds <name>.md under .agents/agents/
    Given a def file at .agents/agents/reviewer.md
    When resolveAgentDef runs with name "reviewer"
    Then it reads that file and returns an AgentDef for it

  Scenario: the Markdown body after the frontmatter block becomes instructions verbatim
    Given a def file whose frontmatter block is followed by a Markdown body
    When the def is resolved
    Then instructions equals the body text with no frontmatter markers in it

  Scenario: an unresolvable name errors with a clear message
    Given no file named ghost.md exists under .agents/agents/
    When resolveAgentDef runs with name "ghost"
    Then it throws an error naming "ghost" rather than returning an empty/default def

  # ── Resolve an exact file, bypassing name search entirely ──

  Scenario: --agent-file reads that exact path directly
    Given a def file living outside .agents/agents/ (e.g. plugins/sdd/agents/sdd-impl-judge.md)
    When resolveAgentDef runs with file "<path>"
    Then it reads that path directly without searching .agents/agents/ at all

  Scenario: a nonexistent --agent-file errors with a clear message
    Given a file path that does not exist
    When resolveAgentDef runs with that file
    Then it throws an error saying the file does not exist

  Scenario: neither name nor file given errors rather than guessing
    Given a resolve call with no name and no file
    When resolveAgentDef runs
    Then it throws an error asking for --agent or --agent-file

  # ── Frontmatter tags parse into typed fields ──

  Scenario Outline: a scalar frontmatter tag parses into its typed field
    Given a def file with "<tag>: <value>" in its frontmatter
    When the def is resolved
    Then its <tag> field equals <parsed>

    Examples:
      | tag         | value  | parsed        |
      | model       | sonnet | "sonnet"      |
      | effort      | high   | "high"        |
      | harness     | claude | "claude"      |
      | warm        | true   | true          |
      | interactive | false  | false         |

  Scenario: a folded > block-scalar description spanning multiple lines parses into one string
    Given a def file whose description uses a folded `>` block scalar across several indented lines
    When the def is resolved
    Then description is the joined, single-line text of those lines

  Scenario: a tag the def omits resolves to undefined rather than a guessed default
    Given a def file with no harness/warm/interactive tags at all
    When the def is resolved
    Then harness, warm, and interactive are all undefined on the result

  Scenario: an unknown harness tag fails resolution naming the tag and the valid harnesses
    Given the grok executable does not resolve on PATH
    And a def file with "harness: claud" in its frontmatter
    When the def is resolved
    Then it throws an error naming "claud" and the valid harnesses claude, cursor, and codex
    And it returns no AgentDef, so no launch command is ever built from the tag

  Scenario: an unknown harness tag names grok among the valid harnesses when the grok executable resolves
    Given the grok executable resolves on PATH
    And a def file with "harness: claud" in its frontmatter
    When the def is resolved
    Then it throws an error naming "claud" and the valid harnesses claude, cursor, grok, and codex
    And it returns no AgentDef, so no launch command is ever built from the tag

  Scenario: a grok harness tag resolves when the grok executable resolves
    Given the grok executable resolves on PATH
    And a def file with "harness: grok" in its frontmatter
    When the def is resolved
    Then resolution succeeds and harness is grok

  Scenario: a grok harness tag is rejected when the grok executable does not resolve
    Given the grok executable does not resolve on PATH
    And a def file with "harness: grok" in its frontmatter
    When the def is resolved
    Then it throws an error naming "grok" and the valid harnesses claude, cursor, and codex
    And it returns no AgentDef, so no launch command is ever built from the tag

  # ── A def missing model is not an error ──

  Scenario: a def with no model tag still resolves successfully
    Given a def file whose frontmatter has no model key
    When the def is resolved
    Then resolution succeeds and model is undefined on the result

  # ── realizeLaunch applies model + instructions per harness ──

  Scenario Outline: realizeLaunch maps a harness tag to its own launch binary
    Given the grok executable does not resolve on PATH
    And a resolved def with harness "<harness>"
    When realizeLaunch runs
    Then the command starts with the "<harness>" launch binary

    Examples:
      | harness | binary       |
      | claude  | claude       |
      | cursor  | cursor-agent |
      | codex   | codex        |

  Scenario Outline: realizeLaunch maps grok and the cursor alias to the grok binary when the grok executable resolves
    Given the grok executable resolves on PATH
    And a resolved def with harness "<harness>"
    When realizeLaunch runs
    Then the command starts with grok

    Examples:
      | harness |
      | grok    |
      | cursor  |

  Scenario: realizeLaunch defaults to claude when neither the def nor an override sets a harness
    Given a resolved def with no harness tag and no harness override
    When realizeLaunch runs
    Then the launch harness is claude

  Scenario: realizeLaunch applies the def's own model and instructions
    Given a resolved def with model "sonnet" and instructions "review the diff"
    When realizeLaunch runs with no overrides
    Then the command carries model "sonnet" and the instructions text, safely quoted

  Scenario: an explicit model/harness override wins over the def's own tags
    Given a resolved def with model "sonnet" and harness "claude"
    When realizeLaunch runs with an override model "opus" and harness "codex"
    Then the resulting command uses model "opus" and the codex launch binary

  Scenario: instructions containing shell-special characters are safely quoted
    Given a resolved def whose instructions contain a single quote, double quotes, and a $() sequence
    When realizeLaunch runs
    Then the command escapes the instructions so they are inert as shell syntax

  # ── realizeLaunch applies effort through each harness's own effort control ──

  Scenario Outline: realizeLaunch carries the def's effort in the harness's own effort control
    Given a resolved def with harness "<harness>", model "<model>" and effort "high"
    When realizeLaunch runs with no overrides
    Then the command contains <effort control>

    Examples:
      | harness | model  | effort control                        |
      | claude  | sonnet | --effort 'high'                       |
      | codex   | gpt-5  | -c 'model_reasoning_effort="high"'    |

  Scenario Outline: a def with no effort launches with no effort control on any harness
    Given a resolved def whose frontmatter carries exactly two tags, harness "<harness>" and model "gpt-5"
    When realizeLaunch runs with no overrides
    Then the command contains no "--effort", no "model_reasoning_effort", and no "effort=" text

    Examples:
      | harness |
      | claude  |
      | codex   |
      | cursor  |

  # Cursor has no effort flag. Its `--help` documents a `<model>[effort=<level>]` bracket parameter,
  # but cursor-agent 2026.09.26 refuses every bracket form as an unknown model (#72); `cursor-agent
  # models` lists effort baked into flat ids instead (`claude-opus-5-high`). So the effort travels as
  # the listed flat id, and the listing comes from a caller-supplied lister, never a live probe here.

  Scenario: a cursor effort launches the flat model id cursor lists for that model and level
    Given the grok executable does not resolve on PATH
    And a resolved def with harness "cursor", model "claude-opus-5" and effort "high"
    And a cursor model lister whose ids include "claude-opus-5-high"
    When realizeLaunch runs with that lister
    Then the command contains --model 'claude-opus-5-high' and no "[" text
    And the realized launch reports model "claude-opus-5-high" and effort "high"

  Scenario: a cursor model that already names the effort level launches as it is
    Given the grok executable does not resolve on PATH
    And a resolved def with harness "cursor", model "claude-opus-5-high" and effort "high"
    And a cursor model lister whose ids include "claude-opus-5-high" and not "claude-opus-5-high-high"
    When realizeLaunch runs with that lister
    Then the command contains --model 'claude-opus-5-high'
    And the realized launch reports effort "high" with no effort not applied

  Scenario Outline: a cursor effort with no listed flat id launches the model without the effort and reports it not applied
    Given the grok executable does not resolve on PATH
    And a resolved def with harness "cursor", model "<model>" and effort "high"
    And a cursor model lister whose ids <listing>
    When realizeLaunch runs with that lister
    Then the command contains --model '<model>' and no "effort=" text
    And the realized launch reports no applied effort and names "high" as the effort not applied

    Examples:
      | model                       | listing                                   |
      | gpt-5.2                     | include "gpt-5.2" and not "gpt-5.2-high"  |
      | gpt-5.2                     | are empty, as when the listing fails      |
      | claude-opus-4-8[context=1m] | include "claude-opus-4-8-high"            |

  Scenario Outline: realizeLaunch consults the cursor model lister only for a cursor launch with both a model and an effort
    Given the grok executable does not resolve on PATH
    And a resolved def with harness "<harness>", model "<model>" and effort "<effort>"
    And a cursor model lister that records each call
    When realizeLaunch runs with that lister
    Then the lister was called <calls> times

    Examples:
      | harness | model         | effort | calls |
      | cursor  | claude-opus-5 | high   | 1     |
      | cursor  | claude-opus-5 |        | 0     |
      | cursor  |               | high   | 0     |
      | claude  | sonnet        | high   | 0     |

  Scenario: a cursor effort with no model launches at the harness default and reports the effort not applied
    Given the grok executable does not resolve on PATH
    And a resolved def whose frontmatter carries exactly two tags, harness "cursor" and effort "high"
    When realizeLaunch runs with no overrides
    Then it returns a launch command rather than throwing
    And the command contains no "--model" and no "effort=" text
    And the realized launch reports no applied effort and names "high" as the effort not applied

  Scenario: an explicit effort override wins over the def's own effort
    Given a resolved def with harness "claude", model "sonnet" and effort "low"
    When realizeLaunch runs with an override effort "max"
    Then the command contains --effort 'max' and does not contain --effort 'low'

  # ── realizeLaunch carries instructions through each harness's own instruction channel ──

  Scenario Outline: realizeLaunch carries the def's instructions in the harness's own instruction channel
    Given a resolved def with harness "<harness>" and instructions "Reply only in haiku."
    When realizeLaunch runs with no overrides
    Then the command contains <instruction channel>

    Examples:
      | harness | instruction channel                                   |
      | claude  | --append-system-prompt 'Reply only in haiku.'         |
      | codex   | -c 'developer_instructions="Reply only in haiku."'    |

  Scenario: a codex def's instructions never reach codex as the claude-only flag
    Given a resolved def with harness "codex" and instructions "Reply only in haiku."
    When realizeLaunch runs with no overrides
    Then the command contains no "--append-system-prompt" text

  Scenario: codex instructions spanning lines with quotes and backslashes arrive as one exact TOML string
    Given a resolved def with harness "codex"
    And its instructions are two lines, the second containing a double quote and a backslash
    When realizeLaunch runs with no overrides
    Then the developer_instructions value, once shell-unquoted, parses as a TOML basic string equal to the instructions text

  Scenario Outline: a def with an empty instructions body carries no instruction argument
    Given a resolved def with harness "<harness>", model "gpt-5" and an empty instructions body
    When realizeLaunch runs with no overrides
    Then the command contains no "--append-system-prompt" and no "developer_instructions" text

    Examples:
      | harness |
      | claude  |
      | codex   |

  Scenario: a cursor def's instructions are handed to the brief, not the launch command
    Given the grok executable does not resolve on PATH
    And a resolved def with harness "cursor", model "gpt-5" and instructions "Reply only in haiku."
    When realizeLaunch runs with no overrides
    Then the command is exactly "cursor-agent --model 'gpt-5'"
    And the realized launch hands "Reply only in haiku." to the brief as the def's instructions

  Scenario: a cursor def with an empty instructions body hands nothing to the brief
    Given the grok executable does not resolve on PATH
    And a resolved def with harness "cursor", model "gpt-5" and an empty instructions body
    When realizeLaunch runs with no overrides
    Then the command is exactly "cursor-agent --model 'gpt-5'"
    And the realized launch hands no instructions to the brief

  Scenario Outline: a claude or codex def's instructions stay in the launch command and never reach the brief
    Given a resolved def with harness "<harness>" and instructions "Reply only in haiku."
    When realizeLaunch runs with no overrides
    Then the realized launch hands no instructions to the brief

    Examples:
      | harness |
      | claude  |
      | codex   |

  Scenario: a grok effort is an effort flag and does not consult the cursor model lister
    Given the grok executable resolves on PATH
    And a resolved def with harness "grok", model "gpt-5" and effort "high"
    And a cursor model lister that records each call
    When realizeLaunch runs with that lister
    Then the command starts with grok and contains --model 'gpt-5' and --effort 'high'
    And the lister was called 0 times
    And the realized launch reports model "gpt-5" and effort "high"

  Scenario: a cursor def's effort is a grok effort flag when the grok executable resolves
    Given the grok executable resolves on PATH
    And a resolved def with harness "cursor", model "gpt-5" and effort "high"
    And a cursor model lister that records each call
    When realizeLaunch runs with that lister
    Then the command starts with grok and contains --model 'gpt-5' and --effort 'high'
    And the lister was called 0 times

  Scenario: a cursor effort with no model is a grok effort flag when the grok executable resolves
    Given the grok executable resolves on PATH
    And a resolved def whose frontmatter carries exactly two tags, harness "cursor" and effort "high"
    When realizeLaunch runs with no overrides
    Then the command starts with grok and contains --effort 'high' and no "--model"
    And the realized launch reports effort "high" with no effort not applied

  Scenario: a grok def's instructions are rules and never reach the brief
    Given the grok executable resolves on PATH
    And a resolved def with harness "grok" and instructions "Reply only in haiku."
    When realizeLaunch runs with no overrides
    Then the command starts with grok and contains --rules 'Reply only in haiku.'
    And the realized launch hands no instructions to the brief

  Scenario: a cursor def's instructions are rules on grok when the grok executable resolves
    Given the grok executable resolves on PATH
    And a resolved def with harness "cursor", model "gpt-5" and instructions "Reply only in haiku."
    When realizeLaunch runs with no overrides
    Then the command starts with grok and contains --model 'gpt-5' and --rules 'Reply only in haiku.'
    And the realized launch hands no instructions to the brief

  Scenario: an override to cursor is a grok launch when the grok executable resolves
    Given the grok executable resolves on PATH
    And a resolved def with harness "claude" and instructions "Reply only in haiku."
    When realizeLaunch runs with an override harness "cursor"
    Then the command starts with grok and contains --rules 'Reply only in haiku.'
    And the command contains no "--append-system-prompt" text
    And the realized launch hands no instructions to the brief

  Scenario: an override to cursor moves a claude def's instructions from the command to the brief
    Given the grok executable does not resolve on PATH
    And a resolved def with harness "claude" and instructions "Reply only in haiku."
    When realizeLaunch runs with an override harness "cursor"
    Then the command contains no "--append-system-prompt" text
    And the realized launch hands "Reply only in haiku." to the brief as the def's instructions

  # ── agent list / show / resolve / path ──

  Scenario: agent list reports a definitive empty state when no defs exist
    Given a project with no .agents/agents/ directory or an empty one
    When it runs agent list
    Then it reports 0 agent definitions rather than omitting the aggregate line

  Scenario: agent list rows show name, model, and harness for every resolvable def
    Given two def files under .agents/agents/
    When it runs agent list
    Then each row shows that def's name, model, and harness

  Scenario: agent list fails loud when any def carries an unknown harness
    Given two def files under .agents/agents/, one of them with "harness: claud"
    When it runs agent list
    Then the command exits non-zero with a structured stderr error naming "claud"
    And it prints no partial list of the other def

  Scenario: agent show prints the resolved routing fields and a truncated instructions body
    Given a def with a long instructions body
    When it runs agent show <name>
    Then it prints model, effort, harness, warm, and interactive
    And the instructions are truncated with a note to pass --full for the rest

  Scenario: agent show --full prints the entire instructions body
    Given the same def with a long instructions body
    When it runs agent show <name> --full
    Then the full instructions text is printed, not truncated

  Scenario: agent show reflects a missing model as the harness-default note, not an error
    Given a def with no model tag
    When it runs agent show <name>
    Then it exits 0 and shows a harness-default placeholder rather than failing

  Scenario: agent resolve --format json emits the full AgentDef payload
    Given a resolvable def
    When it runs agent resolve <name> --format json
    Then the JSON payload matches the def's name, model, and instructions

  Scenario: agent resolve --file resolves an exact path, bypassing name search
    Given a def file living outside .agents/agents/
    When it runs agent resolve --file <path>
    Then it resolves that exact file rather than searching the project convention

  Scenario: agent path prints only the resolved def file's path
    Given a resolvable def
    When it runs agent path <name>
    Then the output is that def's resolved file path

  Scenario: a bad name/file fails loud rather than falling back to a default
    Given a name with no matching def file
    When it runs any agent verb with that name
    Then the command exits non-zero with a structured stderr error naming what was not found