import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DELIVERY_DOORBELL } from './console/doorbell.ts'
import { registerProject } from './project.ts'
import { FileStore } from './store/file-store.ts'

// The CLI option wires, driven through the real Commander program in-process. Round 12 moved the
// spawn translation into a pure seam, and round 13 showed the wire had simply moved one hop: the
// `.action()` body still assembled the argument objects, and nothing reached it. `runCli` is now
// exported, so the bodies execute here and a dropped or inverted flag fails.
const spawnAndWake = vi.fn()
const nudgeUnit = vi.fn()
const focusUnit = vi.fn()
const readUnit = vi.fn()
const decommission = vi.fn()

vi.mock('./session.ts', async () => ({
	...(await vi.importActual<typeof import('./session.ts')>('./session.ts')),
	spawnAndWake: (...a: unknown[]) => spawnAndWake(...a),
	nudgeUnit: (...a: unknown[]) => nudgeUnit(...a),
	focusUnit: (...a: unknown[]) => focusUnit(...a),
	readUnit: (...a: unknown[]) => readUnit(...a),
}))
const fillConversations = vi.fn()
const reconcileUnits = vi.fn((..._a: unknown[]): unknown[] => [])
/** In-process CLI inherits this machine's PATH; the frozen cursor-effort scenarios Given grok is
 * absent. Tests that need the installed machine opt in. */
const grokOnPath = vi.fn(() => false)
vi.mock('./identity.ts', async () => ({
	...(await vi.importActual<typeof import('./identity.ts')>('./identity.ts')),
	fillConversations: (...a: unknown[]) => fillConversations(...a),
	reconcile: (...a: unknown[]) => reconcileUnits(...a),
	grokExecutableResolves: () => grokOnPath(),
}))
const listCursorModels = vi.fn((): string[] => [])
vi.mock('./cursor-models.ts', () => ({ listCursorModels: () => listCursorModels() }))
vi.mock('./decommission.ts', async () => ({
	...(await vi.importActual<typeof import('./decommission.ts')>('./decommission.ts')),
	decommission: (...a: unknown[]) => decommission(...a),
}))

let space: string
beforeEach(() => {
	vi.clearAllMocks()
	grokOnPath.mockReturnValue(false)
	reconcileUnits.mockImplementation(() => [])
	space = join(mkdtempSync(join(tmpdir(), 'cl-wires-')), 'hub')
	spawnAndWake.mockResolvedValue({ agent: { id: 'p1', handle: 'p1' }, pane: '%9', launch: 'claude', rung: true })
	decommission.mockReturnValue({ id: 'p1', worktreeRemoved: false, paneTornDown: false })
	nudgeUnit.mockResolvedValue({ agent: { id: 'p1' }, pane: '%9', message: 'x', resubmits: 0 })
	readUnit.mockReturnValue({ agent: { id: 'p1' }, pane: '%9', output: SCRAPE })
	focusUnit.mockReturnValue({ agent: { id: 'p1' }, pane: '%9' })
})

/** The scrape a mocked `readUnit` hands back — distinctive, so its presence on stdout is a real
 * observation rather than a substring of some incidental status line. */
const SCRAPE = 'vents sealed\nsecond line'

/** Capture what the command PRINTS. `unit read` is the one verb whose whole output is a
 * `console.log`, so a wire test that only inspects the domain call cannot see it stop printing. */
function captureStdout() {
	return vi.spyOn(console, 'log').mockImplementation(() => {})
}

const printed = (log: ReturnType<typeof captureStdout>) => log.mock.calls.map((c) => String(c[0])).join('\n')

/** `unit close` resolves its ref through the real registry before decommission runs. */
function registerPeer() {
	const store = new FileStore(space)
	store.putAgent({
		id: 'p1',
		handle: 'p1',
		harness: 'claude',
		cwd: '/tmp',
		pane: { mux: 'tmux', id: '%9' },
		status: 'active',
		createdAt: 'x',
		lastSeen: 'x',
	})
}

