import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { type AcquireOptions, gitWorktreeCreator, slotPath } from 'cyber-agentkit/worktrees'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { spawnCommandInput } from './cli-input.ts'
import { DELIVERY_DOORBELL } from './console/doorbell.ts'
import { type AgentRecord, type Exec, type Harness, type IdContext, loadAgent, saveAgent } from './identity.ts'
import {
	clearUnit,
	focusUnit,
	labelFor,
	nudgeUnit,
	readUnit,
	resetCommandFor,
	resolveBrief,
	spawn,
	spawnAndWake,
} from './session.ts'
import { FileStore } from './store/file-store.ts'

/**
 * The worktree library's `acquire`, stood in for: these tests fake git, so no real repository is
 * behind them for the library to survey. The stand-in always creates slot 1 through the creator spawn
 * hands it — the route under test — and records what spawn asked for. Recycling a released worktree
 * and the lease itself are the library's, exercised against real git in `session.lease.test.ts`.
 */
const leases = vi.hoisted(() => ({ acquired: [] as AcquireOptions[], reuse: false }))
vi.mock('./worktree-lease.ts', async (importOriginal) => {
	const original = await importOriginal<typeof import('./worktree-lease.ts')>()
	return {
		...original,
		libraryLeases: {
			async acquire(options: AcquireOptions) {
				leases.acquired.push(options)
				const primary = options.primaryRoot as string
				const path = slotPath(primary, 1)
				// A recycled worktree already exists: the library creates nothing and hands it back.
				if (leases.reuse) {
					return {
						worktree: path,
						leaseId: 'lease-1',
						holder: options.holder,
						reused: true,
						verified: true,
						lingering: [],
					}
				}
				const create = options.create ?? gitWorktreeCreator(options.exec)
				await create({ primaryRoot: primary, path, base: options.base as string, branch: options.branch })
				return {
					worktree: path,
					leaseId: 'lease-1',
					holder: options.holder,
					reused: false,
					verified: true,
					lingering: [],
				}
			},
			release: original.libraryLeases.release,
		},
	}
})

// cyber-mux (>=0.8.0) prefixes every tmux call with `-u`; cyberlegion's own direct tmux calls do not.
// Fakes answer by the tmux verb, wherever it sits.
const tmuxVerb = (args: readonly string[]) => (args[0] === '-u' ? args[1] : args[0])

/**
 * Every path the text names as a LOCATION — a token introduced by a locative cue. Trailing sentence
 * punctuation is stripped; nothing else is.
 *
 * Binding the location is what closes the whole decoration family at once. Bounding the path's edges
 * with a string bar only ever closes the side you thought of: `<path>.bak` (suffix) and
 * `/repo<path>` / `file://<path>` (prefix) are the same defect mirrored, and a bar patched on one
 * side keeps passing the other. A decorated path is simply not the token the cue introduces.
 */
function locatedPaths(text: string): string[] {
	return [...text.matchAll(/\b(?:at|in|from|under)\s+(\S+?)[.,;:!?]?(?=\s|$)/gi)].map((m) => m[1] as string)
}

/**
 * The frozen Then: the doorbell INSTRUCTS the peer to read the brief AT ITS FILE PATH and BEGIN.
 * Order-free — the Then constrains what is said, not the order it is arranged in.
 *
 * The locative requirement is load-bearing, not decoration: keyword conjunction alone
 * (read + brief + begin + path present) is satisfied by the superseded ADR-0027 wake —
 * "Your brief is loaded in context — read it and begin work. <path>" — which tells the peer its
 * context is already populated and leaves the path as unexplained trailing prose. That is the exact
 * failure this contract exists to prevent, so the path must be named AS the brief's location.
 */
function isBriefInstruction(text: string, path: string): boolean {
	return (
		/\bread(?:ing|s)?\b/i.test(text) &&
		/\bbrief\b/i.test(text) &&
		/\bbegin\b/i.test(text) &&
		!/\b(?:do not|don'?t|never|not)\s+begin\b/i.test(text) &&
		// ...and it does not DEFER the beginning. "read your brief at X, then stand by until told to
		// begin" satisfies every keyword above while leaving the peer idle with a brief it has read —
		// the exact failure ADR-0032 removes. This forbids a class of deferral verbs, exactly as the
		// sibling mail doorbell forbids a class of negation verbs; it pins no phrasing.
		!/\b(?:stand\s*by|standby|hold\s+off|hold\s+on|wait|await|pause)\b/i.test(text) &&
		// deferral OF THE BEGINNING specifically — "once you have read your brief, begin work" defers
		// the reading and is conforming, while "begin once I tell you to" defers the work itself. A
		// bare word list rejected both.
		!/\bbegin\b[^.!?]*\b(?:once|when|after|until|unless|before)\b/i.test(text) &&
		locatedPaths(text).includes(path)
	)
}

let store: FileStore
let sent: string[][]
/** Every exec call, in order. `sent` sees only send-keys, so a clause forbidding some OTHER act
 * ("tears nothing down", "focuses nothing") is unfalsifiable against it. */
let allCalls: string[][]
let worktreeAddCalls: string[][]
// The real "primary checkout" — writable, since spawn actually mkdir's the worktree marker under
// it; `git` itself is faked via `fakeExec` below, so no real git repo is required here.
let primaryRoot: string
// The wake names a neutral-path copy of the brief (issue #330), written under the cache dir — kept in
// a temp dir here so no test writes to the real ~/.cache.
let cacheHome: string
const wakeCopy = (agent: { id: string }) => join(cacheHome, 'legion-briefs', `${agent.id}.md`)

beforeEach(() => {
	cacheHome = mkdtempSync(join(tmpdir(), 'cl-cache-'))
	vi.stubEnv('XDG_CACHE_HOME', cacheHome)
	store = new FileStore(join(mkdtempSync(join(tmpdir(), 'cl-')), 'hub'))
	primaryRoot = mkdtempSync(join(tmpdir(), 'cl-primary-'))
	sent = []
	allCalls = []
	worktreeAddCalls = []
	leases.acquired.length = 0
	leases.reuse = false
})

// tmux `open` asks for `#{pane_id}\t#{window_id}` (tab-separated — `OpenedPane.tab` is required).
const fakeExec: Exec = (cmd, args) => {
	allCalls.push([cmd, ...args])
	if (cmd === 'git') {
		if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
		if (args.includes('worktree')) {
			worktreeAddCalls.push(args)
			return ''
		}
		return null
	}
	if (tmuxVerb(args) === 'split-window' || tmuxVerb(args) === 'new-window') return '%9\t@1'
	if (tmuxVerb(args) === 'send-keys') sent.push(args)
	return null
}

function ctx(): IdContext {
	return { store, env: { TMUX: 't', CYBERLEGION_AGENT_ID: 'spawner' }, exec: fakeExec, now: () => 1_700_000_000_000 }
}

/** A herdr backend (one that can create a worktree and open its workspace atomically). */
function herdrExecFor(calls: string[][]): Exec {
	return (cmd, args) => {
		if (cmd === 'git') {
			if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
			if (args.includes('worktree')) return ''
			return null
		}
		calls.push(args)
		if (args[0] === 'worktree' && args[1] === 'create') {
			return JSON.stringify({
				id: 'cli:worktree:create',
				result: {
					root_pane: { pane_id: 'w9:p1', tab_id: 'w9:tT' },
					worktree: { branch: 'b', path: primaryRoot },
					workspace: { workspace_id: 'w9' },
				},
			})
		}
		return null
	}
}

/** The trust step's screen watch with no real waiting: a fake pane's screen never settles, so the
 * watch runs its whole (instant) timeout and reports `unsettled`. */
const NO_TRUST_WAIT = { sleep: async () => {} }

/** Where the `acquire` stand-in leases the worktree: the library's first slot of the repository. */
const leasedPath = (primary = primaryRoot) => slotPath(primary, 1)

/**
 * The frozen conjunct every ring-failure scenario carries: "the peer is still registered AND its
 * worktree and session are still created". The registry half alone is not that clause — a post-hoc
 * rollback keyed on the ring's own warning (tear the pane down and drop the worktree, keep the
 * record) satisfies it while destroying exactly what the caller was promised. So the worktree is
 * observed ON DISK by its own stamped marker, the worktree-creating call is observed as issued, and
 * the opened session is observed through the pane pointer that addresses it.
 */
function expectSpawnEffectIntact(res: { agent: AgentRecord; pane: string }, worktreeCalls: string[][]): void {
	const root = res.agent.worktree?.root
	expect(root).toBeTruthy()
	expect(worktreeCalls.some((c) => c.includes('worktree') && c.includes('add'))).toBe(true)
	expect(existsSync(join(root as string, '.agents', 'cyberlegion', 'config.json'))).toBe(true)
	expect(loadAgent(store, res.agent.id)).toBeTruthy()
	expect(store.resolvePaneId(res.pane)).toBe(res.agent.id)
}

const EXIT_ECHO = "; echo cyberlegion-harness-''exited"

describe('spawn opens a pane + pre-registers the peer', () => {
	it('registers the peer (active, pane, spawnedBy) and writes its brief', async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 'reply to alice', handle: 'bob', at: 'pane:right' })
		expect(res.pane).toBe('%9')
		const rec = loadAgent(store, res.agent.id)
		// `active` outright — there is no intermediate `spawning` status and nothing later flips it
		// (the SessionStart hook injects no brief and mutates no status).
		expect(rec).toMatchObject({ harness: 'claude', status: 'active', spawnedBy: 'spawner' })
		expect(rec?.pane).toEqual({ mux: 'tmux', id: '%9', server: 't' })
		expect(store.resolvePaneId('%9')).toBe(res.agent.id)
		expect(store.readBrief(res.agent.id)).toBe('reply to alice')
	})

	// The wire the impl gate caught unbound: the doorbell must name THE PEER'S OWN brief file path,
	// derived from the record spawn just wrote. Testing `wakeSpawn` with a hand-supplied path proves
	// only that it echoes a string — it stays green when the call site passes '' or the brief's body.
	it("the first-turn doorbell names the peer's own brief file path, never the brief body", async () => {
		const TASK = 'reply to alice about the migration'
		// The ring probes the pane's liveness before typing; the shared fakeExec answers neither probe,
		// so it would abort as "pane gone" before sending anything. Answer them here only.
		const wakeExec: Exec = (cmd, args) => {
			if (cmd === 'tmux' && tmuxVerb(args) === 'list-panes') return '%9'
			if (cmd === 'tmux' && tmuxVerb(args) === 'has-session') return ''
			return fakeExec(cmd, args)
		}
		const res = await spawnAndWake(
			{ ...ctx(), exec: wakeExec },
			{ harness: 'claude', task: TASK, handle: 'bob', at: 'pane:right' },
			// One attempt: the ring will not verify a taken turn against a fake pane, and does not need
			// to — the doorbell is typed before verification, and its CONTENT is what this test binds.
			{ nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		const typed = sent.flat().join(' ')
		// It is an INSTRUCTION to read AND to begin, not a bare path — asserted on the text that
		// actually reached the pane, since spawnAndWake could otherwise bypass spawnDoorbell. The
		// "then begin" half matters: a doorbell saying "read your brief at X, then wait" satisfies a
		// read-only bar while contradicting the contract.
		expect(isBriefInstruction(typed, wakeCopy(res.agent))).toBe(true)
		// ...and the path it names must be where the brief ACTUALLY IS. Asserting only that the text
		// contains `res.agent.brief` is a self-set bar — that field is written by the very code under
		// test, and the store keys briefs by agent id, so the two can diverge and the peer gets rung
		// with a path to a file that is not there (the exact failure ADR-0032 exists to prevent).
		expect(res.agent.brief).toBeTruthy()
		expect(typed).toContain(wakeCopy(res.agent))
		expect(typed).not.toContain(res.agent.brief as string)
		expect(readFileSync(wakeCopy(res.agent), 'utf8')).toBe(TASK)
		// Containment alone is too weak: a doorbell naming a DECORATED superstring of the real path
		// ("<brief>.bak", or the path shell-quoted) contains it while pointing at a file that does
		// not exist. Pull the path back out of the doorbell text and read it.
		// It rings THE PEER'S pane. Asserting on the concatenated argv sees what was typed but never
		// where — `clear` binds its own pane this way and the spawn ring did not, so retargeting the
		// ring to any other pane stayed green.
		// located by the path it names, not by word order — "your brief … read it" is as conforming
		// as "read your brief at …", and a locator that assumed one ordering failed as if the TARGET
		// were wrong.
		const ring = sent.find((a) => a.includes('-l') && a.some((x) => x.includes(wakeCopy(res.agent))))
		expect(ring ? ring[ring.indexOf('-t') + 1] : undefined).toBe(res.pane)
		expect(readFileSync(res.agent.brief as string, 'utf8')).toBe(TASK)
		// ...and the brief's body is never typed into the pane, only its path
		expect(typed).not.toContain(TASK)
		expect(store.readBrief(res.agent.id)).toBe(TASK)
	})

	it('a first-turn ring that never completes is reported as a warning, not a failed spawn', async () => {
		const TASK = 'reply to alice about the migration'
		// a pane that keeps the doorbell staged forever — the ring exhausts its cap
		let staged = ''
		const stuckExec: Exec = (cmd, args) => {
			if (cmd === 'tmux' && tmuxVerb(args) === 'list-panes') return '%9'
			if (cmd === 'tmux' && tmuxVerb(args) === 'has-session') return ''
			// the pane echoes back whatever was typed and never consumes it — a booting harness
			if (cmd === 'tmux' && tmuxVerb(args) === 'capture-pane') return `> ${staged}`
			if (cmd === 'tmux' && tmuxVerb(args) === 'send-keys' && args.includes('-l')) staged = args.at(-1) ?? ''
			return fakeExec(cmd, args)
		}
		const res = await spawnAndWake(
			{ ...ctx(), exec: stuckExec },
			{ harness: 'claude', task: TASK, handle: 'bob', at: 'pane:right' },
			{ nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		// the spawn LANDED — worktree, session and record are the guaranteed effect
		expectSpawnEffectIntact(res, worktreeAddCalls)
		expect(store.readBrief(res.agent.id)).toBe(TASK)
		// ...and the un-taken turn is REPORTED rather than swallowed. Without this the whole chain
		// from a failed ring to the operator is unfalsifiable: a peer that never took its first turn
		// looks identical to one that did.
		expect(res.rung).toBe(false)
		expect(res.warning).toBeTruthy()
	})

	it('a ring against a pane the backend reports as gone never fails the spawn', async () => {
		// The shared fakeExec answers no liveness probe, so `nudge` rejects the pane up front as gone —
		// a DIFFERENT failure from the retry-cap exhaustion above, and one that reaches the catch by a
		// different route. Both must degrade to a warning; an implementation that only guarded the cap
		// would throw here and lose a spawn that had already landed.
		const TASK = 'seal the north greenhouse vents'
		const res = await spawnAndWake(
			ctx(),
			{ harness: 'claude', task: TASK, at: 'pane:right' },
			{
				nudgeOpts: { attempts: 1, sleep: async () => {} },
				trustOpts: NO_TRUST_WAIT,
			},
		)
		expectSpawnEffectIntact(res, worktreeAddCalls) // the spawn landed in full
		expect(store.readBrief(res.agent.id)).toBe(TASK)
		expect(res.rung).toBe(false)
		expect(res.warning).toMatch(/no longer exists/) // reported as the gone pane, not swallowed
	})

	it('a ring with no session backend left to resolve never fails the spawn', async () => {
		// The backend goes away BETWEEN the open and the ring, so `selectSessionAdapter` — resolved
		// lazily inside the ring — throws. That throw is outside `nudge` entirely, so a catch wrapped
		// only around the nudge call would let it escape and fail a spawn that already landed.
		let opened = false
		const vanishingExec: Exec = (cmd, args) => {
			// the ancestry probe is the only mux signal (no $TMUX hint), and it stops naming tmux once
			// the pane has been opened
			if (cmd === 'ps') return opened ? '1 bash' : '1 tmux'
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('worktree')) {
					worktreeAddCalls.push(args)
					return ''
				}
				return null
			}
			if (tmuxVerb(args) === 'split-window' || tmuxVerb(args) === 'new-window') {
				opened = true
				return '%9\t@1'
			}
			if (tmuxVerb(args) === 'send-keys') sent.push(args)
			return null
		}
		const TASK = 'seal the north greenhouse vents'
		const res = await spawnAndWake(
			{ store, env: {}, exec: vanishingExec, now: () => 1 },
			{ harness: 'claude', task: TASK, at: 'pane:right' },
			{ nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		expectSpawnEffectIntact(res, worktreeAddCalls)
		expect(store.readBrief(res.agent.id)).toBe(TASK)
		expect(res.rung).toBe(false)
		expect(res.warning).toMatch(/session backend/) // the unresolvable backend is what is reported
	})

	it('--no-wake spawns and writes the brief file but delivers no first-turn doorbell', async () => {
		const TASK = 'reply to alice about the migration'
		const wakeExec: Exec = (cmd, args) => {
			if (cmd === 'tmux' && tmuxVerb(args) === 'list-panes') return '%9'
			if (cmd === 'tmux' && tmuxVerb(args) === 'has-session') return ''
			return fakeExec(cmd, args)
		}
		const res = await spawnAndWake(
			{ ...ctx(), exec: wakeExec },
			{ harness: 'claude', task: TASK, handle: 'bob', at: 'pane:right' },
			{ noWake: true, nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		// nothing rung — and nothing typed at ANY pane beyond the launch command itself. Asserting
		// only that the brief path is absent leaves a doorbell worded some other way undetected.
		expect(res.rung).toBe(false)
		expect(sent.flat().join(' ')).not.toContain(res.agent.brief)
		expect(sent).toEqual([
			['-u', 'send-keys', '-t', '%9', '-l', `CYBER_MUX=tmux CYBER_MUX_PANE=$TMUX_PANE claude${EXIT_ECHO}`],
			['-u', 'send-keys', '-t', '%9', 'Enter'],
		])
		// ...but the spawn itself still landed in full: registered peer, pane, brief on disk
		expect(loadAgent(store, res.agent.id)).toBeTruthy()
		expect(res.pane).toBe('%9')
		expect(store.readBrief(res.agent.id)).toBe(TASK)
	})

	it('records no spawnedBy at all when the caller is itself no registered unit', async () => {
		// No `$CYBERLEGION_AGENT_ID` and no pane pointer — the caller cannot name itself. The field must
		// be ABSENT, not an empty string and not a fabricated parent: `spawnedBy` is what the owner-mail
		// gate reads (mail/surface), so an empty-string parent would silently demote every unit spawned
		// by an unregistered human into a "spawned unit" that never surfaces owner mail.
		const res = await spawn(
			{ store, env: { TMUX: 't' }, exec: fakeExec, now: () => 1 },
			{ harness: 'claude', task: 't' },
		)
		const rec = loadAgent(store, res.agent.id)
		expect(rec?.status).toBe('active')
		expect(Object.hasOwn(rec as object, 'spawnedBy')).toBe(false)
	})

	it('--handle names the unit on its own record', async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 't', handle: 'vinekeeper', at: 'pane:right' })
		expect(loadAgent(store, res.agent.id)?.handle).toBe('vinekeeper')
	})

	it("with no --handle, the handle defaults to the unit's 6-character short id", async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 't', at: 'pane:right' })
		expect(loadAgent(store, res.agent.id)?.handle).toBe(res.agent.id.slice(0, 6))
	})

	it('takes the brief from a file too', async () => {
		const bf = join(store.root, '..', 'brief.txt')
		writeFileSync(bf, 'from file')
		const res = await spawn(ctx(), { harness: 'codex', briefFile: bf, at: 'pane:right' })
		expect(store.readBrief(res.agent.id)).toBe('from file')
	})

	it('resolveBrief reads --task - from stdin, and --task text / --brief-file too', async () => {
		const bf = join(store.root, '..', 'b2.txt')
		writeFileSync(bf, 'file brief')
		expect(resolveBrief({ task: '-' }, () => 'stdin brief')).toBe('stdin brief')
		expect(resolveBrief({ task: 'inline' })).toBe('inline')
		expect(resolveBrief({ briefFile: bf })).toBe('file brief')
		expect(resolveBrief({})).toBeNull()
	})
})

