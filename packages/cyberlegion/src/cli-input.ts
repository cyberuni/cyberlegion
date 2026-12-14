// Pure translations from a Commander options object into the domain's own inputs. These are the
// wires that used to live inline in a `.action()` body, where nothing could reach them: the CLI
// entrypoint is a module-scope `parseAsync` with no exports, so an option that stopped being
// forwarded — or was forwarded inverted — changed real behavior with the suite green.

import { resolveSpawnLaunch } from './agentdef/realize.ts'
import type { SpawnInput } from './session.ts'

/** The Commander shape `unit spawn` produces. `--no-wake` sets `wake: false` (negated option). */
export interface SpawnCommandOptions {
	harness?: string
	agent?: string
	agentFile?: string
	model?: string
	effort?: string
	task?: string
	briefFile?: string
	handle?: string
	branch?: string
	worktreePath?: string
	cwd?: string
	repo?: string
	base?: string
	at?: SpawnInput['at']
	wake?: boolean
}

/**
 * Translate `unit spawn`'s options into the spawn input and its wake decision — resolving an
 * `--agent`/`--agent-file` def into the harness and composed launch command, with an explicit
 * `--harness`/`--model`/`--effort` overriding the def's own.
 *
 * `listCursorModels` is the cursor model listing a cursor effort is carried through (see `realizeLaunch`);
 * the CLI passes the live `cursor-agent models` probe.
 *
 * Throws when no harness can be resolved, so the CLI's own `fail()` still renders it.
 */
export function spawnCommandInput(
	opts: SpawnCommandOptions,
	listCursorModels?: () => readonly string[],
	grokResolves = false,
): {
	input: SpawnInput
	noWake: boolean
	launched: { model?: string; effort?: string; effortNotApplied?: string }
	cursorAlias: boolean
} {
	const { harness, command, model, effort, effortNotApplied, briefInstructions, cursorAlias } = resolveSpawnLaunch({
		agent: opts.agent,
		agentFile: opts.agentFile,
		harness: opts.harness,
		model: opts.model,
		effort: opts.effort,
		listCursorModels,
		grokResolves,
	})
	if (!harness) throw new Error('unit spawn needs --harness, or --agent/--agent-file resolving one')
	return {
		input: {
			harness,
			command,
			briefInstructions,
			task: opts.task,
			briefFile: opts.briefFile,
			handle: opts.handle,
			branch: opts.branch,
			worktreePath: opts.worktreePath,
			cwd: opts.cwd,
			repo: opts.repo,
			base: opts.base,
			at: opts.at,
		},
		// Commander sets `wake: false` for `--no-wake`; anything else means ring.
		noWake: opts.wake === false,
		// What the launch carries, from whichever source won — absent where the harness default applies.
		launched: { model, effort, effortNotApplied },
		cursorAlias: cursorAlias === true,
	}
}

/** What `unit read` prints: the raw scrape, or the JSON envelope under `--format json`. */
export function readCommandOutput(format: string, result: { ref: string; pane: string; output: string }): string {
	return format === 'json' ? JSON.stringify(result, null, 2) : result.output
}