async function cli(args: string[]) {
	const { runCli } = await import('./cli.ts')
	await runCli(['node', 'cyberlegion', ...args, '--space', space])
}

describe('spec:cyberlegion/unit/lifecycle CLI option wires', () => {
	it('--no-wake reaches spawn, and its absence rings', async () => {
		await cli(['unit', 'spawn', '--harness', 'claude', '--task', 't', '--no-wake'])
		expect(spawnAndWake.mock.calls[0]?.[2]).toMatchObject({ noWake: true })
		vi.clearAllMocks()
		spawnAndWake.mockResolvedValue({ agent: { id: 'p1', handle: 'p1' }, pane: '%9', launch: 'claude', rung: true })
		await cli(['unit', 'spawn', '--harness', 'claude', '--task', 't'])
		expect(spawnAndWake.mock.calls[0]?.[2]).toMatchObject({ noWake: false })
	})

	it('a spawn that can name no harness never reaches spawn at all', async () => {
		// The frozen refusal promises no worktree, no session and no unit. The translation throws
		// before `spawnAndWake` is called, so the absence of that call IS the absence of all three —
		// a refusal raised inside spawn instead would already have opened the hub's marker and could
		// not honor the Then.
		// the CLI reports the refusal by exiting non-zero, which vitest surfaces as a throw
		await expect(cli(['unit', 'spawn', '--task', 'seal the north greenhouse vents'])).rejects.toThrow(/process\.exit/)
		expect(spawnAndWake).not.toHaveBeenCalled()
	})

	it('--message reaches nudge, and its absence leaves the default to the domain', async () => {
		await cli(['unit', 'nudge', 'p1', '--message', 'ship the release'])
		expect(nudgeUnit.mock.calls[0]?.[2]).toMatchObject({ message: 'ship the release' })
		// ...and the absence half the old title claimed but never drove: with no --message the wire
		// still carries the check-mail doorbell, so a flag that stopped being forwarded cannot hide
		// behind "the domain defaults it anyway".
		vi.clearAllMocks()
		nudgeUnit.mockResolvedValue({ agent: { id: 'p1' }, pane: '%9', message: 'x', resubmits: 0 })
		await cli(['unit', 'nudge', 'p1'])
		expect(nudgeUnit.mock.calls[0]?.[2]).toMatchObject({ message: DELIVERY_DOORBELL })
	})

	it('--repo and --branch reach focus as a selector, and the focused unit is named by its id', async () => {
		const log = captureStdout()
		await cli(['unit', 'focus', '--repo', 'color-map', '--branch', 'fix/login'])
		expect(focusUnit.mock.calls[0]?.[1]).toEqual({ repo: 'color-map', branch: 'fix/login' })
		expect(printed(log)).toBe('focused: p1\npane: %9')
		// ...and a bare ref still reaches focus as the ref itself, not as an empty selector
		vi.clearAllMocks()
		focusUnit.mockReturnValue({ agent: { id: 'p1' }, pane: '%9' })
		await cli(['unit', 'focus', 'peer'])
		expect(focusUnit.mock.calls[0]?.[1]).toBe('peer')
	})

	it('focus with a ref and a selector together never reaches focus', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {})
		await expect(cli(['unit', 'focus', 'peer', '--branch', 'fix/login'])).rejects.toThrow(/process\.exit/)
		expect(focusUnit).not.toHaveBeenCalled()
	})

	it('--force reaches close, and its absence does not', async () => {
		registerPeer()
		await cli(['unit', 'close', 'p1', '--force'])
		expect(decommission.mock.calls[0]?.[1]).toMatchObject({ force: true })
		vi.clearAllMocks()
		decommission.mockReturnValue({ id: 'p1', worktreeRemoved: false, paneTornDown: false })
		registerPeer()
		await cli(['unit', 'close', 'p1'])
		expect(decommission.mock.calls[0]?.[1]).not.toMatchObject({ force: true })
	})

	it('--keep-worktree reaches close, and its absence does not', async () => {
		registerPeer()
		await cli(['unit', 'close', 'p1', '--keep-worktree'])
		expect(decommission.mock.calls[0]?.[1]).toMatchObject({ keepWorktree: true })
		vi.clearAllMocks()
		decommission.mockReturnValue({ id: 'p1', worktreeRemoved: false, paneTornDown: false })
		registerPeer()
		await cli(['unit', 'close', 'p1'])
		expect(decommission.mock.calls[0]?.[1]).not.toMatchObject({ keepWorktree: true })
	})
})