// spec: unit/lifecycle/lifecycle.feature — cursor cannot take a def's instructions on its command
// line, so spawn writes them in front of the brief under their own heading; claude and codex keep
// them in the launch, so their brief is the task alone. Bound end to end: def file → the CLI's
// spawn input → spawn → the brief file on disk.
describe('spec:cyberlegion/unit/lifecycle', () => {
	const INSTRUCTIONS = 'Cite the source of every figure.'
	const TASK = 'draft the quarterly summary'

	async function spawnDef(harness: string): Promise<{ brief: string | undefined; launch: string }> {
		const dir = mkdtempSync(join(tmpdir(), 'cl-brief-def-'))
		const file = join(dir, 'writer.md')
		writeFileSync(file, `---\nname: writer\nharness: ${harness}\n---\n\n${INSTRUCTIONS}\n`)
		const { input } = spawnCommandInput({ agentFile: file, task: TASK })
		const res = await spawn(ctx(), { ...input, at: 'pane:right' })
		return { brief: store.readBrief(res.agent.id), launch: res.launch }
	}

	it("a cursor --agent spawn writes the def's instructions in front of the brief under their own heading", async () => {
		const { brief, launch } = await spawnDef('cursor')
		expect(brief).toBe(`## Agent instructions\n\n${INSTRUCTIONS}\n\n## Brief\n\n${TASK}`)
		expect(launch).not.toContain(INSTRUCTIONS)
	})

	it("a claude --agent spawn's brief file holds the task alone", async () => {
		expect((await spawnDef('claude')).brief).toBe(TASK)
	})
})

describe('per-harness launch', () => {
	it("a spawn with no --agent launches the harness's own default binary, unadorned", async () => {
		// No def resolved, so no `input.command` is composed in: the reported launch is the bare
		// mapped binary, carrying neither of the two flags a def would add.
		const res = await spawn(ctx(), { harness: 'claude', task: 'seal the north greenhouse vents', at: 'pane:right' })
		expect(res.launch).toBe('claude')
		expect(res.launch).not.toContain('--model')
		expect(res.launch).not.toContain('--append-system-prompt')
		// ...and it is the unadorned binary that reaches the pane, not merely what the result reports
		const typed = sent.find((a) => a.includes('-l'))?.at(-1) ?? ''
		expect(typed).toBe(`CYBER_MUX=tmux CYBER_MUX_PANE=$TMUX_PANE claude${EXIT_ECHO}`)
	})

	it.each([
		['claude', 'claude'],
		['cursor', 'cursor-agent'],
		['codex', 'codex'],
	])('starts the %s pane with its own CLI', async (harness, launch) => {
		const res = await spawn(ctx(), { harness, task: 't', at: 'pane:right' })
		expect(res.launch).toBe(launch)
		// The mux fast-path env is prefixed onto the typed launch command, so the spawned peer
		// inherits it and never re-runs its own ancestry discovery. cyber-mux's `submit(text)` composes
		// two tmux calls (no atomic literal-text-plus-Enter primitive): a literal `-l` type, then a
		// bare Enter.
		expect(sent.at(-2)).toEqual([
			'-u',
			'send-keys',
			'-t',
			'%9',
			'-l',
			`CYBER_MUX=tmux CYBER_MUX_PANE=$TMUX_PANE ${launch}${EXIT_ECHO}`,
		])
		expect(sent.at(-1)).toEqual(['-u', 'send-keys', '-t', '%9', 'Enter'])
	})
})

// The def→launch join's LAST link: resolveSpawnLaunch is bound in agentdef/realize.test.ts, but
// nothing carried its `command` through spawn to the pane, so dropping `input.command ??` — which
// launches a bare `claude` and silently discards the def's model and instructions — stayed green.
describe('a caller-supplied launch command reaches the pane', () => {
	it('types the composed command, not the harness default', async () => {
		const composed = `claude --model 'sonnet' --append-system-prompt 'Look for correctness bugs first.'`
		const res = await spawn(ctx(), { harness: 'claude', command: composed, task: 't', at: 'pane:right' })
		expect(res.launch).toBe(composed)
		const typed = sent.find((a) => a.includes('-l'))?.at(-1) ?? ''
		expect(typed).toContain(composed) // the def's model and instructions actually reach the pane
		expect(typed).not.toBe(`CYBER_MUX=tmux CYBER_MUX_PANE=$TMUX_PANE claude${EXIT_ECHO}`) // not the bare default
	})
})

describe("spawn records the launch command on the peer's record", () => {
	it('records the launch the spawn reports, so restart can relaunch the unit the same way', async () => {
		const composed = "claude --model 'opus'"
		const res = await spawn(ctx(), { harness: 'claude', command: composed, task: 't', at: 'pane:right' })
		expect(loadAgent(store, res.agent.id)?.launch).toBe(res.launch)
		expect(res.launch).toBe(composed)
	})
})

describe('spawn errors', () => {
	it('an unmapped --harness errors without opening a worktree or session', async () => {
		await expect(spawn(ctx(), { harness: 'grok', task: 't' })).rejects.toThrow(/launch map/)
		// ...and it errors BEFORE anything is opened — no worktree created, no session launched, and
		// no half-registered record left behind for `who`/`prune` to trip over
		expect(worktreeAddCalls).toEqual([])
		expect(sent).toEqual([])
		expect(allCalls.filter((c) => ['split-window', 'new-window'].includes(tmuxVerb(c.slice(1))))).toEqual([])
		expect(store.listAgents()).toEqual([])
	})
	it('errors when no brief source is supplied, creating and registering nothing', async () => {
		await expect(spawn(ctx(), { harness: 'claude' })).rejects.toThrow(/brief/)
		expect(worktreeAddCalls).toEqual([])
		expect(sent).toEqual([])
		expect(store.listAgents()).toEqual([])
	})
	it('errors when neither tmux nor herdr is detected', async () => {
		const noBackend: IdContext = { store, env: {}, exec: fakeExec }
		await expect(spawn(noBackend, { harness: 'claude', task: 't' })).rejects.toThrow(/tmux/)
	})
})

describe('spawn creates a real worktree unit, sibling to the primary checkout (not the global hub)', () => {
	it('creates a git worktree distinct from the primary checkout and opens the session there', async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 't', at: 'pane:right' })
		expect(res.agent.worktree?.root).toBe(leasedPath())
		expect(res.agent.cwd).toBe(leasedPath())
		// git worktree add ran against the primary root, not the unit path
		const addCall = worktreeAddCalls[0]!
		expect(addCall).toEqual(expect.arrayContaining(['-C', primaryRoot, 'worktree', 'add']))
	})

	it("never nests the default worktree inside the primary checkout's own tree", async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 't', at: 'pane:right' })
		expect(res.agent.worktree?.root.startsWith(`${resolve(primaryRoot)}/`)).toBe(false)
	})

	it('leases the worktree from the library for the unit, on its branch and base', async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 't', handle: 'bob', base: 'main', at: 'pane:right' })
		expect(leases.acquired).toHaveLength(1)
		expect(leases.acquired[0]).toMatchObject({
			primaryRoot,
			holder: `cyberlegion:${res.agent.id}`,
			branch: `cyberlegion/unit-${res.agent.id}`,
			base: 'main',
			// The marker spawn stamps is not the unit's work, so it never keeps a released worktree from reuse.
			ignore: ['.agents/cyberlegion/config.json'],
		})
		// The record carries the lease, so close can give it back.
		expect(res.agent.worktree?.lease).toEqual({ leaseId: 'lease-1', holder: `cyberlegion:${res.agent.id}` })
		expect(res.reused).toBe(false)
		// The library names the worktree; a --handle does not.
		expect(res.agent.worktree?.root.includes('bob')).toBe(false)
	})

	it('a --worktree-path spawn bypasses the library and holds no lease', async () => {
		const custom = join(dirname(primaryRoot), `outside-${basename(primaryRoot)}`)
		const res = await spawn(ctx(), { harness: 'claude', task: 't', worktreePath: custom, at: 'pane:right' })
		expect(leases.acquired).toHaveLength(0)
		expect(res.agent.worktree?.lease).toBeUndefined()
		expect(res.reused).toBeUndefined()
	})

	it('opens the tmux pane with -c set to the new worktree root, not the caller cwd', async () => {
		const openCalls: string[][] = []
		const exec: Exec = (cmd, args) => {
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('worktree')) return ''
				return null
			}
			if (tmuxVerb(args) === 'split-window') {
				openCalls.push(args)
				return '%9\t@1'
			}
			return null
		}
		await spawn({ store, env: { TMUX: 't' }, exec, now: () => 1 }, { harness: 'claude', task: 't', at: 'pane:right' })
		expect(openCalls[0]).toEqual([
			'-u',
			'split-window',
			'-d',
			'-h',
			'-c',
			leasedPath(),
			'-P',
			'-F',
			'#{pane_id}\t#{window_id}',
		])
	})

	it('accepts an explicit --branch and --worktree-path', async () => {
		const custom = join(store.root, '..', 'custom-unit')
		const res = await spawn(ctx(), {
			harness: 'claude',
			task: 't',
			branch: 'my-branch',
			worktreePath: custom,
			at: 'pane:right',
		})
		// ...and the primary checkout of its repository, so a close run from any other repository can
		// still find where git registered it once its directory is gone.
		expect(res.agent.worktree).toEqual({ root: resolve(custom), branch: 'my-branch', primaryRoot })
		const addCall = worktreeAddCalls[0]!
		expect(addCall).toEqual(['-C', primaryRoot, 'worktree', 'add', '--quiet', '-b', 'my-branch', custom, 'HEAD'])
	})

	it('opens the session in an explicit --worktree-path and records that root', async () => {
		// The accepted half of the primary-checkout refusal: a path OUTSIDE the primary is created,
		// the session's cwd follows it, and the record carries it — so the refusal below is a real
		// gate rather than a path that never worked.
		const custom = join(dirname(primaryRoot), `outside-${basename(primaryRoot)}`)
		const openCalls: string[][] = []
		const exec: Exec = (cmd, args) => {
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('worktree')) {
					worktreeAddCalls.push(args)
					return ''
				}
				return null
			}
			if (tmuxVerb(args) === 'split-window') {
				openCalls.push(args)
				return '%9\t@1'
			}
			return null
		}
		const res = await spawn(
			{ store, env: { TMUX: 't' }, exec, now: () => 1 },
			{ harness: 'claude', task: 't', worktreePath: custom, at: 'pane:right' },
		)
		expect(worktreeAddCalls[0]).toContain(custom) // created THERE
		expect(openCalls[0]).toContain(resolve(custom)) // ...and the session's own cwd is that path
		expect(loadAgent(store, res.agent.id)?.worktree?.root).toBe(resolve(custom))
	})

	it('defaults the branch to cyberlegion/unit-<id>, and creates the worktree ON it', async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 't', at: 'pane:right' })
		expect(res.agent.worktree?.branch).toBe(`cyberlegion/unit-${res.agent.id}`)
		// ...and the default actually reaches `git worktree add -b`. The record's own branch field is
		// written from the same local as the git call, but only on the plain route's success path: a
		// default resolved after the add — or an add that omitted `-b` entirely and let git infer a
		// branch — leaves the record naming a branch the worktree was never created on.
		expect(worktreeAddCalls[0]).toEqual(
			expect.arrayContaining(['worktree', 'add', '-b', `cyberlegion/unit-${res.agent.id}`]),
		)
	})

	it('stamps the new worktree-unit with its own tracked marker so it self-detects', async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 't', at: 'pane:right' })
		const marker = join(res.agent.worktree!.root, '.agents', 'cyberlegion', 'config.json')
		expect(existsSync(marker)).toBe(true)
	})
})