// `unit read`'s whole result is what it PRINTS — the command emits no TOON object, it hands the
// scrape (or its JSON envelope) straight to stdout. Nothing in the package drove that print, so
// dropping the `console.log` entirely left `read` silent with the suite green. The `--lines` and
// `--format` wires are severable from the print and from each other, so each is driven alone.
describe('spec:cyberlegion/unit/lifecycle `unit read` prints the scrape it asked for', () => {
	it('--lines bounds the capture, and the captured output is printed', async () => {
		const log = captureStdout()
		try {
			await cli(['unit', 'read', 'p1', '--lines', '20'])
			// the bound reaches the domain as a NUMBER — Commander hands raw argv strings through, and a
			// '20' string silently becomes a different capture request downstream
			expect(readUnit.mock.calls[0]?.[2]).toEqual({ lines: 20 })
			expect(printed(log)).toContain(SCRAPE)
		} finally {
			log.mockRestore()
		}
	})

	it('with no --lines the capture carries no bound, and the output is still printed', async () => {
		const log = captureStdout()
		try {
			await cli(['unit', 'read', 'p1'])
			// ABSENT, not merely different from 20: a default filled in at the CLI would silently cap
			// every unbounded read.
			expect(readUnit.mock.calls[0]?.[2]).toEqual({ lines: undefined })
			expect(printed(log)).toContain(SCRAPE)
		} finally {
			log.mockRestore()
		}
	})

	it('--format json prints an envelope naming the ref, the pane, and the scrape', async () => {
		const log = captureStdout()
		try {
			await cli(['unit', 'read', 'p1', '--format', 'json'])
			expect(JSON.parse(printed(log))).toEqual({ ref: 'p1', pane: '%9', output: SCRAPE })
		} finally {
			log.mockRestore()
		}
	})

	it('in the default format it prints the raw scrape alone, with no envelope around it', async () => {
		const log = captureStdout()
		try {
			await cli(['unit', 'read', 'p1'])
			// EQUAL, not contains: the json case above is satisfied by an envelope, so "no envelope"
			// is only observable as the scrape being the entire output.
			expect(printed(log)).toBe(SCRAPE)
		} finally {
			log.mockRestore()
		}
	})
})

// The def→spawn join at the CLI. These wires live in the INPUT argument, which the option-wire
// tests above never looked at: they read `spawnAndWake.mock.calls[0][2]` (the options) and nothing
// read `[1]`, so a call site that rebuilt the input — dropping the def's composed command, or
// pinning the harness — changed what the peer launches with the suite green.
describe('spec:cyberlegion/unit/lifecycle an agent def composes the spawn input', () => {
	const INSTRUCTIONS = 'Look for correctness bugs first.'

	/** A throwaway project whose `.agents/agents/reviewer.md` the name search resolves. `--agent`
	 * resolves relative to the process cwd, so the cwd is what points the search here. */
	function agentProject(): string {
		const dir = mkdtempSync(join(tmpdir(), 'cl-agentdef-'))
		mkdirSync(join(dir, '.git'), { recursive: true })
		mkdirSync(join(dir, '.agents', 'agents'), { recursive: true })
		writeFileSync(
			join(dir, '.agents', 'agents', 'reviewer.md'),
			`---\nmodel: sonnet\nharness: claude\n---\n\n${INSTRUCTIONS}\n`,
		)
		return dir
	}

	async function inAgentProject(run: () => Promise<void>): Promise<void> {
		const before = process.cwd()
		process.chdir(agentProject())
		try {
			await run()
		} finally {
			process.chdir(before)
		}
	}

	it("--agent resolves a def whose harness/model/instructions compose the spawn's launch", async () => {
		await inAgentProject(async () => {
			await cli(['unit', 'spawn', '--agent', 'reviewer', '--task', 't'])
			const input = spawnAndWake.mock.calls[0]?.[1] as { harness?: string; command?: string }
			expect(input.harness).toBe('claude') // the def's own harness, with no --harness given
			// ...and the def's model AND instructions actually reach the launch. Asserting only that a
			// command is present lets a bare `claude` through, which silently discards both.
			expect(input.command).toContain(`--model 'sonnet'`)
			expect(input.command).toContain(INSTRUCTIONS)
		})
	})

	it("an explicit --harness overrides the resolved def's own harness", async () => {
		await inAgentProject(async () => {
			await cli(['unit', 'spawn', '--agent', 'reviewer', '--harness', 'codex', '--task', 't'])
			const input = spawnAndWake.mock.calls[0]?.[1] as { harness?: string; command?: string }
			expect(input.harness).toBe('codex')
			// the override reaches the composed launch too — the codex binary, not claude's
			expect(input.command?.startsWith('codex ')).toBe(true)
		})
	})
})