describe('refusing the primary checkout', () => {
	it('throws a clear error rather than opening a session in the primary', async () => {
		// Driven through the shared fakeExec so the refusal's second clause is checkable: it must
		// throw AND open nothing. A local recording-nothing exec can only see that it threw.
		await expect(
			spawn(
				{ store, env: { TMUX: 't' }, exec: fakeExec, now: () => 1 },
				{ harness: 'claude', task: 't', worktreePath: primaryRoot },
			),
		).rejects.toThrow(/primary checkout/)
		expect(sent).toHaveLength(0) // and no session is opened
		// ...no worktree was added at that path, and nothing was registered. The refusal's whole point
		// is WHEN it fires: an assert placed after `git worktree add` still throws while leaving a
		// stranded worktree and a record nothing rolls back.
		expect(worktreeAddCalls).toEqual([])
		expect(store.listAgents()).toEqual([])
	})
})

describe('spawn picks its worktree-creation route from the backend AND the placement', () => {
	/** A herdr backend with worktree-creation capability, recording git and herdr calls separately. */
	function herdrRouteExec(gitCalls: string[][], herdrCalls: string[][], worktreeRoot: string): Exec {
		return (cmd, args) => {
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('worktree')) {
					gitCalls.push(args)
					return ''
				}
				return null
			}
			herdrCalls.push(args)
			if (args[0] === 'worktree' && args[1] === 'create') {
				return JSON.stringify({
					result: {
						root_pane: { pane_id: 'w9:p1', tab_id: 'w9:tT' },
						worktree: { branch: args[args.indexOf('--branch') + 1], path: worktreeRoot },
						workspace: { workspace_id: 'w9' },
					},
				})
			}
			if (args[0] === 'tab' && args[1] === 'create') {
				return JSON.stringify({ result: { root_pane: { pane_id: 'w3:pT', tab_id: 'w3:pT' } } })
			}
			return null
		}
	}

	it('a workspace spawn on a backend with NO worktree creation takes the plain route', async () => {
		// tmux offers no atomic worktree-and-workspace call, so the same `workspace` placement that
		// takes the atomic route on herdr must fall back to `git worktree add` plus a separate open.
		// Without this case an implementation keyed only on the placement passes every herdr test.
		const openCalls: string[][] = []
		const exec: Exec = (cmd, args) => {
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('worktree')) {
					worktreeAddCalls.push(args)
					return ''
				}
				return null
			}
			if (tmuxVerb(args) === 'new-window') {
				openCalls.push(args)
				return '%42\t@2'
			}
			return null
		}
		const res = await spawn(
			{ store, env: { CYBER_MUX: 'tmux' }, exec, now: () => 1 },
			{ harness: 'claude', task: 't', at: 'workspace' },
		)
		expect(worktreeAddCalls[0]).toEqual(expect.arrayContaining(['-C', primaryRoot, 'worktree', 'add']))
		// ...and the session is opened by a SEPARATE call whose cwd is that worktree
		expect(openCalls).toHaveLength(1)
		expect(openCalls[0]).toContain(res.agent.worktree?.root)
	})

	it('a tab placement takes the plain route even on a backend that CAN create worktrees', async () => {
		// The guard is compound — atomic route iff the backend offers creation AND the placement is
		// `workspace`. This is the half the herdr-workspace case cannot see.
		const gitCalls: string[][] = []
		const herdrCalls: string[][] = []
		await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec: herdrRouteExec(gitCalls, herdrCalls, ''), now: () => 1 },
			{ harness: 'claude', task: 't', at: 'tab' },
		)
		expect(gitCalls.some((c) => c.includes('worktree') && c.includes('add'))).toBe(true)
		expect(herdrCalls[0]!.slice(0, 2)).toEqual(['tab', 'create']) // a separate open
		expect(herdrCalls.some((c) => c[0] === 'worktree' && c[1] === 'create')).toBe(false)
	})

	it('stamps the tracked cyberlegion marker on the worktree the ATOMIC route created too', async () => {
		// The plain route's marker is covered above. The atomic route writes the worktree through the
		// backend, so it needs its own stamp — a spawned unit with no marker cannot self-detect the
		// hub until its state is committed.
		const gitCalls: string[][] = []
		const herdrCalls: string[][] = []
		// unique per test run: `dirname(primaryRoot)` is the shared tmp dir, so a fixed name here
		// survives between runs and a marker left by an earlier run makes the assertion unfalsifiable
		const worktreeRoot = join(dirname(primaryRoot), `atomic-marker-${basename(primaryRoot)}`)
		const res = await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec: herdrRouteExec(gitCalls, herdrCalls, worktreeRoot), now: () => 1 },
			{ harness: 'claude', task: 't', at: 'workspace' },
		)
		expect(herdrCalls[0]!.slice(0, 2)).toEqual(['worktree', 'create']) // the atomic route ran
		expect(gitCalls).toEqual([]) // ...and no separate git worktree add
		expect(existsSync(join(res.agent.worktree!.root, '.agents', 'cyberlegion', 'config.json'))).toBe(true)
	})
})

describe('the primary-checkout refusal opens nothing, on either worktree path', () => {
	// The frozen Then is "no session is opened". The tmux path adds the worktree, THEN asserts, then
	// opens — so it happens to honor it. The herdr path creates the worktree and opens its workspace
	// in ONE atomic call, so a check placed after that call has already stranded a pane. Only a
	// backend-with-worktree fixture can tell the two apart, and none existed.
	it('refuses before the backend creates a worktree or opens a workspace', async () => {
		const calls: string[][] = []
		await expect(
			spawn(
				{ store, env: { CYBER_MUX: 'herdr' }, exec: herdrExecFor(calls), now: () => 1 },
				{ harness: 'claude', task: 't', worktreePath: primaryRoot },
			),
		).rejects.toThrow(/primary checkout/)
		expect(calls.filter((c) => c[0] === 'worktree' && c[1] === 'create')).toEqual([])
		expect(calls.filter((c) => c[0] === 'tab' || c[0] === 'workspace')).toEqual([])
		expect(store.listAgents()).toEqual([]) // ...and no unit is registered on this route either
	})
})

describe('--cwd spawns into an existing directory, creating no worktree', () => {
	it('opens the session in that directory and registers it with no created worktree', async () => {
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-existing-'))
		const res = await spawn(ctx(), { harness: 'claude', task: 't', cwd: existingDir, at: 'pane:right' })
		expect(worktreeAddCalls).toHaveLength(0)
		expect(res.agent.cwd).toBe(resolve(existingDir))
		expect(res.agent.worktree).toBeNull()
		const rec = loadAgent(store, res.agent.id)
		expect(rec?.cwd).toBe(resolve(existingDir))
		expect(rec?.worktree).toBeNull()
	})

	it('--cwd into a directory in no repository records no shared worktree', async () => {
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-existing-'))
		const res = await spawn(ctx(), { harness: 'claude', task: 't', cwd: existingDir, at: 'pane:right' })
		const rec = loadAgent(store, res.agent.id)
		expect(rec?.worktree).toBeNull()
		expect(rec?.sharedWorktree).toBeUndefined()
	})

	it('--cwd into a worktree another unit owns records it as a shared worktree naming its owner', async () => {
		const linked = mkdtempSync(join(tmpdir(), 'cl-linked-'))
		const sub = join(linked, 'packages', 'x')
		mkdirSync(sub, { recursive: true })
		const ownerWorktree = { root: linked, branch: 'fix/login', primaryRoot, lease: { leaseId: 'l1', holder: 'h' } }
		saveAgent(store, {
			id: 'owner1',
			handle: 'owner',
			harness: 'claude',
			cwd: linked,
			worktree: ownerWorktree,
			pane: null,
			status: 'active',
			createdAt: '2026-01-01T00:00:00.000Z',
			lastSeen: '2026-01-01T00:00:00.000Z',
		})
		// git answered as if `sub` sits inside the linked worktree `linked` of the repository at primaryRoot
		const exec: Exec = (cmd, args) => {
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('--show-toplevel')) return args[0] === '-C' && args[1] === resolve(sub) ? linked : null
				if (args.includes('--abbrev-ref')) return 'fix/login'
				return null
			}
			return fakeExec(cmd, args)
		}
		const res = await spawn({ ...ctx(), exec }, { harness: 'claude', task: 't', cwd: sub, at: 'pane:right' })
		expect(worktreeAddCalls).toHaveLength(0)
		const rec = loadAgent(store, res.agent.id)
		expect(rec?.worktree).toBeNull()
		expect(rec?.sharedWorktree).toEqual({ root: linked, branch: 'fix/login', primaryRoot, owner: 'owner1' })
		expect(loadAgent(store, 'owner1')?.worktree).toEqual(ownerWorktree)
	})

	it('opens the tmux pane with -c set to the given directory', async () => {
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-existing-'))
		const openCalls: string[][] = []
		const exec: Exec = (cmd, args) => {
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				return null
			}
			if (tmuxVerb(args) === 'split-window') {
				openCalls.push(args)
				return '%9\t@1'
			}
			return null
		}
		await spawn(
			{ store, env: { TMUX: 't' }, exec, now: () => 1 },
			{ harness: 'claude', task: 't', cwd: existingDir, at: 'pane:right' },
		)
		expect(openCalls[0]).toEqual([
			'-u',
			'split-window',
			'-d',
			'-h',
			'-c',
			resolve(existingDir),
			'-P',
			'-F',
			'#{pane_id}\t#{window_id}',
		])
	})

	it('throws when the --cwd directory does not exist, opening nothing', async () => {
		const missing = join(primaryRoot, 'does-not-exist')
		await expect(spawn(ctx(), { harness: 'claude', task: 't', cwd: missing })).rejects.toThrow(/must already exist/)
		expect(sent).toHaveLength(0)
		expect(worktreeAddCalls).toHaveLength(0)
		expect(store.listAgents()).toEqual([]) // and no half-registered record survives the refusal
	})

	it('refuses the primary checkout the same as a created worktree', async () => {
		await expect(spawn(ctx(), { harness: 'claude', task: 't', cwd: primaryRoot })).rejects.toThrow(/primary checkout/)
		expect(sent).toHaveLength(0)
		expect(worktreeAddCalls).toHaveLength(0)
		expect(store.listAgents()).toEqual([])
	})

	it('is mutually exclusive with --worktree-path', async () => {
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-existing-'))
		await expect(
			spawn(ctx(), { harness: 'claude', task: 't', cwd: existingDir, worktreePath: join(existingDir, 'wt') }),
		).rejects.toThrow(/cannot combine/)
		expect(worktreeAddCalls).toHaveLength(0)
		expect(sent).toHaveLength(0)
		expect(store.listAgents()).toEqual([])
	})

	it('is mutually exclusive with --branch', async () => {
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-existing-'))
		await expect(
			spawn(ctx(), { harness: 'claude', task: 't', cwd: existingDir, branch: 'some-branch' }),
		).rejects.toThrow(/cannot combine/)
		expect(worktreeAddCalls).toHaveLength(0)
		expect(sent).toHaveLength(0)
		expect(store.listAgents()).toEqual([])
	})
})

describe('--repo creates the worktree from the named repository, not the caller cwd', () => {
	/** A git that answers for `otherRoot` only when asked with `-C` inside it, and for the caller's
	 * own repository (`primaryRoot`) otherwise — so a spawn that ignored --repo lands in the wrong one. */
	function repoExec(otherRoot: string): Exec {
		return (cmd, args) => {
			allCalls.push([cmd, ...args])
			if (cmd === 'git') {
				const at = args[0] === '-C' ? args[1] : undefined
				if (args.includes('--git-common-dir')) {
					if (at === undefined) return `${primaryRoot}/.git`
					return at.startsWith(otherRoot) ? `${otherRoot}/.git` : null
				}
				if (args.includes('worktree')) {
					worktreeAddCalls.push(args)
					return ''
				}
				return null
			}
			if (tmuxVerb(args) === 'split-window' || tmuxVerb(args) === 'new-window') return '%9\t@1'
			if (tmuxVerb(args) === 'send-keys') sent.push(args)
			return null
		}
	}

	it("adds the worktree against that repository's primary checkout, beside it by default", async () => {
		const otherRoot = mkdtempSync(join(tmpdir(), 'cl-other-'))
		const res = await spawn(
			{ store, env: { TMUX: 't' }, exec: repoExec(otherRoot), now: () => 1 },
			{ harness: 'claude', task: 't', repo: join(otherRoot, 'sub'), at: 'pane:right' },
		)
		const expected = leasedPath(otherRoot)
		expect(dirname(expected)).toBe(join(dirname(otherRoot), `${basename(otherRoot)}.worktrees`))
		expect(worktreeAddCalls[0]).toEqual(expect.arrayContaining(['-C', otherRoot, 'worktree', 'add']))
		expect(res.agent.worktree).toEqual({
			root: expected,
			branch: `cyberlegion/unit-${res.agent.id}`,
			primaryRoot: otherRoot,
			lease: { leaseId: 'lease-1', holder: `cyberlegion:${res.agent.id}` },
		})
		expect(res.agent.cwd).toBe(expected)
	})

	it('throws when the path is not inside a git repository, creating and registering nothing', async () => {
		const notRepo = mkdtempSync(join(tmpdir(), 'cl-not-repo-'))
		await expect(
			spawn(
				{ store, env: { TMUX: 't' }, exec: repoExec('/nowhere'), now: () => 1 },
				{ harness: 'claude', task: 't', repo: notRepo, at: 'pane:right' },
			),
		).rejects.toThrow(/--repo .* not inside a git repository/)
		expect(worktreeAddCalls).toHaveLength(0)
		expect(sent).toHaveLength(0)
		expect(store.listAgents()).toEqual([])
	})

	it('is mutually exclusive with --cwd', async () => {
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-existing-'))
		await expect(spawn(ctx(), { harness: 'claude', task: 't', cwd: existingDir, repo: primaryRoot })).rejects.toThrow(
			/cannot combine/,
		)
		expect(worktreeAddCalls).toHaveLength(0)
		expect(sent).toHaveLength(0)
		expect(store.listAgents()).toEqual([])
	})
})

// spec: mux/mux.feature — "a pane placement splits the calling pane, not whichever pane is active".
// A pane:* open must name the caller's own pane explicitly (`from`) — each backend's own default
// tracks whichever pane a HUMAN is looking at, which is only coincidentally the caller's and diverges
// exactly when a program (spawn, always) is driving.
// Bound to the mux node: this block and the herdr backend-selection block below verify mux/ scenarios
// outright. The rest of this file straddles nodes — worktree creation and the reset map are unit/'s —
// so they are deliberately left unbound rather than wrapped, since a binding that names the wrong node
// claims coverage the node does not have.
describe('spec:cyberlegion/mux', () => {
	describe("a pane placement splits the caller's own pane, not whichever pane is active", () => {
		it("tmux: --at pane:right passes the caller's own pane via -t, from $TMUX_PANE", async () => {
			const openCalls: string[][] = []
			const exec: Exec = (cmd, args) => {
				if (cmd === 'git') {
					if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
					if (args.includes('worktree')) return ''
					return null
				}
				if (tmuxVerb(args) === 'split-window') {
					openCalls.push(args)
					return '%9\t@1'
				}
				return null
			}
			// $TMUX_PANE is the caller's own fast-path pane — distinct from whatever tmux's own "active
			// pane" default would resolve to, which this test never even fakes.
			await spawn(
				{ store, env: { TMUX: 't', TMUX_PANE: '%caller' }, exec, now: () => 1 },
				{ harness: 'claude', task: 't', at: 'pane:right' },
			)
			expect(openCalls[0]).toEqual(
				expect.arrayContaining([
					'-u',
					'split-window',
					'-d',
					'-h',
					'-t',
					'%caller',
					'-P',
					'-F',
					'#{pane_id}\t#{window_id}',
				]),
			)
		})

		it("herdr: --at pane:down passes the caller's own pane explicitly, never --current", async () => {
			const herdrCalls: string[][] = []
			const exec: Exec = (cmd, args) => {
				if (cmd === 'git') {
					if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
					if (args.includes('worktree')) return ''
					return null
				}
				if (cmd === 'herdr') {
					herdrCalls.push(args)
					if (args[1] === 'split') {
						return JSON.stringify({
							result: { pane: { pane_id: 'herdr-pane-1', tab_id: 'w3:tT' }, type: 'pane_info' },
						})
					}
					return null
				}
				return null
			}
			await spawn(
				{ store, env: { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:pCaller' }, exec, now: () => 1 },
				{ harness: 'claude', task: 't', at: 'pane:down' },
			)
			expect(herdrCalls[0]).toEqual([
				'pane',
				'split',
				'w1:pCaller',
				'--direction',
				'down',
				'--cwd',
				expect.any(String),
				'--no-focus',
			])
			expect(herdrCalls[0]).not.toContain('--current')
		})

		it("tmux: without a known caller pane, falls back to the backend's own default (no -t)", async () => {
			const openCalls: string[][] = []
			const exec: Exec = (cmd, args) => {
				if (cmd === 'git') {
					if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
					if (args.includes('worktree')) return ''
					return null
				}
				if (tmuxVerb(args) === 'split-window') {
					openCalls.push(args)
					return '%9\t@1'
				}
				return null
			}
			// $TMUX set but no $TMUX_PANE — the caller's own pane is unknown, so the conservative fallback
			// is the backend's own default rather than a foreign/guessed pane id.
			await spawn({ store, env: { TMUX: 't' }, exec, now: () => 1 }, { harness: 'claude', task: 't', at: 'pane:right' })
			expect(openCalls[0]).not.toContain('-t')
		})
	})

	describe('backend selection: herdr', () => {
		it('spawns via the herdr adapter when $HERDR_ENV is set and no $TMUX', async () => {
			const herdrCalls: string[][] = []
			const exec: Exec = (cmd, args) => {
				if (cmd === 'git') {
					if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
					if (args.includes('worktree')) return ''
					return null
				}
				if (cmd === 'herdr') {
					herdrCalls.push(args)
					if (args[1] === 'split') {
						return JSON.stringify({
							id: 'cli:pane:split',
							result: { pane: { pane_id: 'herdr-pane-1', tab_id: 'w3:tT' }, type: 'pane_info' },
						})
					}
					return null
				}
				return null
			}
			const res = await spawn(
				{ store, env: { HERDR_ENV: '1' }, exec },
				{ harness: 'claude', task: 't', at: 'pane:right' },
			)
			expect(res.pane).toBe('herdr-pane-1')
			expect(herdrCalls[0]).toEqual([
				'pane',
				'split',
				'--current',
				'--direction',
				'right',
				'--cwd',
				res.agent.cwd,
				'--no-focus',
			])
			expect(herdrCalls[1]).toEqual(['pane', 'run', 'herdr-pane-1', `CYBER_MUX=herdr claude${EXIT_ECHO}`])
			// The herdr spawn now tags its pane locator with the mux (previously left null) — so the
			// unit's own `prune` runs the herdr liveness check, never a tmux one.
			expect(loadAgent(store, res.agent.id)?.pane).toEqual({ mux: 'herdr', id: 'herdr-pane-1' })
		})

		it('a herdr spawn records the new pane terminal id', async () => {
			const exec: Exec = (cmd, args) => {
				if (cmd === 'git') {
					if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
					if (args.includes('worktree')) return ''
					return null
				}
				if (cmd === 'herdr' && args[1] === 'split')
					return JSON.stringify({ result: { pane: { pane_id: 'herdr-pane-1', tab_id: 'w3:tT' }, type: 'pane_info' } })
				if (cmd === 'herdr' && args[1] === 'get' && args[2] === 'herdr-pane-1')
					return JSON.stringify({ result: { pane: { pane_id: 'herdr-pane-1', terminal_id: 'term_1' } } })
				return null
			}
			const res = await spawn(
				{ store, env: { HERDR_ENV: '1' }, exec },
				{ harness: 'claude', task: 't', at: 'pane:right' },
			)
			expect(loadAgent(store, res.agent.id)?.pane).toEqual({ mux: 'herdr', id: 'herdr-pane-1', terminal: 'term_1' })
		})

		it("with --at workspace, creates the worktree via herdr's own atomic worktree create, not git worktree add", async () => {
			const gitWorktreeCalls: string[][] = []
			const herdrCalls: string[][] = []
			const worktreeRoot = join(dirname(primaryRoot), 'atomic-unit')
			const exec: Exec = (cmd, args) => {
				if (cmd === 'git') {
					if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
					if (args.includes('worktree')) {
						gitWorktreeCalls.push(args)
						return ''
					}
					return null
				}
				herdrCalls.push(args)
				if (args[0] === 'worktree' && args[1] === 'create') {
					const branch = args[args.indexOf('--branch') + 1]
					return JSON.stringify({
						id: 'cli:worktree:create',
						result: {
							root_pane: { pane_id: 'w9:p1', tab_id: 'w9:tT' },
							worktree: { branch, path: worktreeRoot },
							workspace: { workspace_id: 'w9' },
						},
					})
				}
				return null
			}
			const res = await spawn(
				{ store, env: { CYBER_MUX: 'herdr' }, exec, now: () => 1 },
				{ harness: 'claude', task: 't', at: 'workspace' },
			)
			expect(gitWorktreeCalls).toHaveLength(0)
			expect(herdrCalls[0]!.slice(0, 2)).toEqual(['worktree', 'create'])
			// herdr is asked to create the worktree at the library's slot, and the record carries that slot.
			expect(herdrCalls[0]).toEqual(expect.arrayContaining(['--path', leasedPath()]))
			expect(res.agent.worktree).toEqual({
				root: leasedPath(),
				branch: `cyberlegion/unit-${res.agent.id}`,
				primaryRoot,
				lease: { leaseId: 'lease-1', holder: `cyberlegion:${res.agent.id}` },
			})
			expect(res.agent.cwd).toBe(leasedPath())
			expect(res.pane).toBe('w9:p1')
		})
	})

	it('a recycled worktree on the atomic route opens in a bound workspace, creating nothing', async () => {
		leases.reuse = true
		const herdrCalls: string[][] = []
		const exec: Exec = (cmd, args) => {
			if (cmd === 'git') return args.includes('--git-common-dir') ? `${primaryRoot}/.git` : null
			herdrCalls.push(args)
			if (args[0] === 'worktree' && args[1] === 'open') {
				return JSON.stringify({
					id: 'cli:worktree:open',
					result: {
						root_pane: { pane_id: 'w7:p1', tab_id: 'w7:tT' },
						worktree: { branch: 'b', path: leasedPath() },
						workspace: { workspace_id: 'w7' },
					},
				})
			}
			return null
		}
		const res = await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec, now: () => 1 },
			{ harness: 'claude', task: 't', at: 'workspace' },
		)
		expect(herdrCalls.some((c) => c[0] === 'worktree' && c[1] === 'create')).toBe(false)
		expect(herdrCalls[0]?.slice(0, 2)).toEqual(['worktree', 'open'])
		expect(herdrCalls[0]).toEqual(expect.arrayContaining(['--path', leasedPath()]))
		expect(res.pane).toBe('w7:p1')
		expect(res.reused).toBe(true)
		expect(existsSync(join(leasedPath(), '.agents', 'cyberlegion', 'config.json'))).toBe(true)
	})

	// ── spec:cyberlegion/unit/lifecycle — spawn resolves the default placement by mode ──────────────
})

describe('spawn resolves the default --at by spawn mode (own visible space vs current space)', () => {
	// herdr is the discriminating backend — 'workspace' → `worktree create` (own nested workspace),
	// 'tab' → `tab create` (a tab in the caller's current space) are distinct herdr verbs.
	function herdrExec(calls: string[][], worktreeRoot: string): Exec {
		return (cmd, args) => {
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('worktree')) return ''
				return null
			}
			calls.push(args)
			if (args[0] === 'worktree' && args[1] === 'create') {
				const branch = args[args.indexOf('--branch') + 1]
				return JSON.stringify({
					id: 'cli:worktree:create',
					result: {
						root_pane: { pane_id: 'w9:p1', tab_id: 'w9:tT' },
						worktree: { branch, path: worktreeRoot },
						workspace: { workspace_id: 'w9' },
					},
				})
			}
			if (args[0] === 'tab' && args[1] === 'create') {
				return JSON.stringify({
					result: { root_pane: { pane_id: 'w3:pT', tab_id: 'w3:pT' }, type: 'tab_created' },
				})
			}
			if (args[0] === 'workspace' && args[1] === 'create') {
				return JSON.stringify({
					result: { root_pane: { pane_id: 'w5:pW', tab_id: 'w5:pW' }, type: 'workspace_created' },
				})
			}
			if (args[0] === 'pane' && args[1] === 'split') {
				return JSON.stringify({ result: { pane: { pane_id: 'w3:pS', tab_id: 'w3:pT' }, type: 'pane_info' } })
			}
			return null
		}
	}

	// Bound directly, not only through a backend's arguments: cyber-mux names whatever tier `at`
	// opens, so this gate is what keeps a tab spawn from renaming the caller's own tab.
	it('labelFor resolves a label for a workspace placement and nothing at all for any other', async () => {
		const input = { harness: 'claude' as const, task: 'audit the governance provenance check' }
		expect(labelFor('workspace', input, input.task, 'abc123def')).toEqual({
			label: '9S-governance-provenance-check',
		})
		for (const at of ['tab', 'pane:right', 'pane:down'] as const) {
			expect(Object.hasOwn(labelFor(at, input, input.task, 'abc123def'), 'label')).toBe(false)
		}
	})

	it('a new-worktree spawn with no --at defaults to its own visible workspace (herdr nested worktree)', async () => {
		const calls: string[][] = []
		const worktreeRoot = join(dirname(primaryRoot), 'default-ws-unit')
		const res = await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec: herdrExec(calls, worktreeRoot), now: () => 1 },
			{ harness: 'claude', task: 't' },
		)
		// No mux placement passed by the caller, yet it lands in its own nested workspace — deterministic.
		expect(calls[0]!.slice(0, 2)).toEqual(['worktree', 'create'])
		expect(calls.some((c) => c[0] === 'tab' && c[1] === 'create')).toBe(false)
		expect(res.agent.cwd).toBe(leasedPath())
	})

	it('the new-worktree workspace default does not depend on whichever workspace is focused', async () => {
		// Same spawn, but the caller now sits in a live pane of its own — the deterministic clause
		// says the placement must not vary with that. Without a fixture that VARIES the caller's
		// pane, nothing forbids the default keying off it.
		const calls: string[][] = []
		const worktreeRoot = join(dirname(primaryRoot), 'focused-ws-unit')
		await spawn(
			{
				store,
				env: { CYBER_MUX: 'herdr', HERDR_ENV: '1', HERDR_PANE_ID: 'w9:p9' },
				exec: herdrExec(calls, worktreeRoot),
				now: () => 1,
			},
			{ harness: 'claude', task: 't' },
		)
		expect(calls[0]!.slice(0, 2)).toEqual(['worktree', 'create'])
		expect(calls.some((c) => c[0] === 'tab' && c[1] === 'create')).toBe(false)
	})

	it('a new-worktree spawn with no --at lands a VISIBLE tmux window, never a detached session', async () => {
		const calls: string[][] = []
		const exec: Exec = (cmd, args) => {
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('worktree')) return ''
				return null
			}
			calls.push(args)
			if (tmuxVerb(args) === 'new-window') return '%42\t@2'
			return null
		}
		const res = await spawn({ store, env: { CYBER_MUX: 'tmux' }, exec, now: () => 1 }, { harness: 'claude', task: 't' })
		// `-d` (background, visible) is asserted by presence, not position: a workspace spawn also
		// carries a label now, and where the backend orders `-n <label>` against `-d` is its own affair.
		expect(tmuxVerb(calls[0]!)).toBe('new-window')
		expect(calls[0]).toContain('-d')
		expect(calls.some((c) => c[0] === 'new-session')).toBe(false)
		expect(res.pane).toBe('%42')
	})

	it("a --cwd spawn with no --at defaults to a tab in the caller's current space, not its own workspace", async () => {
		const calls: string[][] = []
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-cwd-'))
		await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec: herdrExec(calls, ''), now: () => 1 },
			{ harness: 'claude', task: 't', cwd: existingDir },
		)
		expect(calls[0]!.slice(0, 2)).toEqual(['tab', 'create'])
		expect(calls.some((c) => c[0] === 'worktree' && c[1] === 'create')).toBe(false)
	})

	it('an explicit --at overrides the new-worktree default (new-worktree spawn honoring --at tab)', async () => {
		const calls: string[][] = []
		const worktreeRoot = join(dirname(primaryRoot), 'override-unit')
		await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec: herdrExec(calls, worktreeRoot), now: () => 1 },
			{ harness: 'claude', task: 't', at: 'tab' },
		)
		// Explicit tab wins even though the new-worktree default would have been workspace.
		expect(calls[0]!.slice(0, 2)).toEqual(['tab', 'create'])
		expect(calls.some((c) => c[0] === 'worktree' && c[1] === 'create')).toBe(false)
	})

	it('an explicit --at overrides the --cwd default (--cwd spawn honoring --at workspace)', async () => {
		const calls: string[][] = []
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-cwd-'))
		await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec: herdrExec(calls, ''), now: () => 1 },
			{ harness: 'claude', task: 't', cwd: existingDir, at: 'workspace' },
		)
		// Explicit workspace wins even though the --cwd default would have been tab.
		expect(calls[0]!.slice(0, 2)).toEqual(['workspace', 'create'])
		expect(calls.some((c) => c[0] === 'tab' && c[1] === 'create')).toBe(false)
	})
})