// spec: unit/lifecycle/lifecycle.feature — `--model`/`--effort` override one launch: flag > def >
// harness default, on a def or a bare --harness alike, and the spawn output reports what launched.
describe('spec:cyberlegion/unit/lifecycle', () => {
	/** A throwaway project holding one def, `.agents/agents/gardener.md`, with the given frontmatter. */
	async function withDef(frontmatter: string, instructions: string, run: () => Promise<void>): Promise<void> {
		const dir = mkdtempSync(join(tmpdir(), 'cl-agentdef-'))
		mkdirSync(join(dir, '.git'), { recursive: true })
		mkdirSync(join(dir, '.agents', 'agents'), { recursive: true })
		writeFileSync(join(dir, '.agents', 'agents', 'gardener.md'), `---\n${frontmatter}\n---\n\n${instructions}\n`)
		const before = process.cwd()
		process.chdir(dir)
		try {
			await run()
		} finally {
			process.chdir(before)
		}
	}

	const launched = () => (spawnAndWake.mock.calls[0]?.[1] as { command?: string } | undefined)?.command ?? ''

	it('--model and --effort on a bare --harness spawn launch with those settings', async () => {
		const log = captureStdout()
		await cli(['unit', 'spawn', '--harness', 'claude', '--model', 'sonnet', '--effort', 'high', '--task', 't'])
		expect(launched()).toContain(`--model 'sonnet'`)
		expect(launched()).toContain(`--effort 'high'`)
		expect(printed(log)).toContain('model: sonnet')
		expect(printed(log)).toContain('effort: high')
	})

	it("--model overrides the resolved def's own model and keeps its instructions", async () => {
		await withDef('harness: claude\nmodel: sonnet', 'check the soil pH first', async () => {
			const log = captureStdout()
			await cli(['unit', 'spawn', '--agent', 'gardener', '--model', 'opus', '--task', 't'])
			expect(launched()).toContain(`--model 'opus'`)
			expect(launched()).not.toContain('sonnet')
			expect(launched()).toContain('check the soil pH first')
			expect(printed(log)).toContain('model: opus')
		})
	})

	it("--effort overrides the resolved def's own effort", async () => {
		await withDef('harness: claude\nmodel: sonnet\neffort: low', 'water daily', async () => {
			const log = captureStdout()
			await cli(['unit', 'spawn', '--agent', 'gardener', '--effort', 'max', '--task', 't'])
			expect(launched()).toContain(`--effort 'max'`)
			expect(launched()).not.toContain(`--effort 'low'`)
			expect(printed(log)).toContain('effort: max')
		})
	})

	it("a def's own model and effort are reported when no flag overrides them", async () => {
		await withDef('harness: claude\nmodel: sonnet\neffort: high', 'water daily', async () => {
			const log = captureStdout()
			await cli(['unit', 'spawn', '--agent', 'gardener', '--task', 't'])
			expect(printed(log)).toContain('model: sonnet')
			expect(printed(log)).toContain('effort: high')
		})
	})

	it('a spawn with no model or effort from any source reports the harness default for both', async () => {
		const log = captureStdout()
		await cli(['unit', 'spawn', '--harness', 'codex', '--task', 't'])
		expect(printed(log)).toContain('model: (harness default)')
		expect(printed(log)).toContain('effort: (harness default)')
	})

	/** A cursor effort with no model launches at the harness default, warns, and says so in the output. */
	function expectEffortNotApplied(log: ReturnType<typeof captureStdout>, err: ReturnType<typeof captureStdout>) {
		expect(spawnAndWake).toHaveBeenCalledOnce()
		expect(launched()).not.toContain('--model')
		expect(launched()).not.toContain('effort=')
		const warned = err.mock.calls.map((c) => String(c[0])).join('\n')
		expect(warned).toMatch(/cursor/)
		expect(warned).toMatch(/"high"/)
		expect(warned).toMatch(/model/)
		expect(warned).not.toMatch(/deprecated/)
		expect(printed(log)).toContain('effort: high (not applied)')
	}

	/** Run the REAL `spawn` behind the mocked `spawnAndWake`, over a fake tmux, and return the launch
	 * line it typed into the new pane: the binary is whatever the source composed, not a test-side copy. */
	async function typedLaunch(
		args: string[],
	): Promise<{ typed: string; agent: { id: string; harness?: string } | undefined }> {
		const actual = await vi.importActual<typeof import('./session.ts')>('./session.ts')
		const primary = mkdtempSync(join(tmpdir(), 'cl-wires-primary-'))
		const cwd = mkdtempSync(join(tmpdir(), 'cl-wires-cwd-'))
		const typed: string[] = []
		const exec = (cmd: string, a: readonly string[]): string | null => {
			if (cmd === 'git') return a.includes('--git-common-dir') ? `${primary}/.git` : null
			const verb = a[0] === '-u' ? a[1] : a[0]
			if (verb === 'split-window' || verb === 'new-window') return '%9\t@1'
			if (verb === 'send-keys' && a.includes('-l')) typed.push(a.at(-1) ?? '')
			return null
		}
		let recorded: { id: string; harness?: string } | undefined
		spawnAndWake.mockImplementation(async (ctx: Parameters<typeof actual.spawn>[0], input: object) => {
			const res = await actual.spawn({ ...ctx, exec, env: { TMUX: 't' } }, {
				...input,
				cwd,
				at: 'pane:right',
			} as Parameters<typeof actual.spawn>[1])
			recorded = res.agent
			return { ...res, rung: true }
		})
		await cli(['unit', 'spawn', ...args])
		return { typed: typed.at(-1) ?? '', agent: recorded }
	}

	function warned(err: ReturnType<typeof captureStdout>): string {
		return err.mock.calls.map((c) => String(c[0])).join('\n')
	}

	it('--effort on a cursor spawn with no model launches at the harness default and says the effort was not applied', async () => {
		const log = captureStdout()
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await cli(['unit', 'spawn', '--harness', 'cursor', '--effort', 'high', '--task', 't'])
		expect(launched()).toMatch(/^cursor-agent/)
		expectEffortNotApplied(log, err)
	})

	it("a cursor def's effort with no model from any source launches at the harness default and says the effort was not applied", async () => {
		await withDef('harness: cursor\neffort: high', 'water daily', async () => {
			const log = captureStdout()
			const err = vi.spyOn(console, 'error').mockImplementation(() => {})
			await cli(['unit', 'spawn', '--agent', 'gardener', '--task', 't'])
			expectEffortNotApplied(log, err)
		})
	})

	it('--effort on a cursor spawn with a model launches the flat model id cursor lists for that level', async () => {
		listCursorModels.mockReturnValueOnce(['gpt-5', 'gpt-5-high'])
		const log = captureStdout()
		await cli(['unit', 'spawn', '--harness', 'cursor', '--model', 'gpt-5', '--effort', 'high', '--task', 't'])
		expect(launched()).toContain(`--model 'gpt-5-high'`)
		expect(printed(log)).toContain('model: gpt-5-high')
		expect(printed(log)).toContain('effort: high')
	})

	it('--effort on a cursor spawn with a model cursor lists no flat id for launches the model without the effort and warns', async () => {
		listCursorModels.mockReturnValueOnce(['gpt-5'])
		const log = captureStdout()
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await cli(['unit', 'spawn', '--harness', 'cursor', '--model', 'gpt-5', '--effort', 'high', '--task', 't'])
		expect(launched()).toContain(`--model 'gpt-5'`)
		expect(launched()).not.toContain('effort=')
		const warned = err.mock.calls.map((c) => String(c[0])).join('\n')
		expect(warned).toMatch(/cursor/)
		expect(warned).toMatch(/"high"/)
		expect(warned).toContain('gpt-5-high')
		expect(warned).not.toMatch(/deprecated/)
		expect(printed(log)).toContain('effort: high (not applied)')
	})

	it('--effort on a grok spawn with no model is a flag on the grok command', async () => {
		grokOnPath.mockReturnValue(true)
		const log = captureStdout()
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await cli(['unit', 'spawn', '--harness', 'grok', '--effort', 'high', '--task', 't'])
		expect(launched()).toMatch(/^grok /)
		expect(launched()).toContain(`--effort 'high'`)
		expect(launched()).not.toContain('--model')
		expect(printed(log)).toContain('effort: high')
		expect(warned(err)).not.toMatch(/not applied/)
		expect(warned(err)).not.toMatch(/deprecated/)
	})

	it('--effort on a cursor spawn with no model launches grok with that effort when the grok executable resolves', async () => {
		grokOnPath.mockReturnValue(true)
		const log = captureStdout()
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await cli(['unit', 'spawn', '--harness', 'cursor', '--effort', 'high', '--task', 't'])
		expect(launched()).toMatch(/^grok /)
		expect(launched()).toContain(`--effort 'high'`)
		expect(printed(log)).toContain('effort: high')
		expect(warned(err)).toMatch(/cursor is deprecated/)
		expect(warned(err)).not.toMatch(/not applied/)
	})

	it('--model and --effort on a grok spawn are flags on the grok command', async () => {
		grokOnPath.mockReturnValue(true)
		const log = captureStdout()
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await cli(['unit', 'spawn', '--harness', 'grok', '--model', 'gpt-5', '--effort', 'high', '--task', 't'])
		expect(launched()).toMatch(/^grok /)
		expect(launched()).toContain(`--model 'gpt-5'`)
		expect(launched()).toContain(`--effort 'high'`)
		expect(printed(log)).toContain('model: gpt-5')
		expect(printed(log)).toContain('effort: high')
		expect(warned(err)).not.toMatch(/deprecated/)
	})

	it('--model and --effort on a cursor spawn launch grok with those flags when the grok executable resolves', async () => {
		grokOnPath.mockReturnValue(true)
		const log = captureStdout()
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await cli(['unit', 'spawn', '--harness', 'cursor', '--model', 'gpt-5', '--effort', 'high', '--task', 't'])
		expect(launched()).toMatch(/^grok /)
		expect(launched()).toContain(`--model 'gpt-5'`)
		expect(launched()).toContain(`--effort 'high'`)
		expect(printed(log)).toContain('model: gpt-5')
		expect(printed(log)).toContain('effort: high')
		expect(warned(err)).toMatch(/cursor is deprecated/)
	})

	it('unit spawn --harness cursor launches cursor-agent and does not say cursor is deprecated when the grok executable does not resolve', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		const { typed, agent } = await typedLaunch(['--harness', 'cursor', '--task', 't'])
		expect(agent?.harness).toBe('cursor')
		expect(typed).toMatch(/ cursor-agent; echo cyberlegion-harness-''exited$/)
		expect(warned(err)).not.toMatch(/deprecated/)
	})

	it('unit spawn --harness grok launches grok when the grok executable resolves', async () => {
		grokOnPath.mockReturnValue(true)
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		const { typed, agent } = await typedLaunch(['--harness', 'grok', '--task', 't'])
		expect(agent?.harness).toBe('grok')
		expect(typed).toMatch(/ grok; echo cyberlegion-harness-''exited$/)
		expect(warned(err)).not.toMatch(/deprecated/)
	})

	it("a grok --agent spawn passes the def's instructions as rules and leaves the brief as the task", async () => {
		grokOnPath.mockReturnValue(true)
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await withDef('harness: grok', 'log every soil reading in metric', async () => {
			const { typed, agent } = await typedLaunch(['--agent', 'gardener', '--task', 'sample the west plots'])
			expect(typed).toMatch(/ grok .*--rules/)
			expect(typed).toContain('log every soil reading in metric')
			expect(new FileStore(space).readBrief(agent?.id as string)).toBe('sample the west plots')
			expect(warned(err)).not.toMatch(/deprecated/)
		})
	})

	it('a cursor --agent spawn passes instructions as rules on grok when the grok executable resolves', async () => {
		grokOnPath.mockReturnValue(true)
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await withDef('harness: cursor', 'log every soil reading in metric', async () => {
			const { typed, agent } = await typedLaunch(['--agent', 'gardener', '--task', 'sample the west plots'])
			expect(typed).toMatch(/ grok .*--rules/)
			expect(typed).toContain('log every soil reading in metric')
			expect(new FileStore(space).readBrief(agent?.id as string)).toBe('sample the west plots')
			expect(warned(err)).toMatch(/cursor is deprecated/)
		})
	})

	it('unit spawn --harness cursor launches grok and says cursor is deprecated when the grok executable resolves', async () => {
		grokOnPath.mockReturnValue(true)
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		const { typed, agent } = await typedLaunch(['--harness', 'cursor', '--task', 't'])
		expect(agent?.harness).toBe('grok')
		expect(typed).toMatch(/ grok; echo cyberlegion-harness-''exited$/)
		expect(warned(err)).toMatch(/cursor is deprecated/)
	})
})