// ── spec:cyberlegion/unit/lifecycle — clear resets a warm peer's context ────────────────────────

/** Registers a unit record directly (no spawn) so `clear` scenarios start from a known-live peer. */
function registerUnit(rec: Partial<AgentRecord> & { id: string }): AgentRecord {
	const full: AgentRecord = {
		handle: rec.id.slice(0, 6),
		harness: 'claude',
		cwd: '/somewhere',
		worktree: { root: '/somewhere', branch: `cyberlegion/unit-${rec.id}` },
		status: 'active',
		createdAt: '2026-01-01T00:00:00.000Z',
		lastSeen: '2026-01-01T00:00:00.000Z',
		pane: { mux: 'tmux', id: '%9' },
		...rec,
	}
	saveAgent(store, full)
	// bind the pane pointer too — a unit is addressable by its pane, and a reset that dropped that
	// binding would strand it while leaving the record looking untouched
	if (full.pane) store.putPaneIndex(full.pane.id, full.id)
	return full
}

describe('resetCommandFor — the per-harness reset map', () => {
	it.each([
		['claude', '/clear'],
		['codex', '/clear'],
		['copilot', '/clear'],
		['cursor', '/new-chat'],
		['grok', '/new'],
	])('resolves %s to %s', (harness, command) => {
		expect(resetCommandFor(harness)).toBe(command)
	})

	it('throws naming gemini and its missing honest reset, for the known false-friend harness', async () => {
		expect(() => resetCommandFor('gemini')).toThrow(/gemini/)
		expect(() => resetCommandFor('gemini')).toThrow(/context/)
	})

	it('throws naming the reset map for a truly unmapped harness', async () => {
		expect(() => resetCommandFor('mercury')).toThrow(/mercury/)
		expect(() => resetCommandFor('mercury')).toThrow(/reset map/)
	})
})

describe('clear injects the harness reset into a warm peer and tears nothing down', () => {
	it('sends "/clear" to a claude peer, leaving its record, pane, and worktree unchanged', async () => {
		// A REAL worktree on disk, so "no worktree is removed" is observed on the filesystem and not
		// only as an un-issued git command.
		const liveWorktree = mkdtempSync(join(tmpdir(), 'cl-warm-'))
		registerUnit({ id: 'w1', worktree: { root: liveWorktree, branch: 'cyberlegion/unit-w1' } })
		const res = await clearUnit(ctx(), 'w1')
		expect(res).toEqual({ agent: expect.objectContaining({ id: 'w1' }), pane: '%9', command: '/clear' })
		expect(existsSync(liveWorktree)).toBe(true)
		// cyber-mux's `submit(text)` composes two tmux calls: a literal `-l` type, then a bare Enter.
		expect(sent.at(-2)).toEqual(['-u', 'send-keys', '-t', '%9', '-l', '/clear'])
		expect(sent.at(-1)).toEqual(['-u', 'send-keys', '-t', '%9', 'Enter'])
		// nothing torn down — no teardown or worktree removal was even ISSUED. Asserting only that
		// the record still looks right cannot see a kill-pane or a `git worktree remove` that the
		// fake backend happily accepts.
		expect(
			allCalls.some(
				(c) => c[0] === 'tmux' && ['kill-pane', 'kill-session', 'kill-window'].includes(tmuxVerb(c.slice(1))!),
			),
		).toBe(false)
		expect(allCalls.some((c) => c[0] === 'git' && c.includes('worktree') && c.includes('remove'))).toBe(false)
		// the pane POINTER survives too — the record can look untouched while the index that
		// addresses it is dropped, which strands the unit exactly as a teardown would
		expect(store.resolvePaneId('%9')).toBe('w1')
		const rec = loadAgent(store, 'w1')
		expect(rec).toMatchObject({ id: 'w1', status: 'active', pane: { mux: 'tmux', id: '%9' } })
		expect(rec?.worktree).toEqual({ root: liveWorktree, branch: 'cyberlegion/unit-w1' })
	})
})

describe('clear does not type over a human draft in the peer pane', () => {
	it('gives up without sending the reset while the draft keeps changing', async () => {
		registerUnit({ id: 'w2' })
		const rule = '─'.repeat(40)
		const keys: string[][] = []
		let n = 0
		const exec: Exec = (cmd, args) => {
			if (cmd !== 'tmux') return null
			if (tmuxVerb(args) === 'send-keys') keys.push(args)
			if (tmuxVerb(args) === 'capture-pane') return [rule, `❯\u00a0typing ${n++}`, rule].join('\n')
			return ''
		}
		let t = 0
		const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) }
		await expect(clearUnit({ ...ctx(), exec }, 'w2', { guardOpts: clock })).rejects.toThrow(/draft/)
		expect(keys).toEqual([])
	})
})

describe('clear does not wait on a doorbell the harness put back in the peer pane', () => {
	it('clears the doorbell at once, then sends the reset', async () => {
		registerUnit({ id: 'w2' })
		const rule = '─'.repeat(40)
		const literals: string[] = []
		const exec: Exec = (cmd, args) => {
			if (cmd !== 'tmux') return null
			if (tmuxVerb(args) === 'send-keys' && args.includes('-l')) literals.push(args.at(-1) ?? '')
			if (tmuxVerb(args) === 'capture-pane') return [rule, `❯\u00a0${DELIVERY_DOORBELL}`, rule].join('\n')
			return ''
		}
		let t = 0
		const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) }
		await clearUnit({ ...ctx(), exec }, 'w2', { guardOpts: clock })
		expect(t).toBeLessThan(20_000)
		expect(literals.slice(0, 2)).toEqual(['\u0005', '\u0015'])
		expect(literals).toContain('/clear')
	})
})

// Scenario Outline: clear resolves each harness's own fresh-context command from a per-harness map —
// one leaf under the Outline's title, one run per Examples row.
describe('clear resolves each harness own fresh-context command from the per-harness map', () => {
	it.each([
		['claude', '/clear'],
		['codex', '/clear'],
		['cursor', '/new-chat'],
		['grok', '/new'],
	])("clear resolves each harness's own fresh-context command from a per-harness map", async (harness, command) => {
		registerUnit({ id: `h-${harness}`, harness: harness as Harness })
		const res = await clearUnit(ctx(), `h-${harness}`)
		expect(res.command).toBe(command)
		expect(sent.at(-2)).toEqual(['-u', 'send-keys', '-t', '%9', '-l', command])
		expect(sent.at(-1)).toEqual(['-u', 'send-keys', '-t', '%9', 'Enter'])
	})

	// Not an Examples row of the Outline, but the per-harness map carries copilot too.
	it('clear types /clear into a copilot pane', async () => {
		registerUnit({ id: 'h-copilot', harness: 'copilot' as Harness })
		const res = await clearUnit(ctx(), 'h-copilot')
		expect(res.command).toBe('/clear')
		expect(sent.at(-2)).toEqual(['-u', 'send-keys', '-t', '%9', '-l', '/clear'])
		expect(sent.at(-1)).toEqual(['-u', 'send-keys', '-t', '%9', 'Enter'])
	})
})

describe('clear fails loud on a harness whose reset would not truly empty the context', () => {
	it('throws naming gemini and sends nothing to its pane', async () => {
		registerUnit({ id: 'gem1', harness: 'gemini' as Harness })
		await expect(clearUnit(ctx(), 'gem1')).rejects.toThrow(/gemini/)
		expect(sent).toHaveLength(0)
	})
})

describe('clear errors on an unmapped harness rather than guessing a command', () => {
	it('clear errors on an unmapped harness rather than guessing a command', async () => {
		registerUnit({ id: 'merc1', harness: 'mercury' as Harness })
		await expect(clearUnit(ctx(), 'merc1')).rejects.toThrow(/reset map/)
		expect(sent).toHaveLength(0)
	})
})

describe('clear on a record with an empty harness field fails loud before resolving a command', () => {
	it('throws that the unit has no harness on record and sends nothing to any pane', async () => {
		// An empty string is not an unmapped harness: `resetCommandFor('')` would report "not in the
		// reset map", naming nothing the operator can act on. And a falsy harness passed through to a
		// lookup that defaulted would type SOME reset into a live pane.
		registerUnit({ id: 'nohar1', harness: '' as Harness })
		await expect(clearUnit(ctx(), 'nohar1')).rejects.toThrow(/no harness on record/)
		expect(sent).toHaveLength(0)
	})
})

describe('clear on an unresolvable ref errors and sends nothing', () => {
	it('throws that no unit is addressable under that ref', async () => {
		await expect(clearUnit(ctx(), 'ghost')).rejects.toThrow(/no agent addressable/)
		expect(sent).toHaveLength(0)
	})
})

describe('clear on a unit with no known session pane errors and sends nothing', () => {
	it('throws that the unit has no known session pane', async () => {
		registerUnit({ id: 'nopane1', pane: null })
		await expect(clearUnit(ctx(), 'nopane1')).rejects.toThrow(/no known session pane/)
		expect(sent).toHaveLength(0)
	})
})

// The handoff itself — which placements open under a resolved name — is the mux node's contract; what
// the name SAYS is unit/lifecycle's (workspace-label.test.ts). These bind the mux scenarios.
describe('spec:cyberlegion/mux', () => {
	function herdrLabelExec(calls: string[][], worktreeRoot: string): Exec {
		return (cmd, args) => {
			if (cmd === 'git') {
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('worktree')) return ''
				return null
			}
			calls.push(args)
			if (args[0] === 'worktree' && args[1] === 'create') {
				const branch = args[args.indexOf('--branch') + 1]
				return JSON.stringify({
					result: {
						root_pane: { pane_id: 'w9:p1', tab_id: 'w9:tT' },
						worktree: { branch, path: worktreeRoot },
						workspace: { workspace_id: 'w9' },
					},
				})
			}
			if (args[0] === 'tab' && args[1] === 'create') {
				return JSON.stringify({ result: { root_pane: { pane_id: 'w3:pT', tab_id: 'w3:pT' } } })
			}
			return null
		}
	}

	it('a workspace placement opens under the label the legion resolved', async () => {
		const calls: string[][] = []
		const worktreeRoot = join(dirname(primaryRoot), 'labeled-unit')
		await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec: herdrLabelExec(calls, worktreeRoot), now: () => 1 },
			{ harness: 'claude', task: 'audit the governance provenance check', at: 'workspace' },
		)
		// Asserted as "the name reached the space-opening call", never as a flag spelling — how a
		// backend writes a name onto its own tier is the multiplexer package's business, not this one's.
		expect(calls[0]!.slice(0, 2)).toEqual(['worktree', 'create'])
		expect(calls[0]).toContain('9S-governance-provenance-check')
	})

	it('a pane or tab placement carries no name at all', async () => {
		const calls: string[][] = []
		const worktreeRoot = join(dirname(primaryRoot), 'tabbed-unit')
		await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec: herdrLabelExec(calls, worktreeRoot), now: () => 1 },
			// The same brief that names a workspace above — so what differs is the placement, not the brief.
			{ harness: 'claude', task: 'audit the governance provenance check', at: 'tab' },
		)
		expect(calls[0]!.slice(0, 2)).toEqual(['tab', 'create'])
		expect(calls[0]!.some((a) => a.startsWith('9S-'))).toBe(false)
	})
})