// `service start` composes resolve-or-start around the same spawn wire: it spawns only when this
// caller wins the reservation, binds what it spawned, and hands a failed spawn's reservation back.
describe('spec:cyberlegion/service/lease — `service start` spawns at most once and binds the peer', () => {
	function project(): string {
		const dir = mkdtempSync(join(tmpdir(), 'cl-svc-wires-'))
		execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir })
		return registerProject({ store: new FileStore(space) }, { dir }).id
	}

	/** The spawned peer: pane-less, so its liveness is not probed against a real multiplexer. */
	function spawnsPeer() {
		spawnAndWake.mockImplementation(async () => {
			new FileStore(space).putAgent({
				id: 'p1',
				handle: 'p1',
				harness: 'claude',
				cwd: '/tmp',
				pane: null,
				status: 'active',
				createdAt: 'x',
				lastSeen: 'x',
			})
			return { agent: { id: 'p1', handle: 'p1' }, pane: '%9', launch: 'claude', rung: true }
		})
	}

	it('a vacant service spawns one peer with the spawn flags and binds it; a second start spawns nothing', async () => {
		const prj = project()
		spawnsPeer()
		await cli(['service', 'start', prj, 'controller', '--harness', 'claude', '--task', 'own it', '--no-wake'])
		expect(spawnAndWake).toHaveBeenCalledTimes(1)
		expect(spawnAndWake.mock.calls[0]?.[1]).toMatchObject({ harness: 'claude', task: 'own it' })
		expect(spawnAndWake.mock.calls[0]?.[2]).toMatchObject({ noWake: true })
		expect(new FileStore(space).getServiceLease(prj, 'controller')).toMatchObject({ state: 'active', holder: 'p1' })

		await cli(['service', 'start', prj, 'controller', '--harness', 'claude', '--task', 'own it'])
		expect(spawnAndWake).toHaveBeenCalledTimes(1)
	})

	it('a spawn that throws leaves the service vacant for an immediate retry', async () => {
		const prj = project()
		spawnAndWake.mockRejectedValue(new Error('no multiplexer'))
		await expect(cli(['service', 'start', prj, 'controller', '--harness', 'claude', '--task', 't'])).rejects.toThrow(
			/process\.exit/,
		)
		expect(new FileStore(space).getServiceLease(prj, 'controller')?.state).toBe('vacant')
	})

	const EXITED = {
		agent: { id: 'p1', handle: 'p1', brief: '/hub/data/p1/brief.md' },
		pane: '%9',
		launch: 'claude',
		rung: false,
		trust: 'exited',
		trustBlocked: 'claude in pane %9 exited back to the shell',
	}

	it('a peer whose harness exited is not recorded as the started service', async () => {
		const prj = project()
		spawnAndWake.mockResolvedValue(EXITED)
		await expect(cli(['service', 'start', prj, 'controller', '--harness', 'claude', '--task', 't'])).rejects.toThrow(
			/process\.exit/,
		)
		expect(new FileStore(space).getServiceLease(prj, 'controller')?.state).toBe('vacant')
		process.exitCode = 0
	})

	it('a spawn whose harness exited says to remove the unit, never to nudge the shell', async () => {
		spawnAndWake.mockResolvedValue(EXITED)
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await cli(['unit', 'spawn', '--harness', 'claude', '--task', 't'])
		const said = err.mock.calls.map((c) => String(c[0])).join('\n')
		expect(said).toContain('exited back to the shell')
		expect(said).toContain('cyberlegion unit close p1')
		expect(said).not.toContain('unit nudge')
		expect(process.exitCode).toBe(1)
		process.exitCode = 0
		err.mockRestore()
	})
})

describe('spec:cyberlegion/unit/registry CLI wires', () => {
	// A herdr pane cannot be stood up in-process, so `reconcile` is the seam: the domain test in
	// identity.test.ts proves it fires `onDeprecatedCursor` for a cursor-agent pane that adopts as grok;
	// this proves `unit who --reconcile` wires that callback to stderr and never to stdout.
	it('unit who --reconcile says cursor is deprecated on stderr, not stdout, when reconcile reports the alias', async () => {
		reconcileUnits.mockImplementation((_ctx, opts) => {
			;(opts as { onDeprecatedCursor?: () => void }).onDeprecatedCursor?.()
			return []
		})
		const log = captureStdout()
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await cli(['unit', 'who', '--reconcile'])
		expect(reconcileUnits).toHaveBeenCalledTimes(1)
		expect(err.mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/cursor is deprecated/)
		expect(printed(log)).not.toMatch(/deprecated/)
	})

	it('unit who --reconcile says nothing about cursor when reconcile does not report the alias', async () => {
		const log = captureStdout()
		const err = vi.spyOn(console, 'error').mockImplementation(() => {})
		await cli(['unit', 'who', '--reconcile'])
		expect(err.mock.calls.map((c) => String(c[0])).join('\n')).not.toMatch(/deprecated/)
		expect(printed(log)).not.toMatch(/deprecated/)
	})

	it('who fills unit conversations from the multiplexer before listing (#242)', async () => {
		captureStdout()
		await cli(['unit', 'who'])
		expect(fillConversations).toHaveBeenCalledTimes(1)
	})
})