// spec: unit/lifecycle/lifecycle.feature — focus / nudge / read against a peer's live pane.
// These verbs were composed inline in the CLI with a hardcoded realExec, so nothing could drive
// them and every success-path scenario stayed mutable while green (only the error branches were
// covered e2e). They now go through focusUnit/nudgeUnit/readUnit, which honor ctx.exec, so a fake
// exec drives the real tmux adapter end to end.
describe('spec:cyberlegion/unit/lifecycle focus, nudge and read a live peer', () => {
	const PANE = '%9'
	const LOCATIONS = `${PANE} peersession @3\n%1 callersession @1`

	/** A registered peer holding a live tmux pane, plus a fake exec driving the real adapter. */
	function peerCtx(opts: { locations?: string; captures?: string[] } = {}) {
		const calls: string[][] = []
		const captures = [...(opts.captures ?? [''])]
		const exec: Exec = (cmd, args) => {
			calls.push([cmd, ...args])
			if (cmd !== 'tmux') return null
			// `paneExists` probes with a bare pane-id format; `focus` asks for the full location.
			if (tmuxVerb(args) === 'list-panes') {
				return args.includes('#{pane_id} #{session_name} #{window_id}')
					? (opts.locations ?? LOCATIONS)
					: (opts.locations ?? LOCATIONS)
							.split('\n')
							.map((l) => l.split(' ')[0])
							.join('\n')
			}
			if (tmuxVerb(args) === 'has-session') return ''
			if (tmuxVerb(args) === 'capture-pane') return captures.length > 1 ? (captures.shift() ?? '') : (captures[0] ?? '')
			return null
		}
		saveAgent(store, {
			id: 'peer1',
			handle: 'peer',
			harness: 'claude',
			cwd: '/tmp',
			pane: { mux: 'tmux', id: PANE },
			status: 'active',
			createdAt: 'x',
			lastSeen: 'x',
		})
		return { calls, ctx: { store, env: { TMUX: 't', CYBERLEGION_AGENT_ID: 'caller' }, exec } as IdContext }
	}

	const tmuxArgs = (calls: string[][], verb: string) =>
		calls.filter((c) => c[0] === 'tmux' && tmuxVerb(c.slice(1)) === verb)
	/** The pane an argv is aimed at — read by name, since -t sits at a different index per verb. */
	const targetOf = (argv: string[] | undefined) => (argv ? argv[argv.indexOf('-t') + 1] : undefined)

	it('focus moves input focus to a peer pane', async () => {
		const { calls, ctx } = peerCtx()
		expect(focusUnit(ctx, 'peer').pane).toBe(PANE)
		expect(tmuxArgs(calls, 'select-pane').at(-1)).toEqual(['tmux', '-u', 'select-pane', '-t', PANE])
	})

	it('focus beams the attached client across workspace and tab, in that order, to the peer pane', async () => {
		const { calls, ctx } = peerCtx()
		focusUnit(ctx, 'peer')
		// it resolves the pane's OWN workspace and tab from the backend...
		expect(tmuxArgs(calls, 'list-panes').length).toBeGreaterThan(0)
		// ...then switches workspace, then tab, then lands focus — the order is the contract, and it
		// targets the PEER's session/window, never no-opping in the caller's own.
		const order = calls
			.filter(
				(c) =>
					c[0] === 'tmux' && ['switch-client', 'select-window', 'select-pane'].includes(tmuxVerb(c.slice(1)) ?? ''),
			)
			.map((c) => [tmuxVerb(c.slice(1)), c[c.indexOf('-t') + 1]])
		expect(order).toEqual([
			['switch-client', 'peersession'],
			['select-window', '@3'],
			['select-pane', PANE],
		])
	})

	it('focus surfaces an error instead of a false success when the recorded pane no longer resolves', async () => {
		// the backend no longer knows this pane — distinct from an unresolvable ref or no recorded pane
		const { calls, ctx } = peerCtx({ locations: '%1 callersession @1' })
		// it says the pane could not be RESOLVED — a bare toThrow() passes on any error at all,
		// including one that has nothing to do with beaming
		// it must name the RESOLUTION failure. `/pane|resolve/i` also accepts the sibling scenario's
		// "no known session pane", which is false here — a pane IS recorded; the backend lost it.
		expect(() => focusUnit(ctx, 'peer')).toThrow(/resolve/i)
		expect(() => focusUnit(ctx, 'peer')).not.toThrow(/no known session pane/)
		// ...and nothing was switched: no workspace, no tab, no pane
		expect(tmuxArgs(calls, 'switch-client')).toEqual([])
		expect(tmuxArgs(calls, 'select-window')).toEqual([])
		expect(tmuxArgs(calls, 'select-pane')).toEqual([])
	})

	it('nudge delivers the default check-mail doorbell to the peer pane', async () => {
		const { calls, ctx } = peerCtx({ captures: ['idle, nothing staged'] })
		const res = await nudgeUnit(ctx, 'peer', { nudgeOpts: { sleep: async () => {} } })
		expect(res.message).toBe(DELIVERY_DOORBELL)
		// The default must actually be a CHECK-MAIL doorbell. Comparing it to itself is a tautology:
		// `DELIVERY_DOORBELL` could be reworded to 'ping', or inverted to "ignore your inbox", and
		// every such assertion still passes. Bind the semantics independently, as spawnDoorbell is.
		expect(res.message).toMatch(/\bcheck\b[\s\S]*\binbox\b/i)
		// ...and it is not the NEGATION of one: "do not check your inbox" keeps both keywords in
		// order, so the keyword bar alone does not settle the clause.
		expect(res.message).not.toMatch(/\b(?:do not|don'?t|never|ignore|skip|avoid)\s+check\b/i)
		// ...and it is delivered to THE PEER'S pane, not merely typed somewhere
		const ring = calls.find((c) => tmuxVerb(c.slice(1)) === 'send-keys' && c.includes('-l'))
		expect(targetOf(ring)).toBe(PANE)
		expect(ring?.at(-1)).toBe(DELIVERY_DOORBELL)
	})

	it('a peer whose record carries no pane locator is reached through the pane index', async () => {
		// The herdr route: the record holds no pane, so the only way to the live target is the index.
		// A resolution that read only `agent.pane` throws "no known session pane" here.
		const herdrCalls: string[][] = []
		const exec: Exec = (cmd, args) => {
			if (cmd !== 'herdr') return null
			herdrCalls.push(args)
			if (args[0] === 'pane' && args[1] === 'get') {
				return JSON.stringify({ result: { pane: { pane_id: 'herdr-pane-1', tab_id: 'w3:tT', workspace_id: 'w3' } } })
			}
			return null
		}
		saveAgent(store, {
			id: 'idx1',
			handle: 'indexed',
			harness: 'claude',
			cwd: '/tmp',
			pane: null,
			status: 'active',
			createdAt: 'x',
			lastSeen: 'x',
		})
		store.putPaneIndex('herdr-pane-1', 'idx1')
		const res = focusUnit({ store, env: { HERDR_ENV: '1' }, exec }, 'indexed')
		expect(res.pane).toBe('herdr-pane-1')
		// ...and the pane the INDEX named is the one the adapter was pointed at
		expect(herdrCalls[0]).toEqual(['pane', 'get', 'herdr-pane-1'])
	})

	it('an empty --message falls back to the default check-mail doorbell', async () => {
		// Commander hands through `--message ""` as an empty string, not as an absent option. A
		// nullish-coalescing default (`?? DELIVERY_DOORBELL`) keeps the empty string and rings a
		// doorbell carrying no text at all — a no-op ring that reports success.
		const { calls, ctx } = peerCtx({ captures: ['idle, nothing staged'] })
		const res = await nudgeUnit(ctx, 'peer', { message: '', nudgeOpts: { sleep: async () => {} } })
		expect(res.message).toBe(DELIVERY_DOORBELL)
		const ring = calls.find((c) => tmuxVerb(c.slice(1)) === 'send-keys' && c.includes('-l'))
		expect(ring?.at(-1)).toBe(DELIVERY_DOORBELL)
		expect(targetOf(ring)).toBe(PANE)
	})

	it('nudge does not type over a draft the human keeps editing — it gives up and says why', async () => {
		const rule = '─'.repeat(40)
		const captures = Array.from({ length: 200 }, (_, i) => [rule, `❯\u00a0typing ${i}`, rule, '  footer'].join('\n'))
		const { calls, ctx } = peerCtx({ captures })
		let t = 0
		const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) }
		await expect(nudgeUnit(ctx, 'peer', { nudgeOpts: { sleep: async () => {} }, guardOpts: clock })).rejects.toThrow(
			/draft/,
		)
		expect(tmuxArgs(calls, 'send-keys')).toEqual([])
	})

	it('nudge clears a doorbell the harness put back in the input box and rings at once', async () => {
		const rule = '─'.repeat(40)
		const putBack = [rule, `❯\u00a0${DELIVERY_DOORBELL}`, rule, '  footer'].join('\n')
		const { calls, ctx } = peerCtx({ captures: [putBack, 'peer output', 'scrolled away\n> '] })
		let t = 0
		const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) }
		await nudgeUnit(ctx, 'peer', { nudgeOpts: { sleep: async () => {} }, guardOpts: clock })
		expect(t).toBeLessThan(20_000)
		const literals = tmuxArgs(calls, 'send-keys')
			.filter((c) => c.includes('-l'))
			.map((c) => c.at(-1))
		expect(literals).toEqual(['\u0005', '\u0015', DELIVERY_DOORBELL])
	})

	it('nudge on a pane the backend no longer knows fails naming the gone pane', async () => {
		// A gone pane and a booting one are different failures with different fixes, so the retry cap
		// must not absorb the first: `paneExists` is probed up front and rejected outright.
		const { ctx } = peerCtx()
		// the backend knows no such pane at all: neither the session probe nor the server-wide pane
		// scan finds it
		const goneCtx: IdContext = {
			...ctx,
			exec: (cmd, args) => {
				if (cmd === 'tmux' && tmuxVerb(args) === 'has-session') return null
				if (cmd === 'tmux' && tmuxVerb(args) === 'list-panes') return '%1'
				return null
			},
		}
		const err = await nudgeUnit(goneCtx, 'peer', { nudgeOpts: { attempts: 2, sleep: async () => {} } }).catch(
			(e) => e as Error,
		)
		expect(err.message).toMatch(/no longer exists/)
		// ...and NOT the retry-cap message: that one tells the caller to wait for a boot that will
		// never happen, against a pane that is simply gone.
		expect(err.message).not.toMatch(/never took the turn/)
	})

	it('nudge carries a caller-supplied message with --message', async () => {
		const { calls, ctx } = peerCtx({ captures: ['idle, nothing staged'] })
		const res = await nudgeUnit(ctx, 'peer', { message: 'ship the release', nudgeOpts: { sleep: async () => {} } })
		expect(res.message).toBe('ship the release')
		const typed = calls.flat().join(' ')
		expect(typed).toContain('ship the release')
		expect(typed).not.toContain(DELIVERY_DOORBELL) // the default is replaced, not appended
		// ...delivered to the peer's pane, not merely typed somewhere
		const ring = calls.find((c) => tmuxVerb(c.slice(1)) === 'send-keys' && c.includes('-l'))
		expect(targetOf(ring)).toBe(PANE)
		expect(ring?.at(-1)).toBe('ship the release')
	})

	it('nudge confirms the turn was taken and reports success without re-submitting', async () => {
		// the pane comes back with the text gone — the turn was taken on the first submit
		const { calls, ctx } = peerCtx({ captures: ['scrolled away\n> '] })
		const res = await nudgeUnit(ctx, 'peer', { nudgeOpts: { sleep: async () => {} } })
		// it READS THE PANE BACK to confirm — and that peer's pane, not merely some pane. Without
		// this, a confirmation aimed anywhere (or skipped outright) still reports success.
		const capture = tmuxArgs(calls, 'capture-pane').at(-1)
		expect(capture).toBeDefined()
		expect(targetOf(capture)).toBe(PANE)
		expect(res.resubmits).toBe(0) // it issues no re-submit
	})

	it('nudge re-submits when the harness boot swallows the first submit', async () => {
		// the draft guard's and the ring's pre-ring reads see no input box; then the text still staged, then taken
		const { ctx } = peerCtx({ captures: ['peer output', 'peer output', `> ${DELIVERY_DOORBELL}`, 'scrolled away\n> '] })
		const res = await nudgeUnit(ctx, 'peer', { nudgeOpts: { sleep: async () => {} } })
		expect(res.resubmits).toBeGreaterThan(0) // reports success only once no longer staged
	})

	it('a boot-race re-submit flushes the staged buffer rather than re-typing the message', async () => {
		const { calls, ctx } = peerCtx({
			captures: ['peer output', 'peer output', `> ${DELIVERY_DOORBELL}`, 'scrolled away\n> '],
		})
		const res = await nudgeUnit(ctx, 'peer', { nudgeOpts: { sleep: async () => {} } })
		expect(res.resubmits).toBeGreaterThan(0) // the boot race actually happened
		// the literal text is typed exactly once; the recovery is a bare Enter, so the peer's turn
		// carries the message once rather than twice
		const typedLiteral = calls.filter(
			(c) => c[0] === 'tmux' && tmuxVerb(c.slice(1)) === 'send-keys' && c.includes('-l'),
		)
		expect(typedLiteral).toHaveLength(1)
	})

	it('nudge does not re-ring a turn the harness took and put back in its input box', async () => {
		// cursor-agent with a rejected login: the ring lands in the transcript and back in the input box
		const box = (text: string) =>
			['  Cursor Agent', '', ...text.split('\n'), '', '', '  GPT-5.2 Medium', '  ~/x · main'].join('\n')
		const { calls, ctx } = peerCtx()
		// the screen follows what was typed, not how many times it was read
		const peerExec = ctx.exec as Exec
		ctx.exec = (cmd, args) => {
			if (cmd === 'tmux' && tmuxVerb(args) === 'capture-pane') {
				const typed = calls.some((c) => tmuxVerb(c.slice(1)) === 'send-keys' && c.includes('-l'))
				peerExec(cmd, args)
				return typed
					? box(`  ${DELIVERY_DOORBELL}\n\n ⠀⠞ Working\n\n  → ${DELIVERY_DOORBELL}`)
					: box('  → Plan, search, build anything')
			}
			return peerExec(cmd, args)
		}
		const res = await nudgeUnit(ctx, 'peer', { nudgeOpts: { sleep: async () => {} } })
		expect(res.resubmits).toBe(0)
		const enters = calls.filter((c) => c[0] === 'tmux' && tmuxVerb(c.slice(1)) === 'send-keys' && !c.includes('-l'))
		expect(enters).toHaveLength(1) // the one Enter that submitted the typed text
	})

	it('nudge fails loud when the turn is never taken within the bounded retry cap', async () => {
		const { ctx } = peerCtx({ captures: [`> ${DELIVERY_DOORBELL}`] }) // stays staged forever
		await expect(nudgeUnit(ctx, 'peer', { nudgeOpts: { attempts: 2, sleep: async () => {} } })).rejects.toThrow(
			/never took the turn/,
		)
	})

	// The guard clause every one of these verbs carries: "errors and {focuses,delivers,scrapes}
	// nothing". Covered elsewhere only where no multiplexer is reachable at all, which cannot
	// distinguish "refused before acting" from "could not have acted" — so each verb is driven here
	// against a live backend with a peer that has no recorded pane.
	/** Acts ON a pane. A backend probe or capability query is not one, and the contract permits it. */
	const paneActs = (calls: string[][]) =>
		calls.filter((c) =>
			['send-keys', 'capture-pane', 'select-pane', 'select-window', 'switch-client', 'kill-pane'].includes(
				tmuxVerb(c.slice(1)) ?? '',
			),
		)

	it.each([
		['focus', 'nopane', (ctx: IdContext, r: string) => focusUnit(ctx, r), /no known session pane/],
		['read', 'nopane', (ctx: IdContext, r: string) => readUnit(ctx, r), /no known session pane/],
		[
			'nudge',
			'nopane',
			(ctx: IdContext, r: string) => nudgeUnit(ctx, r, { nudgeOpts: { sleep: async () => {} } }),
			/no known session pane/,
		],
		['focus', 'ghost', (ctx: IdContext, r: string) => focusUnit(ctx, r), /no agent addressable/],
		['read', 'ghost', (ctx: IdContext, r: string) => readUnit(ctx, r), /no agent addressable/],
		[
			'nudge',
			'ghost',
			(ctx: IdContext, r: string) => nudgeUnit(ctx, r, { nudgeOpts: { sleep: async () => {} } }),
			/no agent addressable/,
		],
	])('%s on an unaddressable ref (%s) errors and touches no pane', async (_verb, ref, run, message) => {
		const { calls, ctx } = peerCtx()
		saveAgent(store, {
			id: 'nopane1',
			handle: 'nopane',
			harness: 'claude',
			cwd: '/tmp',
			pane: null,
			status: 'active',
			createdAt: 'x',
			lastSeen: 'x',
		})
		await expect(async () => await run(ctx, ref)).rejects.toThrow(message)
		expect(paneActs(calls)).toEqual([]) // nothing was focused, delivered or scraped
	})

	it('read scrapes the peer trailing session output and honors --lines', async () => {
		const { calls, ctx } = peerCtx({ captures: ['line one\nline two\nline three'] })
		const res = readUnit(ctx, 'peer', { lines: 20 })
		expect(res.output).toBe('line one\nline two\nline three') // the captured output is what is returned
		const capture = tmuxArgs(calls, 'capture-pane').at(-1) ?? []
		expect(targetOf(capture)).toBe(PANE) // scraped from THAT peer's pane, not merely from some pane
		expect(capture).toContain('-S') // the --lines wire actually reaches the adapter
		expect(capture).toContain('-20')
	})

	it("read with no --lines asks the adapter for the backend's own default capture", async () => {
		// A default filled in here (say 100) would silently cap every unbounded read. The bound must
		// be ABSENT from the capture call, not merely different from 20.
		const { calls, ctx } = peerCtx({ captures: ['line one\nline two'] })
		const res = readUnit(ctx, 'peer')
		expect(res.output).toBe('line one\nline two')
		const capture = tmuxArgs(calls, 'capture-pane').at(-1) ?? []
		expect(targetOf(capture)).toBe(PANE)
		expect(capture).not.toContain('-S')
	})
})

// spec: unit/lifecycle/lifecycle.feature — focus by a unit's worktree (--branch / --repo).
describe('spec:cyberlegion/unit/lifecycle focus picks a unit by its worktree', () => {
	/** Live tmux units, each in its own session/window, plus a fake exec driving the real adapter. */
	function unitsCtx(units: Array<Partial<AgentRecord> & { id: string; pane?: AgentRecord['pane'] }>) {
		const calls: string[][] = []
		const locations = units
			.filter((u) => u.pane)
			.map((u, i) => `${u.pane?.id} s${i} @${i}`)
			.join('\n')
		const exec: Exec = (cmd, args) => {
			calls.push([cmd, ...args])
			if (cmd !== 'tmux') return null
			if (tmuxVerb(args) === 'list-panes') {
				return args.includes('#{pane_id} #{session_name} #{window_id}')
					? locations
					: locations
							.split('\n')
							.map((l) => l.split(' ')[0])
							.join('\n')
			}
			if (tmuxVerb(args) === 'has-session') return ''
			return null
		}
		for (const u of units) {
			saveAgent(store, {
				handle: u.id,
				harness: 'claude',
				cwd: '/tmp',
				status: 'active',
				createdAt: 'x',
				lastSeen: 'x',
				...u,
			})
		}
		return { calls, ctx: { store, env: { TMUX: 't', CYBERLEGION_AGENT_ID: 'caller' }, exec } as IdContext }
	}
	const tmux = (id: string): AgentRecord['pane'] => ({ mux: 'tmux', id })
	const wt = (branch: string, primaryRoot = '/src/other') => ({ root: `/wt/${branch}`, branch, primaryRoot })
	const focused = (calls: string[][]) =>
		calls.filter((c) => c[0] === 'tmux' && tmuxVerb(c.slice(1)) === 'select-pane').map((c) => c[c.indexOf('-t') + 1])

	it('focus --branch focuses the single live unit whose worktree is on that branch', () => {
		const { calls, ctx } = unitsCtx([
			{ id: 'login1', pane: tmux('%1'), worktree: wt('fix/login') },
			{ id: 'other1', pane: tmux('%2'), worktree: wt('feat/other') },
		])
		const res = focusUnit(ctx, { branch: 'fix/login' })
		expect(res.agent.id).toBe('login1')
		expect(res.pane).toBe('%1')
		expect(focused(calls)).toEqual(['%1'])
	})

	it('focus --repo focuses the single live unit in that repository', () => {
		const { calls, ctx } = unitsCtx([
			{ id: 'cmap1', pane: tmux('%1'), worktree: wt('fix/a', '/src/color-map') },
			{ id: 'other1', pane: tmux('%2'), worktree: wt('fix/b', '/src/cyberlegion') },
		])
		expect(focusUnit(ctx, { repo: 'color-map' }).agent.id).toBe('cmap1')
		expect(focused(calls)).toEqual(['%1'])
	})

	it('focus --repo matches a unit with no worktree by the folder it runs in', () => {
		const { calls, ctx } = unitsCtx([
			{ id: 'cwd1', pane: tmux('%1'), cwd: '/src/color-map', worktree: null },
			{ id: 'other1', pane: tmux('%2'), cwd: '/src/cyberlegion' },
		])
		expect(focusUnit(ctx, { repo: 'color-map' }).agent.id).toBe('cwd1')
		expect(focused(calls)).toEqual(['%1'])
	})

	it('focus --repo prefers the primary checkout over the cwd of a worktree unit', () => {
		// a worktree's own folder (color-map-2) is not the repository's name
		const { ctx } = unitsCtx([
			{ id: 'wt1', pane: tmux('%1'), cwd: '/src/color-map.worktrees/color-map-2', worktree: wt('x', '/src/color-map') },
		])
		expect(focusUnit(ctx, { repo: 'color-map' }).agent.id).toBe('wt1')
		expect(() => focusUnit(ctx, { repo: 'color-map-2' })).toThrow(/no live unit matches --repo "color-map-2"/)
	})

	it('focus --repo and --branch together focus only the unit matching both', () => {
		const { calls, ctx } = unitsCtx([
			{ id: 'login1', pane: tmux('%1'), worktree: wt('fix/login', '/src/color-map') },
			{ id: 'other1', pane: tmux('%2'), worktree: wt('feat/other', '/src/color-map') },
			{ id: 'elsewhere', pane: tmux('%3'), worktree: wt('fix/login', '/src/cyberlegion') },
		])
		expect(focusUnit(ctx, { repo: 'color-map', branch: 'fix/login' }).agent.id).toBe('login1')
		expect(focused(calls)).toEqual(['%1'])
	})

	it('focus by a selector that matches more than one live unit fails with the candidates', () => {
		const { calls, ctx } = unitsCtx([
			{ id: 'dupaaa1', pane: tmux('%1'), worktree: wt('fix/login') },
			{ id: 'dupbbb2', pane: tmux('%2'), worktree: wt('fix/login') },
		])
		let message = ''
		try {
			focusUnit(ctx, { branch: 'fix/login' })
		} catch (err) {
			message = (err as Error).message
		}
		expect(message).toMatch(/matches 2 units/)
		expect(message).toContain('dupaaa1')
		expect(message).toContain('dupbbb2')
		expect(focused(calls)).toEqual([])
	})

	it('focus by a selector that matches no live unit fails naming the selector', () => {
		const { calls, ctx } = unitsCtx([
			{ id: 'other1', pane: tmux('%1'), worktree: wt('feat/other') },
			{ id: 'dead1', pane: tmux('%2'), worktree: wt('fix/login'), status: 'exited' },
		])
		expect(() => focusUnit(ctx, { branch: 'fix/login' })).toThrow(/no live unit matches --branch "fix\/login"/)
		expect(focused(calls)).toEqual([])
	})

	// cyber-mux (>=0.11.0) wraps every adapter it exports so a focus records target ← the caller's
	// pane in its jump history, which `cyber-mux focus --back` follows. The recorder reads the
	// caller's pane from process.env, so the stub sets it there; the file lands in a throwaway dir.
	describe('the focus is recorded in cyber-mux jump history', () => {
		function jumpsAfter(focus: (ctx: IdContext) => unknown, ctx: IdContext) {
			const dir = mkdtempSync(join(tmpdir(), 'cl-jumps-'))
			vi.stubEnv('CYBER_MUX_STATE_DIR', dir)
			vi.stubEnv('TMUX', '/tmp/tmux-1000/default,4242,0')
			vi.stubEnv('TMUX_PANE', '%0')
			try {
				focus(ctx)
			} finally {
				vi.unstubAllEnvs()
			}
			return JSON.parse(readFileSync(join(dir, 'jumps.json'), 'utf8'))
		}

		it('focus by ref records a jump into the peer pane from the caller pane', () => {
			const { ctx } = unitsCtx([{ id: 'peer1', pane: tmux('%1'), worktree: wt('fix/login') }])
			const jumps = jumpsAfter((c) => focusUnit(c, 'peer1'), ctx)
			expect(jumps.servers).toHaveLength(1)
			expect(jumps.servers[0]).toMatchObject({ mux: 'tmux', home: '/tmp/tmux-1000/default', run: '4242' })
			expect(jumps.servers[0].links['%1']).toMatchObject({ from: '%0' })
		})

		it('focus --branch records a jump into the selected unit pane', () => {
			const { ctx } = unitsCtx([
				{ id: 'login1', pane: tmux('%1'), worktree: wt('fix/login') },
				{ id: 'other1', pane: tmux('%2'), worktree: wt('feat/other') },
			])
			const jumps = jumpsAfter((c) => focusUnit(c, { branch: 'fix/login' }), ctx)
			expect(Object.keys(jumps.servers[0].links)).toEqual(['%1'])
			expect(jumps.servers[0].links['%1']).toMatchObject({ from: '%0' })
		})
	})

	it('focus with an empty selector fails', () => {
		const { calls, ctx } = unitsCtx([{ id: 'other1', pane: tmux('%1'), worktree: wt('feat/other') }])
		expect(() => focusUnit(ctx, {})).toThrow(/a ref, --repo, or --branch is required/)
		expect(focused(calls)).toEqual([])
	})
})

describe('the spawned session can invoke the CLI that spawned it', () => {
	// The caller's own invocation — the node binary, its loader flags, and the entry script — as the
	// CLI records it from its own process (`selfInvocation`).
	const self = ['/opt/node/bin/node', '--import', 'file:///opt/tsx/loader.mjs', '/opt/cyberlegion/bin/cyberlegion.mjs']

	it('writes a cyberlegion shim into the unit data dir that re-invokes the caller, passing its arguments on', async () => {
		const res = await spawn({ ...ctx(), self }, { harness: 'claude', task: 't', at: 'pane:right' })
		const shim = join(store.root, 'data', res.agent.id, 'bin', 'cyberlegion')
		expect(readFileSync(shim, 'utf8')).toBe(
			"#!/bin/sh\nexec '/opt/node/bin/node' '--import' 'file:///opt/tsx/loader.mjs' '/opt/cyberlegion/bin/cyberlegion.mjs' \"$@\"\n",
		)
		expect(statSync(shim).mode & 0o111).toBe(0o111)
	})

	it("puts the shim's directory first on the launched session's PATH", async () => {
		const res = await spawn({ ...ctx(), self }, { harness: 'claude', task: 't', at: 'pane:right' })
		const typed = sent.find((a) => a.includes('-l'))?.at(-1) ?? ''
		const bin = join(store.root, 'data', res.agent.id, 'bin')
		expect(typed.startsWith(`PATH='${bin}':"$PATH" `)).toBe(true)
	})

	it("names the shim in CYBERLEGION_CLI, so a plugin hook runs the spawner's CLI rather than one found on PATH", async () => {
		const res = await spawn({ ...ctx(), self }, { harness: 'claude', task: 't', at: 'pane:right' })
		const typed = sent.find((a) => a.includes('-l'))?.at(-1) ?? ''
		const shim = join(store.root, 'data', res.agent.id, 'bin', 'cyberlegion')
		expect(typed).toBe(
			`PATH='${join(shim, '..')}':"$PATH" CYBERLEGION_CLI='${shim}' CYBER_MUX=tmux CYBER_MUX_PANE=$TMUX_PANE claude${EXIT_ECHO}`,
		)
	})

	it('writes the shim before the session opens, so the harness never boots without it', async () => {
		let shimAtOpen: boolean | undefined
		const exec: Exec = (cmd, args) => {
			if (cmd === 'tmux' && tmuxVerb(args) === 'send-keys' && shimAtOpen === undefined) {
				const data = join(store.root, 'data')
				shimAtOpen =
					existsSync(data) && readdirSync(data).some((id) => existsSync(join(data, id, 'bin', 'cyberlegion')))
			}
			return fakeExec(cmd, args)
		}
		await spawn({ ...ctx(), exec, self }, { harness: 'claude', task: 't', at: 'pane:right' })
		expect(shimAtOpen).toBe(true)
	})

	it('quotes a single quote inside a path so the shim still names it exactly', async () => {
		const res = await spawn(
			{ ...ctx(), self: ['/opt/node', "/it's/cli.mjs"] },
			{ harness: 'claude', task: 't', at: 'pane:right' },
		)
		const shim = join(store.root, 'data', res.agent.id, 'bin', 'cyberlegion')
		expect(readFileSync(shim, 'utf8')).toContain(`'/it'\\''s/cli.mjs' "$@"`)
	})

	it('a shim run with arguments hands them to the recorded entry unchanged', async () => {
		const entry = join(mkdtempSync(join(tmpdir(), 'cl-entry-')), 'echo.mjs')
		writeFileSync(entry, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
		const res = await spawn(
			{ ...ctx(), self: [process.execPath, entry] },
			{ harness: 'claude', task: 't', at: 'pane:right' },
		)
		const shim = join(store.root, 'data', res.agent.id, 'bin', 'cyberlegion')
		const out = execFileSync(shim, ['mail', 'send', '--body', 'two words'], { encoding: 'utf8' })
		expect(JSON.parse(out)).toEqual(['mail', 'send', '--body', 'two words'])
	})

	it('a spawn refused at a guard writes no shim', async () => {
		await expect(
			spawn({ ...ctx(), self }, { harness: 'claude', task: 't', cwd: join(primaryRoot, 'missing'), at: 'tab' }),
		).rejects.toThrow(/must already exist/)
		expect(existsSync(join(store.root, 'data'))).toBe(false)
	})

	it('a context with no recorded invocation writes no shim and leaves PATH alone', async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 't', at: 'pane:right' })
		expect(existsSync(join(store.root, 'data', res.agent.id, 'bin'))).toBe(false)
		const typed = sent.find((a) => a.includes('-l'))?.at(-1) ?? ''
		expect(typed).not.toContain('PATH=')
		expect(typed).not.toContain('CYBERLEGION_CLI=')
	})
})

describe('spec:cyberlegion/unit/lifecycle spawn answers the folder-trust prompt before the first turn', () => {
	const CLAUDE_TRUST = (focus: 'no' | 'yes') =>
		` Quick safety check: Is this a project you created or one you trust?\n ${focus === 'no' ? '❯' : ' '} No, exit\n ${focus === 'yes' ? '❯' : ' '} Yes, I trust this folder\n Enter to confirm · Esc to cancel`
	const CODEX_TRUST = ' Do you trust the contents of this directory?\n› 1. Yes, continue\n  2. No, quit'
	const READY = '> \n  ? for shortcuts'

	/**
	 * A tmux pane that runs a harness which shows its trust prompt and answers keys as the real one
	 * does. `screen` draws the harness from the keys pressed so far. Every
	 * send-keys call is recorded in order in `sent`, so the trust keys and the doorbell can be
	 * ordered against each other.
	 */
	function trustExec(screen: (pressed: string[]) => string): Exec {
		const pressed: string[] = []
		let reads = 0
		return (cmd, args) => {
			if (cmd === 'tmux' && tmuxVerb(args) === 'list-panes') return '%9'
			if (cmd === 'tmux' && tmuxVerb(args) === 'has-session') return ''
			if (cmd === 'tmux' && tmuxVerb(args) === 'capture-pane') {
				reads++
				return reads === 1 ? '$ claude' : screen(pressed)
			}
			// keys count from the harness's first frame on; the launch command's own Enter came before it
			if (cmd === 'tmux' && tmuxVerb(args) === 'send-keys' && reads > 0) {
				const literal = args.includes('-l')
				const keys = args.slice(args.indexOf('-t') + 2).filter((a) => a !== '-l')
				for (const k of keys) pressed.push(literal ? `text:${k}` : k)
			}
			return fakeExec(cmd, args)
		}
	}

	/** Claude Code's prompt: Down moves the focus to "Yes"; Enter on "Yes" trusts, on "No" exits. */
	const claudeScreen = (pressed: string[]): string => {
		let focus: 'no' | 'yes' = 'no'
		for (const k of pressed) {
			if (k === 'Down') focus = 'yes'
			if (k === 'Enter') return focus === 'yes' ? READY : '$ '
		}
		return CLAUDE_TRUST(focus)
	}

	/** Index in `sent` of the first send-keys call that carries `needle`. */
	const sentIndex = (needle: (args: string[]) => boolean) => sent.findIndex(needle)
	const isDoorbell = (brief: string) => (a: string[]) => a.includes('-l') && a.some((x) => x.includes(brief))

	it("a worktree spawn accepts the harness's folder-trust prompt, then rings the first turn", async () => {
		const res = await spawnAndWake(
			{ ...ctx(), exec: trustExec(claudeScreen) },
			{ harness: 'claude', task: 't', at: 'pane:right' },
			{ nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		expect(res.trust).toBe('accepted')
		expect(res.trustBlocked).toBeUndefined()
		const down = sentIndex((a) => a.at(-1) === 'Down')
		const enter = sentIndex((a) => a.at(-1) === 'Enter' && sent.indexOf(a) > down)
		const doorbell = sentIndex(isDoorbell(wakeCopy(res.agent)))
		// Down (onto "Yes"), then Enter, then — only after the prompt cleared — the doorbell
		expect(down).toBeGreaterThan(-1)
		expect(enter).toBeGreaterThan(down)
		expect(doorbell).toBeGreaterThan(enter)
	})

	it('a --cwd spawn leaves the trust prompt for a person and rings nothing', async () => {
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-existing-'))
		const res = await spawnAndWake(
			{ ...ctx(), exec: trustExec(claudeScreen) },
			{ harness: 'claude', task: 't', cwd: existingDir, at: 'pane:right' },
			{ nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		expect(res.trust).toBe('needs-human')
		expect(res.rung).toBe(false)
		// no trust key, no doorbell: nothing after the launch command reached the pane
		expect(sent.some((a) => a.at(-1) === 'Down')).toBe(false)
		expect(sent.some(isDoorbell(wakeCopy(res.agent)))).toBe(false)
		expect(res.trustBlocked).toContain(resolve(existingDir))
		expect(res.trustBlocked).toContain('claude')
		expect(res.trustBlocked).toContain(res.pane)
		// the spawn itself landed, so a person can answer the prompt and nudge the unit afterwards
		expect(loadAgent(store, res.agent.id)).toBeTruthy()
	})

	it('a trust prompt that does not clear after the accept keys is reported and rings nothing', async () => {
		const res = await spawnAndWake(
			{ ...ctx(), exec: trustExec(() => CODEX_TRUST) },
			{ harness: 'codex', task: 't', at: 'pane:right' },
			{ nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		expectSpawnEffectIntact(res, worktreeAddCalls)
		expect(res.trust).toBe('stuck')
		expect(res.rung).toBe(false)
		expect(sent.some(isDoorbell(wakeCopy(res.agent)))).toBe(false)
		expect(res.trustBlocked).toContain(res.agent.cwd)
		expect(res.trustBlocked).toContain('codex')
	})

	it("--no-wake still accepts a worktree spawn's trust prompt", async () => {
		const codexScreen = (pressed: string[]) => (pressed.includes('Enter') ? READY : CODEX_TRUST)
		const res = await spawnAndWake(
			{ ...ctx(), exec: trustExec(codexScreen) },
			{ harness: 'codex', task: 't', at: 'pane:right' },
			{ noWake: true, nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		expect(res.trust).toBe('accepted')
		// Codex already highlights "1. Yes, continue", so only Enter is needed to confirm it
		const launched = sentIndex((a) => a.at(-1) === 'Enter')
		expect(sent.slice(launched + 1).some((a) => a.at(-1) === 'Enter')).toBe(true)
		expect(sent.some(isDoorbell(wakeCopy(res.agent)))).toBe(false)
	})

	it('a spawn whose pane settles without a trust prompt sends no trust keys', async () => {
		const res = await spawnAndWake(
			{ ...ctx(), exec: trustExec(() => READY) },
			{ harness: 'claude', task: 't', at: 'pane:right' },
			{ nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		expect(res.trust).toBe('none')
		expect(sent.some((a) => a.at(-1) === 'Down')).toBe(false)
		expect(sent.some(isDoorbell(wakeCopy(res.agent)))).toBe(true)
	})

	const REWORDED =
		' Do you trust the authors of this folder?\n ❯ No, exit\n   Yes, continue\n enter to confirm · esc to cancel'
	const EXITED = 'claude: command not found\ncyberlegion-harness-exited\n$ '

	it.each([
		['shows a trust question spawn does not recognize', REWORDED, 'unrecognized'],
		['has exited back to the shell', EXITED, 'exited'],
	] as const)('a spawn whose pane %s sends no first message', async (_name, screen, state) => {
		const res = await spawnAndWake(
			{ ...ctx(), exec: trustExec(() => screen) },
			{ harness: 'claude', task: 't', at: 'pane:right' },
			{ nudgeOpts: { attempts: 1, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		expect(res.trust).toBe(state)
		expect(res.rung).toBe(false)
		expect(res.trustBlocked).toBeDefined()
		expect(sent.some(isDoorbell(wakeCopy(res.agent)))).toBe(false)
	})

	it.each([
		['a trust dialog', REWORDED, 'unrecognized'],
		['the shell', EXITED, 'exited'],
	] as const)('nothing is typed when %s appears only after the screen settled', async (_name, screen, state) => {
		let settled = 0
		// the harness is still loading while spawn watches, and draws the screen only afterwards
		const late = () => (settled++ < 4 ? 'Loading' : screen)
		const res = await spawnAndWake(
			{ ...ctx(), exec: trustExec(late) },
			{ harness: 'claude', task: 't', at: 'pane:right' },
			{ nudgeOpts: { attempts: 6, settleMs: 0, sleep: async () => {} }, trustOpts: NO_TRUST_WAIT },
		)
		expect(res.rung).toBe(false)
		expect(res.trust).toBe(state)
		expect(res.trustBlocked).toBeDefined()
		expect(sent.some(isDoorbell(wakeCopy(res.agent)))).toBe(false)
	})

	it('the launch line prints a marker when the harness returns to the shell', async () => {
		const res = await spawn(ctx(), { harness: 'claude', task: 't', at: 'pane:right' })
		const typed = sent.find((a) => a.includes('-l'))?.at(-1) ?? ''
		expect(typed).toMatch(/claude; echo cyberlegion-harness-''exited$/)
		expect(res.launch).toBe('claude')
	})
})

describe('spec:cyberlegion/unit/lifecycle spawn cuts the worktree from the freshly fetched upstream', () => {
	interface Origin {
		/** No origin remote at all. */
		none?: boolean
		/** The fetch of origin fails (offline, auth). */
		fetchFails?: boolean
		/** What `origin/HEAD` points at after the fetch; null when it is not recorded. */
		head?: string | null
	}

	/** A git that answers the base-resolution probes per `origin`, recording every git call. */
	function originExec(origin: Origin, gitCalls: string[][], herdrCalls?: string[][]): Exec {
		return (cmd, args) => {
			if (cmd === 'git') {
				gitCalls.push(args)
				if (args.includes('--git-common-dir')) return `${primaryRoot}/.git`
				if (args.includes('remote') && args.includes('get-url')) {
					return origin.none ? null : 'https://example.test/repo.git'
				}
				if (args.includes('fetch')) return origin.fetchFails ? null : ''
				if (args.includes('symbolic-ref')) return origin.head === undefined ? 'origin/main' : origin.head
				if (args.includes('worktree')) return ''
				return null
			}
			if (herdrCalls) {
				herdrCalls.push(args)
				if (args[0] === 'worktree' && args[1] === 'create') {
					return JSON.stringify({
						result: {
							root_pane: { pane_id: 'w9:p1', tab_id: 'w9:tT' },
							worktree: { branch: 'b', path: mkdtempSync(join(tmpdir(), 'cl-wt-')) },
							workspace: { workspace_id: 'w9' },
						},
					})
				}
				return null
			}
			if (tmuxVerb(args) === 'split-window' || tmuxVerb(args) === 'new-window') return '%9\t@1'
			return null
		}
	}

	const addCall = (gitCalls: string[][]) => gitCalls.find((c) => c.includes('worktree') && c.includes('add'))
	const fetched = (gitCalls: string[][]) => gitCalls.some((c) => c.includes('fetch'))

	function spawnWith(origin: Origin, gitCalls: string[][], input: { base?: string } = {}) {
		return spawn(
			{ store, env: { TMUX: 't' }, exec: originExec(origin, gitCalls), now: () => 1 },
			{ harness: 'claude', task: 't', at: 'tab', ...input },
		)
	}

	it('a spawn with no --base fetches origin and cuts the worktree from its default branch', async () => {
		const gitCalls: string[][] = []
		const res = await spawnWith({}, gitCalls)
		const fetchAt = gitCalls.findIndex((c) => c.includes('fetch'))
		const addAt = gitCalls.findIndex((c) => c.includes('worktree') && c.includes('add'))
		expect(fetchAt).toBeGreaterThanOrEqual(0)
		expect(gitCalls[fetchAt]).toEqual(expect.arrayContaining(['-C', primaryRoot, 'fetch', 'origin']))
		expect(fetchAt).toBeLessThan(addAt)
		expect(addCall(gitCalls)?.at(-1)).toBe('origin/main')
		expect(res.base).toEqual({ ref: 'origin/main' })
	})

	it('--base cuts the worktree from the ref it names, without fetching', async () => {
		const gitCalls: string[][] = []
		const res = await spawnWith({}, gitCalls, { base: 'feature/stack-on-me' })
		expect(addCall(gitCalls)?.at(-1)).toBe('feature/stack-on-me')
		expect(fetched(gitCalls)).toBe(false)
		expect(res.base).toEqual({ ref: 'feature/stack-on-me' })
	})

	it('a spawn whose fetch of origin fails falls back to local HEAD and says so', async () => {
		const gitCalls: string[][] = []
		const res = await spawnWith({ fetchFails: true }, gitCalls)
		expect(addCall(gitCalls)?.at(-1)).toBe('HEAD')
		expect(res.base?.ref).toBe('HEAD')
		expect(res.base?.fallback).toMatch(/fetch.*origin.*failed/i)
	})

	it('a spawn in a repository with no origin remote falls back to local HEAD and says so', async () => {
		const gitCalls: string[][] = []
		const res = await spawnWith({ none: true }, gitCalls)
		expect(fetched(gitCalls)).toBe(false)
		expect(addCall(gitCalls)?.at(-1)).toBe('HEAD')
		expect(res.base?.ref).toBe('HEAD')
		expect(res.base?.fallback).toMatch(/no origin remote/i)
	})

	it('a spawn whose origin has no default branch recorded falls back to local HEAD and says so', async () => {
		const gitCalls: string[][] = []
		const res = await spawnWith({ head: null }, gitCalls)
		expect(addCall(gitCalls)?.at(-1)).toBe('HEAD')
		expect(res.base?.ref).toBe('HEAD')
		expect(res.base?.fallback).toMatch(/default branch.*unknown/i)
	})

	it('the atomic route cuts the worktree from the same base as the plain route', async () => {
		const gitCalls: string[][] = []
		const herdrCalls: string[][] = []
		await spawn(
			{ store, env: { CYBER_MUX: 'herdr' }, exec: originExec({}, gitCalls, herdrCalls), now: () => 1 },
			{ harness: 'claude', task: 't', at: 'workspace' },
		)
		const create = herdrCalls.find((c) => c[0] === 'worktree' && c[1] === 'create')
		expect(create?.[(create?.indexOf('--base') ?? -2) + 1]).toBe('origin/main')
	})

	it('--base is mutually exclusive with --cwd', async () => {
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-existing-'))
		const gitCalls: string[][] = []
		await expect(
			spawn(
				{ store, env: { TMUX: 't' }, exec: originExec({}, gitCalls), now: () => 1 },
				{ harness: 'claude', task: 't', cwd: existingDir, base: 'main' },
			),
		).rejects.toThrow(/cannot combine/)
		expect(addCall(gitCalls)).toBeUndefined()
		expect(store.listAgents()).toEqual([])
	})

	it('a --cwd spawn creates no worktree and so reports no base', async () => {
		const existingDir = mkdtempSync(join(tmpdir(), 'cl-existing-'))
		const gitCalls: string[][] = []
		const res = await spawn(
			{ store, env: { TMUX: 't' }, exec: originExec({}, gitCalls), now: () => 1 },
			{ harness: 'claude', task: 't', cwd: existingDir },
		)
		expect(fetched(gitCalls)).toBe(false)
		expect(res.base).toBeUndefined()
	})
})
