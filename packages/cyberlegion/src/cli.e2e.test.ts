import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquire } from 'cyber-agentkit/worktrees'
import { openStore } from 'cynapse'
import { beforeEach, describe, expect, it } from 'vitest'
import { FileStore } from './store/file-store.ts'

// Exercises the actual built CLI entrypoint (bin → dist/cli.mjs) end-to-end, over an isolated
// --space hub root per test so runs never collide with a real global hub.
const BIN = fileURLToPath(new URL('../bin/cyberlegion.mjs', import.meta.url))

let space: string
beforeEach(() => {
	space = join(mkdtempSync(join(tmpdir(), 'cl-e2e-')), 'hub')
})

// Strip any ambient multiplexer signal from the inherited env: these tests drive identity through
// fresh registration or an explicit $CYBERLEGION_AGENT_ID, so a real tmux/herdr pane in the host
// env (this suite may itself run inside one) must not key or override the caller's self-identity.
// The host harness's conversation id keys self-identity too (#284), so it goes with them.
const MUX_ENV_KEYS = [
	'CLAUDE_CODE_SESSION_ID',
	'TMUX',
	'TMUX_PANE',
	'HERDR_ENV',
	'HERDR_PANE_ID',
	'HERDR_SOCKET_PATH',
	'CYBER_MUX',
	'CYBER_MUX_PANE',
	'CYBERLEGION_MUX',
	'CYBERLEGION_MUX_PANE',
]
function pathWithoutGrok(path: string): string {
	return path
		.split(':')
		.filter((dir) => dir && !existsSync(join(dir, 'grok')))
		.join(':')
}

function baseEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const merged = { ...process.env, ...env }
	for (const k of MUX_ENV_KEYS) if (!(k in env)) delete merged[k]
	// An explicit `undefined` REMOVES the key rather than blanking it. `detectHarness` tests key
	// PRESENCE for the cursor/codex families (`Object.keys(env).some(k => k.startsWith('CODEX'))`),
	// so setting one to '' still detects a harness — only deletion clears the signal.
	for (const [k, v] of Object.entries(env)) if (v === undefined) delete merged[k]
	if (env.PATH === undefined) merged.PATH = pathWithoutGrok(merged.PATH ?? '')
	return merged
}

/** The caller's env with every harness signal `detectHarness` reads removed, so `register` cannot
 * detect one. This suite may itself run under a harness, so the keys are read off the live env
 * rather than hardcoded. */
function withoutHarnessSignals(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const cleared: NodeJS.ProcessEnv = { ...env, CLAUDECODE: undefined, CLAUDE_CODE_ENTRYPOINT: undefined }
	for (const k of Object.keys(process.env)) {
		if (k.startsWith('CURSOR') || k.startsWith('CODEX') || k.startsWith('GROK')) cleared[k] = undefined
	}
	return cleared
}

/** Run the CLI against a given --space hub root. */
function legionAt(hub: string, args: string[], env: NodeJS.ProcessEnv = {}): string {
	// --space is defined on each leaf subcommand, not the root program, so it must follow the
	// group/verb tokens rather than precede them.
	return execFileSync('node', [BIN, ...args, '--space', hub], {
		// Outside any repository: `unit prune` reclaims leases in the repository it runs in, and this
		// package's own checkout holds real ones that an empty test hub has no record of.
		cwd: dirname(hub),
		encoding: 'utf8',
		env: baseEnv(env),
	})
}

function legion(args: string[], env: NodeJS.ProcessEnv = {}): string {
	return legionAt(space, args, env)
}

/** Like `legion` but also returns stderr and the exit status (for warning/next-step/exit assertions).
 * `execFileSync` throws on a non-zero exit, so it can witness "exits 0" only by not throwing —
 * which says nothing when the command is EXPECTED to produce output either way. `status` is the
 * only direct observation of the clause the hook scenarios freeze. */
function legionOut(
	args: string[],
	env: NodeJS.ProcessEnv = {},
): {
	stdout: string
	stderr: string
	status: number | null
} {
	const res = spawnSync('node', [BIN, ...args, '--space', space], {
		cwd: dirname(space),
		encoding: 'utf8',
		env: baseEnv(env),
	})
	return { stdout: res.stdout, stderr: res.stderr, status: res.status }
}

describe('spec:cyberlegion/unit', () => {
	describe('unit group', () => {
		it('register prints the new identity as TOON by default', () => {
			const out = legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
			expect(out).toContain('handle: alice')
			expect(out).toContain('harness: claude')
		})

		it('register --format json emits parseable JSON', () => {
			const out = legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice', '--format', 'json'])
			expect(JSON.parse(out)).toMatchObject({ handle: 'alice', harness: 'claude' })
		})

		it('who lists every non-exited unit with a definitive aggregate line', () => {
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
			legion(['unit', 'register', '--harness', 'cursor', '--handle', 'bob'])
			const out = legion(['unit', 'who'])
			expect(out).toContain('alice')
			expect(out).toContain('bob')
			expect(out).toContain('units[2]{id,handle,harness,status,activity,pane,shared}:')
			expect(out).toContain('2 units')
		})

		it('who --same-server lists only the units on the caller multiplexer server (#241)', () => {
			const onA = (pane: string) => ({ TMUX: '/tmp/cl-srv-a,1,0', TMUX_PANE: pane })
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'], onA('%1'))
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'bob'], {
				TMUX: '/tmp/cl-srv-b,1,0',
				TMUX_PANE: '%2',
			})
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'carol'])
			const out = legion(['unit', 'who', '--same-server'], onA('%3'))
			expect(out).toContain('alice')
			expect(out).not.toContain('bob')
			expect(out).not.toContain('carol')
			expect(out).toContain('1 units')
		})

		it('who --same-server fails outside a multiplexer pane', () => {
			const { status, stderr } = legionOut(['unit', 'who', '--same-server'])
			expect(status).not.toBe(0)
			expect(stderr).toMatch(/tmux or herdr pane/)
		})

		it('prune reports each pruned unit as exited or deleted with a deleted count', () => {
			const store = new FileStore(space)
			const rec = {
				harness: 'claude' as const,
				cwd: '/gone',
				pane: null,
				status: 'exited' as const,
				createdAt: '2026-01-01T00:00:00.000Z',
				lastSeen: '2026-01-01T00:00:00.000Z',
			}
			store.putAgent({ ...rec, id: 'gone1', handle: 'gone1' })
			store.putAgent({
				...rec,
				id: 'kept1',
				handle: 'kept1',
				worktree: { root: mkdtempSync(join(tmpdir(), 'cl-wt-')) },
			})
			const out = legion(['unit', 'prune'])
			expect(out).toContain('gone1,deleted')
			expect(out).not.toContain('kept1')
			expect(out).toContain('1 pruned (1 deleted)')
			expect(store.getAgent('gone1')).toBeUndefined()
			expect(store.getAgent('kept1')?.status).toBe('exited')
		})

		it('prune keeps the last sharer of a worktree with unlanded work and deletes the last sharer of one whose work landed', () => {
			const repo = mkdtempSync(join(tmpdir(), 'cl-repo-'))
			const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' })
			const commit = (cwd: string, m: string) =>
				git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', m)
			git(repo, 'init', '-q', '-b', 'main')
			commit(repo, 'init')
			const unlanded = `${repo}.unlanded`
			const landed = `${repo}.landed`
			git(repo, 'worktree', 'add', '-q', '-b', 'unlanded', unlanded)
			git(repo, 'worktree', 'add', '-q', '-b', 'landed', landed)
			commit(unlanded, 'work not on main')
			const store = new FileStore(space)
			const rec = {
				harness: 'claude' as const,
				pane: null,
				status: 'exited' as const,
				createdAt: '2026-01-01T00:00:00.000Z',
				lastSeen: '2026-01-01T00:00:00.000Z',
				worktree: null,
			}
			store.putAgent({
				...rec,
				id: 'keep1',
				handle: 'keep1',
				cwd: unlanded,
				sharedWorktree: { root: unlanded, primaryRoot: repo, owner: 'gone' },
			})
			store.putAgent({
				...rec,
				id: 'drop1',
				handle: 'drop1',
				cwd: landed,
				sharedWorktree: { root: landed, primaryRoot: repo, owner: 'gone' },
			})
			const out = legion(['unit', 'prune'])
			expect(out).toContain('drop1,deleted')
			expect(out).not.toContain('keep1')
			expect(store.getAgent('drop1')).toBeUndefined()
			expect(store.getAgent('keep1')?.status).toBe('exited')
		})

		it('prune never marks exited a unit whose session reads working or blocked', () => {
			const store = new FileStore(space)
			const rec = {
				harness: 'claude' as const,
				cwd: '/w',
				pane: null,
				status: 'active',
				createdAt: '2026-01-01T00:00:00.000Z',
				lastSeen: '2026-01-01T00:00:00.000Z',
			}
			store.putAgent({ ...rec, id: 'busy1', handle: 'busy1', conversation: 'conv-busy' })
			store.putAgent({ ...rec, id: 'asks1', handle: 'asks1', conversation: 'conv-asks' })
			store.putAgent({ ...rec, id: 'idle1', handle: 'idle1', conversation: 'conv-idle' })
			const claude = mkdtempSync(join(tmpdir(), 'cl-claude-'))
			mkdirSync(join(claude, 'sessions'))
			for (const [conv, status] of [
				['conv-busy', 'busy'],
				['conv-asks', 'waiting'],
				['conv-idle', 'idle'],
			]) {
				const body = JSON.stringify({ pid: process.pid, sessionId: conv, status })
				writeFileSync(join(claude, 'sessions', `${conv}.json`), body)
			}
			const out = legion(['unit', 'prune'], { CLAUDE_CONFIG_DIR: claude })
			expect(out).toContain('idle1,deleted')
			expect(out).toContain('1 pruned (1 deleted)')
			expect(store.getAgent('busy1')?.status).toBe('active')
			expect(store.getAgent('asks1')?.status).toBe('active')
		})

		it('prune --dry-run reports what prune would do and changes nothing', () => {
			const store = new FileStore(space)
			store.putAgent({
				id: 'gone1',
				handle: 'gone1',
				harness: 'claude',
				cwd: '/w',
				pane: null,
				status: 'active',
				createdAt: '2026-01-01T00:00:00.000Z',
				lastSeen: '2026-01-01T00:00:00.000Z',
			})
			const before = JSON.stringify(store.getAgent('gone1'))
			const toon = legion(['unit', 'prune', '--dry-run'])
			expect(toon).toContain('stale[1]{kind,handle,worktree,activity,action,reason}:')
			expect(toon).toContain('session-gone,gone1,-,unknown,prune')
			expect(toon).toContain('1 stale (1 prune, 0 close, 0 remove, 0 keep)')
			const json = JSON.parse(legion(['unit', 'prune', '--dry-run', '--format', 'json']))
			expect(json).toMatchObject([{ kind: 'session-gone', id: 'gone1', action: 'prune' }])
			expect(JSON.stringify(store.getAgent('gone1'))).toBe(before)
		})

		it('prune releases the lease of an exited unit whose leased worktree has landed and reports it deleted', async () => {
			const repo = mkdtempSync(join(tmpdir(), 'cl-repo-'))
			const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })
			git(repo, 'init', '-q', '-b', 'main')
			git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')
			const lease = await acquire({ primaryRoot: repo, holder: 'cyberlegion:done1', branch: 'done1' })
			const lockFile = join(git(lease.worktree, 'rev-parse', '--path-format=absolute', '--git-dir').trim(), 'locked')
			const store = new FileStore(space)
			store.putAgent({
				id: 'done1',
				handle: 'done1',
				harness: 'claude',
				cwd: lease.worktree,
				pane: null,
				status: 'exited',
				createdAt: '2026-01-01T00:00:00.000Z',
				lastSeen: '2026-01-01T00:00:00.000Z',
				worktree: {
					root: lease.worktree,
					branch: 'done1',
					primaryRoot: repo,
					lease: { leaseId: lease.leaseId, holder: lease.holder },
				},
			})
			expect(existsSync(lockFile)).toBe(true)
			const out = legion(['unit', 'prune'])
			expect(out).toContain('done1,deleted,released')
			expect(out).toContain('1 pruned (1 deleted)')
			expect(store.getAgent('done1')).toBeUndefined()
			expect(existsSync(lockFile)).toBe(false)
			expect(existsSync(lease.worktree)).toBe(true)
		})

		it('prune releases a landed lease no unit record holds, in the repository it runs in', async () => {
			const repo = mkdtempSync(join(tmpdir(), 'cl-repo-'))
			const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })
			git(repo, 'init', '-q', '-b', 'main')
			git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')
			const lease = await acquire({ primaryRoot: repo, holder: 'cyberlegion:nobody1', branch: 'nobody1' })
			const lockFile = join(git(lease.worktree, 'rev-parse', '--path-format=absolute', '--git-dir').trim(), 'locked')
			const taken = new Date(Date.now() - 60 * 60 * 1000)
			utimesSync(lockFile, taken, taken)

			const out = execFileSync('node', [BIN, 'unit', 'prune', '--space', space], {
				cwd: repo,
				encoding: 'utf8',
				env: baseEnv({ HOME: dirname(space) }),
			})

			// The process probe cannot be faked here, so either outcome of it is a report of this lease.
			expect(out).toContain('nobody1,-,-,')
			expect(out).toContain('0 pruned (0 deleted), 1 unrecorded leases')
			expect(existsSync(lease.worktree)).toBe(true)
		})

		it('who reports a definitive empty state when nothing is registered', () => {
			const out = legion(['unit', 'who'])
			expect(out).toContain('0 units')
		})

		it('who shows the worktree a unit shares, and "-" for a unit that shares none', () => {
			const store = new FileStore(space)
			const base = {
				harness: 'claude' as const,
				cwd: '/src/repo.worktrees/repo-1',
				pane: null,
				status: 'active',
				createdAt: '2026-01-01T00:00:00.000Z',
				lastSeen: '2026-01-01T00:00:00.000Z',
			}
			const shared = { root: '/src/repo.worktrees/repo-1', branch: 'b', owner: 'owner1' }
			store.putAgent({ ...base, id: 'sharer1', handle: 'sharer', worktree: null, sharedWorktree: shared })
			store.putAgent({ ...base, id: 'plain1', handle: 'plain' })
			const whoToon = legion(['unit', 'who'])
			expect(whoToon).toMatch(/units\[2\]\{[^}]*\bshared\b/)
			expect(whoToon).toContain('/src/repo.worktrees/repo-1')
			const whoJson = JSON.parse(legion(['unit', 'who', '--format', 'json']))
			expect(whoJson.find((a: { id: string }) => a.id === 'sharer1').sharedWorktree).toEqual(shared)
			expect(whoJson.find((a: { id: string }) => a.id === 'plain1').sharedWorktree).toBeUndefined()
			expect(legion(['unit', 'show', 'sharer1'])).toContain('shared: /src/repo.worktrees/repo-1')
			expect(legion(['unit', 'show', 'plain1'])).toContain('shared: -')
			expect(JSON.parse(legion(['unit', 'show', 'sharer1', '--format', 'json'])).sharedWorktree).toEqual(shared)
		})

		it("who reports each unit's activity, and unknown when no source reports it", () => {
			const store = new FileStore(space)
			const base = {
				harness: 'claude' as const,
				cwd: '/w',
				pane: null,
				status: 'active',
				createdAt: '2026-01-01T00:00:00.000Z',
				lastSeen: '2026-01-01T00:00:00.000Z',
			}
			store.putAgent({ ...base, id: 'busy1', handle: 'busy', conversation: 'conv-busy' })
			store.putAgent({ ...base, id: 'quiet1', handle: 'quiet', conversation: 'conv-none' })
			const claude = mkdtempSync(join(tmpdir(), 'cl-claude-'))
			mkdirSync(join(claude, 'sessions'))
			// The test process itself stands in for the live Claude session: a pid that is alive.
			writeFileSync(
				join(claude, 'sessions', `${process.pid}.json`),
				JSON.stringify({ pid: process.pid, sessionId: 'conv-busy', status: 'busy' }),
			)
			const env = { CLAUDE_CONFIG_DIR: claude }
			const whoToon = legion(['unit', 'who'], env)
			expect(whoToon).toMatch(/units\[2\]\{[^}]*\bactivity\b/)
			const whoJson = JSON.parse(legion(['unit', 'who', '--format', 'json'], env))
			const activity = (id: string) => whoJson.find((a: { id: string }) => a.id === id).activity
			expect([activity('busy1'), activity('quiet1')]).toEqual(['working', 'unknown'])
			expect(legion(['unit', 'show', 'busy'], env)).toContain('activity: working')
			expect(JSON.parse(legion(['unit', 'show', 'quiet', '--format', 'json'], env)).activity).toBe('unknown')
		})

		it('the top-level who command behaves like unit who', () => {
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
			expect(legion(['who'])).toContain('alice')
		})
	})

	describe('whoami', () => {
		it("whoami prints this session's own identity", () => {
			const env = { CYBERLEGION_AGENT_ID: 'alice1' }
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'], env)
			const out = legion(['unit', 'whoami'], env)
			expect(out).toContain('handle: alice')
			expect(out).toContain('harness: claude')
			expect(out).toContain('status: active')
		})

		it('whoami errors when the session has no identity yet', () => {
			expect(() => legion(['unit', 'whoami'])).toThrow()
			const { stderr } = legionOut(['unit', 'whoami'])
			expect(stderr).toMatch(/register/i)
		})

		it("whoami errors when the session's self id has no agent record", () => {
			const env = { CYBERLEGION_AGENT_ID: 'ghost1' }
			expect(() => legion(['unit', 'whoami'], env)).toThrow()
			const { stderr } = legionOut(['unit', 'whoami'], env)
			expect(stderr).toMatch(/registered self id \\"ghost1\\" has no agent record/)
		})
	})

	describe('standing identity — unit register --standing', () => {
		it('mints a standing record for a fresh handle', () => {
			const out = legion(['unit', 'register', '--standing', '--handle', 'homa'])
			expect(out).toContain('handle: homa')
			expect(out).toContain('kind: standing')
		})

		it('unit register --standing warns when a live session already claims that handle', () => {
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'homa'])
			const { stdout, stderr } = legionOut(['unit', 'register', '--standing', '--handle', 'homa'])
			expect(stderr).toMatch(/live session already claims/i)
			expect(stdout).toContain('kind: standing')
			const who = JSON.parse(legion(['unit', 'who', '--all', '--format', 'json']))
			expect(who.filter((a: { handle: string }) => a.handle === 'homa')).toHaveLength(2)
		})

		it('who lists a standing record alongside session agents', () => {
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			const out = legion(['unit', 'who'])
			expect(out).toContain('alice')
			expect(out).toContain('homa')
			expect(out).toContain('2 units')
		})

		it('bare unit register --standing lists the standing records', () => {
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			legion(['unit', 'register', '--standing', '--handle', 'ops'])
			const listed = JSON.parse(legion(['unit', 'register', '--standing', '--format', 'json'])) as { handle: string }[]
			const handles = listed.map((a) => a.handle)
			expect(handles).toContain('homa')
			expect(handles).toContain('ops')
			expect(handles).not.toContain('alice')
		})

		it("unit register --standing --home --harness records the owner's home and its harness", () => {
			const desk = mkdtempSync(join(tmpdir(), 'cl-desk-'))
			const out = legion(['unit', 'register', '--standing', '--handle', 'keeper', '--home', desk, '--harness', 'codex'])
			expect(out).toContain(`home: ${desk}`)
			expect(out).toContain('launch: harness codex')
			const rec = new FileStore(space).getAgent('standing-keeper')
			expect(rec?.home).toEqual({ dir: desk, harness: 'codex' })
		})

		it('a home with no launch is refused', () => {
			const desk = mkdtempSync(join(tmpdir(), 'cl-desk-'))
			const { status, stderr } = legionOut(['unit', 'register', '--standing', '--handle', 'keeper', '--home', desk])
			expect(status).not.toBe(0)
			expect(stderr).toContain('exactly one of --agent or --harness')
			expect(new FileStore(space).getAgent('standing-keeper')).toBeUndefined()
		})

		it('a home flag on a session registration is refused', () => {
			const desk = mkdtempSync(join(tmpdir(), 'cl-desk-'))
			const { status, stderr } = legionOut(['unit', 'register', '--harness', 'claude', '--home', desk])
			expect(status).not.toBe(0)
			expect(stderr).toContain('a home belongs only to a named standing owner')
		})
	})

	describe('standing owner presence — unit claim', () => {
		// The caller's pane + multiplexer in one env: $CYBER_MUX is the override probeMultiplexer
		// trusts outright (so the claim's spawn-capability gate passes with no real mux), and
		// $CYBER_MUX_PANE is the fast-path pane that keys the caller's own self-id.
		const claimEnv = (pane: string) => ({ CYBER_MUX: 'tmux', CYBER_MUX_PANE: pane })

		/** A registered caller in its own pane — the unit a claim binds as the presence. */
		const caller = (handle: string, pane: string) => {
			const env = claimEnv(pane)
			const rec = JSON.parse(
				legion(['unit', 'register', '--harness', 'claude', '--handle', handle, '--format', 'json'], env),
			)
			return { env, id: rec.id as string }
		}

		it("unit claim binds the caller's unit as a standing owner's presence", () => {
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			const alice = caller('alice', '%1')
			const out = legion(['unit', 'claim', 'homa'], alice.env)
			expect(out).toContain('owner: homa')
			expect(out).toContain(`presence: ${alice.id}`)
		})

		it('unit claim --show reports the bound unit', () => {
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			const alice = caller('alice', '%1')
			legion(['unit', 'claim', 'homa'], alice.env)
			expect(legion(['unit', 'claim', 'homa', '--show'])).toContain(`presence: ${alice.id}`)
		})

		it('unit claim --show reports a definitive none when nothing is bound', () => {
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			expect(legion(['unit', 'claim', 'homa', '--show'])).toContain('presence: none')
		})

		it('unit claim --clear unbinds the presence', () => {
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			const alice = caller('alice', '%1')
			legion(['unit', 'claim', 'homa'], alice.env)
			expect(legion(['unit', 'claim', 'homa', '--clear'])).toContain('presence: none')
			expect(legion(['unit', 'claim', 'homa', '--show'])).toContain('presence: none')
		})

		it('unit claim --clear is a no-op when no presence is bound', () => {
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			expect(() => legion(['unit', 'claim', 'homa', '--clear'])).not.toThrow()
			expect(legion(['unit', 'claim', 'homa', '--show'])).toContain('presence: none')
		})

		it('claiming a handle with no standing record fails loud rather than minting one', () => {
			const alice = caller('alice', '%1')
			expect(() => legion(['unit', 'claim', 'homa'], alice.env)).toThrow()
			const { stderr } = legionOut(['unit', 'claim', 'homa'], alice.env)
			expect(stderr).toMatch(/no standing owner \\"homa\\"/)
			const standing = JSON.parse(legion(['unit', 'register', '--standing', '--format', 'json'])) as unknown[]
			expect(standing).toHaveLength(0)
		})

		// --clear is forgiving about nothing being bound, never about the owner not existing.
		it('clearing a presence for a handle with no standing record fails loud too', () => {
			expect(() => legion(['unit', 'claim', 'homa', '--clear'])).toThrow()
			const { stderr } = legionOut(['unit', 'claim', 'homa', '--clear'])
			expect(stderr).toMatch(/no standing owner \\"homa\\"/)
		})

		it('unit claim throws when the caller reports no multiplexer', () => {
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			const noMux = { CYBER_MUX: 'none', CYBERLEGION_AGENT_ID: 'lone1' }
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'lone'], noMux)
			expect(() => legion(['unit', 'claim', 'homa'], noMux)).toThrow()
			const { stderr } = legionOut(['unit', 'claim', 'homa'], noMux)
			expect(stderr).toMatch(/needs a multiplexer to open panes/)
			expect(legion(['unit', 'claim', 'homa', '--show'])).toContain('presence: none')
		})

		it('unit claim throws when the caller has no self id', () => {
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			const alice = caller('alice', '%1')
			legion(['unit', 'claim', 'homa'], alice.env)
			const unregistered = claimEnv('%2')
			expect(() => legion(['unit', 'claim', 'homa'], unregistered)).toThrow()
			const { stderr } = legionOut(['unit', 'claim', 'homa'], unregistered)
			expect(stderr).toMatch(/no identity in this session/)
			expect(legion(['unit', 'claim', 'homa', '--show'])).toContain(`presence: ${alice.id}`)
		})

		it('unit claim --format json emits parseable JSON for bind, show, and clear', () => {
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			const alice = caller('alice', '%1')
			expect(JSON.parse(legion(['unit', 'claim', 'homa', '--format', 'json'], alice.env))).toMatchObject({
				owner: 'homa',
				presence: alice.id,
			})
			expect(JSON.parse(legion(['unit', 'claim', 'homa', '--show', '--format', 'json']))).toEqual({
				presence: alice.id,
			})
			expect(JSON.parse(legion(['unit', 'claim', 'homa', '--clear', '--format', 'json']))).toEqual({ presence: null })
			expect(JSON.parse(legion(['unit', 'claim', 'homa', '--show', '--format', 'json']))).toEqual({ presence: null })
		})
	})

	describe('register says when it mints a unit (#284)', () => {
		const pane = { TMUX: 't', TMUX_PANE: '%41', CLAUDE_CODE_SESSION_ID: 'conv-e2e' }

		it('register in a pane no unit holds says on stderr that it minted a new unit', () => {
			const first = legionOut(['unit', 'register', '--harness', 'claude', '--format', 'json'], pane)
			expect(first.stderr).toContain(`minted new unit ${JSON.parse(first.stdout).id}`)
		})

		it('register in a session resumed into a new pane rebinds its unit and says nothing about minting', () => {
			const first = JSON.parse(legion(['unit', 'register', '--harness', 'claude', '--format', 'json'], pane))
			const again = legionOut(['unit', 'register', '--harness', 'claude', '--format', 'json'], {
				...pane,
				TMUX_PANE: '%42',
			})
			expect(JSON.parse(again.stdout).id).toBe(first.id)
			expect(again.stderr).not.toContain('minted')
		})
	})

	describe('attach — the hub main pane', () => {
		const paneEnv = (pane: string) => ({ TMUX: 't', TMUX_PANE: pane })

		it("attach records the caller's current pane as the hub main pane", () => {
			legion(['attach'], paneEnv('%1'))
			expect(legion(['attach', '--show'])).toContain('mainPane: %1')
		})

		it('attach throws when the caller is in no multiplexer pane', () => {
			expect(() => legion(['attach'])).toThrow()
			expect(legion(['attach', '--show'])).toContain('mainPane: none')
		})

		it('binding from a different pane moves the main pane', () => {
			legion(['attach'], paneEnv('%1'))
			legion(['attach'], paneEnv('%2'))
			expect(legion(['attach', '--show'])).toContain('mainPane: %2')
		})

		it('attach --clear removes the binding', () => {
			legion(['attach'], paneEnv('%1'))
			legion(['attach', '--clear'])
			expect(legion(['attach', '--show'])).toContain('mainPane: none')
		})

		it('attach --clear is a no-op when nothing is bound', () => {
			expect(() => legion(['attach', '--clear'])).not.toThrow()
			expect(legion(['attach', '--show'])).toContain('mainPane: none')
		})

		it('attach --show prints the bound pane', () => {
			legion(['attach'], paneEnv('%5'))
			expect(legion(['attach', '--show'])).toContain('mainPane: %5')
		})

		it('attach --show reports a definitive none when unbound', () => {
			expect(legion(['attach', '--show'])).toContain('mainPane: none')
		})

		it('binding a main pane neither creates nor requires a standing owner', () => {
			legion(['attach'], paneEnv('%1'))
			const standing = JSON.parse(legion(['unit', 'register', '--standing', '--format', 'json'])) as {
				handle: string
			}[]
			expect(standing).toHaveLength(0)
		})
	})

	describe('bare invocation — content-first status (AXI #8)', () => {
		it('bare cyberlegion prints a compact status and exits 0', () => {
			// execFileSync throws on a non-zero exit, so reaching the assertions proves exit 0.
			const out = legion([])
			expect(out).toContain('self: -')
			expect(out).toContain('unread: 0')
			expect(out).toContain('units: 0')
		})

		it("bare status reflects this session's own identity, unread, and live units", () => {
			const env = { CYBERLEGION_AGENT_ID: 'alice1' }
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'], env)
			legion(['mail', 'send', '--to', 'alice', '--subject', 'hi', '--body', 'yo'], env)
			const out = legion([], env)
			expect(out).toContain('self: alice')
			expect(out).toContain('unread: 1')
			expect(out).toContain('units: 1')
		})

		it('--format json emits a parseable status', () => {
			expect(JSON.parse(legion(['--format', 'json']))).toMatchObject({ self: null, unread: 0, units: 0 })
		})
	})

	// spec: focus, nudge, read: error cases (unresolvable ref, no live pane) — paneTargetOf (session.ts)
	// guards both before any command touches the session adapter, so nothing is focused/delivered/
	// scraped on either error. These tests never reach a real session adapter, since paneTargetOf
	// throws first — proving the guard runs before any adapter call.
	describe('focus, nudge, read: error cases', () => {
		it('focus on an unresolvable ref errors and focuses nothing', () => {
			const { stderr } = legionOut(['unit', 'focus', 'ghost'])
			expect(() => legion(['unit', 'focus', 'ghost'])).toThrow()
			expect(stderr).toMatch(/no agent addressable as/)
			expect(stderr).toContain('ghost')
		})

		it('focus on a unit with no known session pane errors and focuses nothing', () => {
			// Registering with no mux env in the child process (baseEnv strips TMUX/HERDR_*) yields a
			// unit with pane: null — a registered id that paneTargetOf still cannot address.
			const rec = JSON.parse(
				legion(['unit', 'register', '--harness', 'claude', '--handle', 'nopane', '--format', 'json']),
			)
			expect(rec.pane).toBeNull()
			const { stderr } = legionOut(['unit', 'focus', rec.id])
			expect(() => legion(['unit', 'focus', rec.id])).toThrow()
			expect(stderr).toMatch(/no known session pane/)
		})

		it('focus refuses a ref given together with a selector', () => {
			const { stderr } = legionOut(['unit', 'focus', 'ghost', '--branch', 'fix/login'])
			expect(() => legion(['unit', 'focus', 'ghost', '--branch', 'fix/login'])).toThrow()
			expect(stderr).toMatch(/a ref and --repo\/--branch cannot be combined/)
		})

		it('focus with neither a ref nor a selector fails', () => {
			const { stderr } = legionOut(['unit', 'focus'])
			expect(() => legion(['unit', 'focus'])).toThrow()
			expect(stderr).toMatch(/a ref, --repo, or --branch is required/)
		})

		it('focus --branch on a branch no live unit is on fails naming the selector', () => {
			const { stderr } = legionOut(['unit', 'focus', '--branch', 'fix/login'])
			expect(() => legion(['unit', 'focus', '--branch', 'fix/login'])).toThrow()
			expect(JSON.parse(stderr).error).toBe('no live unit matches --branch "fix/login"')
		})

		it('focus --repo on a repo no live unit is in fails naming the selector', () => {
			const { stderr } = legionOut(['unit', 'focus', '--repo', 'color-map'])
			expect(() => legion(['unit', 'focus', '--repo', 'color-map'])).toThrow()
			expect(JSON.parse(stderr).error).toBe('no live unit matches --repo "color-map"')
		})

		it('nudge on an unresolvable ref errors and delivers nothing', () => {
			const { stderr } = legionOut(['unit', 'nudge', 'ghost'])
			expect(() => legion(['unit', 'nudge', 'ghost'])).toThrow()
			expect(stderr).toMatch(/no agent addressable as/)
			expect(stderr).toContain('ghost')
		})

		it('nudge on a unit with no known session pane errors and delivers nothing', () => {
			const rec = JSON.parse(
				legion(['unit', 'register', '--harness', 'claude', '--handle', 'nopane', '--format', 'json']),
			)
			expect(rec.pane).toBeNull()
			const { stderr } = legionOut(['unit', 'nudge', rec.id])
			expect(() => legion(['unit', 'nudge', rec.id])).toThrow()
			expect(stderr).toMatch(/no known session pane/)
		})

		it('read on an unresolvable ref errors and scrapes nothing', () => {
			const { stderr } = legionOut(['unit', 'read', 'ghost'])
			expect(() => legion(['unit', 'read', 'ghost'])).toThrow()
			expect(stderr).toMatch(/no agent addressable as/)
			expect(stderr).toContain('ghost')
		})

		it('read on a unit with no known session pane errors and scrapes nothing', () => {
			const rec = JSON.parse(
				legion(['unit', 'register', '--harness', 'claude', '--handle', 'nopane', '--format', 'json']),
			)
			expect(rec.pane).toBeNull()
			const { stderr } = legionOut(['unit', 'read', rec.id])
			expect(() => legion(['unit', 'read', rec.id])).toThrow()
			expect(stderr).toMatch(/no known session pane/)
		})

		// spec: close on an unresolvable id errors and reaps nothing — at the CLI, close resolves the
		// ref through resolveAgent (id/handle/branch) BEFORE decommission, so an unresolvable id throws
		// the same "no agent addressable" message as the rest of the cluster and reaps nothing.
		// cynapse is installed here (a dev dependency), so the unit lifecycle is mirrored into the store
		// $CYNAPSE_HOME names: registered live, then retired on close (#153 stage 1). Both commands run
		// from a scratch directory outside any repository: `register` records the caller's checkout, and
		// `close` refuses a primary checkout, so inheriting the suite's cwd would make the result depend
		// on whether the suite runs in a linked worktree or the primary checkout.
		it('unit register then unit close leave the participant live, then retired', () => {
			const home = mkdtempSync(join(tmpdir(), 'cl-cyn-'))
			const outside = mkdtempSync(join(tmpdir(), 'cl-cyn-cwd-'))
			const run = (args: string[]) =>
				execFileSync('node', [BIN, ...args, '--space', space], {
					cwd: outside,
					encoding: 'utf8',
					env: baseEnv({ CYNAPSE_HOME: home }),
				})
			const rec = JSON.parse(
				run(['unit', 'register', '--harness', 'claude', '--handle', 'mirrored', '--format', 'json']),
			)
			const participant = () => {
				const cyn = openStore({ path: join(home, 'cynapse.db') })
				try {
					return cyn.participants().find((p) => p.key === `cyberlegion:unit/${rec.id}`)
				} finally {
					cyn.close()
				}
			}
			expect(participant()).toMatchObject({ kind: 'agent', name: 'mirrored', status: 'live' })
			run(['unit', 'close', rec.id, '--keep-worktree'])
			expect(participant()?.status).toBe('retired')
		})

		it('close on an unresolvable id errors and reaps nothing', () => {
			const { stderr } = legionOut(['unit', 'close', 'ghost'])
			expect(() => legion(['unit', 'close', 'ghost'])).toThrow()
			expect(stderr).toMatch(/no agent addressable as/)
			expect(stderr).toContain('ghost')
		})
	})
})

// `--task -` reads the brief from the CALLER'S OWN STDIN. In-process that reader is always
// injected (`resolveBrief(input, () => 'stdin brief')`), which proves only that a supplied reader is
// called — the default `() => readFileSync(0, 'utf8')` was reachable from no test at all, so
// replacing it with a constant left the suite green while every piped brief was silently discarded.
// A real child process is the only place process stdin exists, so this drives the built CLI through
// a whole spawn: a real git repo, a real worktree, a stub multiplexer, and text on stdin.
describe('spec:cyberlegion/unit/lifecycle — --task - reads the brief from stdin', () => {
	const PIPED = 'seal the north greenhouse vents'

	/** A throwaway git repo (spawn resolves its primary checkout with real git) plus a `tmux` stub on
	 * PATH answering the two calls an open makes. The repo sits INSIDE a container dir so the
	 * worktree spawn checks out beside it lands there too. */
	function spawnFixture(): { repo: string; binDir: string } {
		const container = mkdtempSync(join(tmpdir(), 'cl-stdin-'))
		const repo = join(container, 'repo')
		mkdirSync(repo, { recursive: true })
		const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' })
		git('init', '-q', '.')
		git('config', 'user.email', 'unit@cyberlegion.test')
		git('config', 'user.name', 'cyberlegion test')
		git('commit', '-q', '--allow-empty', '-m', 'init')
		const binDir = join(container, 'bin')
		mkdirSync(binDir, { recursive: true })
		// tmux's `open` asks for `#{pane_id}\t#{window_id}`; everything else is a no-op success. cyber-mux
		// prefixes every call with `-u`, so the verb is the first argument after it.
		writeFileSync(
			join(binDir, 'tmux'),
			'#!/bin/sh\n[ "$1" = -u ] && shift\ncase "$1" in\n  new-window|split-window) printf \'%%9\\t@1\\n\' ;;\n  *) : ;;\nesac\nexit 0\n',
			{ mode: 0o755 },
		)
		return { repo, binDir }
	}

	it("pipes stdin into the peer's brief file", () => {
		const { repo, binDir } = spawnFixture()
		const out = execFileSync(
			'node',
			[BIN, 'unit', 'spawn', '--harness', 'claude', '--task', '-', '--no-wake', '--format', 'json', '--space', space],
			{
				encoding: 'utf8',
				cwd: repo,
				input: PIPED, // the brief arrives ONLY on stdin — no --task text, no --brief-file
				env: { ...baseEnv({ CYBER_MUX: 'tmux' }), PATH: `${binDir}:${process.env.PATH ?? ''}` },
			},
		)
		const res = JSON.parse(out)
		// The brief the peer will be pointed at holds exactly what was piped in — read back off disk
		// through the store, so a reader that returned a constant, an empty string, or the flag's own
		// '-' is visible as the file's contents rather than only as a return value.
		expect(new FileStore(space).readBrief(res.agent.id)).toBe(PIPED)
		expect(readFileSync(res.agent.brief, 'utf8')).toBe(PIPED)
	}, 20_000)
})

describe('mail group', () => {
	it('send + inbox + read + ack round-trip', () => {
		const alice = JSON.parse(
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice', '--format', 'json']),
		)
		legion(['unit', 'register', '--harness', 'cursor', '--handle', 'bob'])
		const who: { handle: string; id: string }[] = JSON.parse(legion(['unit', 'who', '--format', 'json']))
		const bobId = who.find((a) => a.handle === 'bob')!.id

		const sent = JSON.parse(
			legion(['mail', 'send', '--from', alice.id, '--to', 'bob', '--body', 'ping', '--format', 'json']),
		)

		const bobEnv = { CYBERLEGION_AGENT_ID: bobId }
		const inboxOut = legion(['mail', 'inbox', '--from', 'alice'], bobEnv)
		expect(inboxOut).toContain('1 messages (1 unread)')

		const readOut = legion(['mail', 'read', sent.id], bobEnv)
		expect(readOut).toContain('ping')

		const ackOut = legion(['mail', 'ack', sent.id], bobEnv)
		expect(ackOut).toContain(`acked: ${sent.id}`)

		const afterAck = legion(['mail', 'inbox', '--unread'], bobEnv)
		expect(afterAck).toContain('0 messages (0 unread)')
	})

	it('mail send --blocked marks the message, and mail inbox lists blocked and the sender origin', () => {
		const alice = JSON.parse(
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice', '--format', 'json']),
		)
		const bob = JSON.parse(legion(['unit', 'register', '--harness', 'cursor', '--handle', 'bob', '--format', 'json']))
		// Plant a located sender, so the origin column has something to show whatever checkout this runs in.
		new FileStore(space).putAgent({
			...alice,
			pane: { mux: 'herdr', id: 'p3' },
			worktree: { root: '/code/cyberlegion.worktrees/cl-1', branch: 'feat/x', primaryRoot: '/code/cyberlegion' },
		})
		const send = (extra: string[]) =>
			JSON.parse(
				legion(['mail', 'send', '--from', alice.id, '--to', 'bob', '--no-nudge', '--format', 'json', ...extra]),
			)
		const asked = send(['--body', 'which one?', '--blocked'])
		const told = send(['--body', 'fyi'])
		expect(asked.blocked).toBe(true)
		expect(told.blocked).toBeUndefined()

		const bobEnv = { CYBERLEGION_AGENT_ID: bob.id }
		const toon = legion(['mail', 'inbox'], bobEnv)
		expect(toon).toContain('messages[2]{id,from,subject,read,blocked,origin}:')
		const row = (id: string) => toon.split('\n').find((l) => l.includes(id)) ?? ''
		expect(row(asked.id)).toContain('true,"cyberlegion@feat/x, herdr pane p3"')
		expect(row(told.id)).toContain('false,"cyberlegion@feat/x, herdr pane p3"')

		const json = JSON.parse(legion(['mail', 'inbox', '--format', 'json'], bobEnv))
		expect(json[0].origin).toEqual({
			pane: { mux: 'herdr', id: 'p3' },
			repo: '/code/cyberlegion',
			worktree: '/code/cyberlegion.worktrees/cl-1',
			branch: 'feat/x',
		})
	})

	it('mail inbox lists a message stored with no origin with an empty origin and blocked false', () => {
		const bob = JSON.parse(legion(['unit', 'register', '--harness', 'cursor', '--handle', 'bob', '--format', 'json']))
		new FileStore(space).putMessage(bob.id, {
			id: '1-abcdef',
			from: 'gone',
			fromHandle: 'gone',
			to: bob.id,
			body: 'legacy',
			ts: 1,
			sentAt: new Date(1).toISOString(),
		})
		const row = legion(['mail', 'inbox'], { CYBERLEGION_AGENT_ID: bob.id })
			.split('\n')
			.find((l) => l.includes('1-abcdef'))
		expect(row?.trim()).toMatch(/^1-abcdef,gone,[^,]*,false,false,(""|)$/)
	})

	it('mail read --ack prints the body and consumes the message in one step, idempotently', () => {
		const alice = JSON.parse(
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice', '--format', 'json']),
		)
		legion(['unit', 'register', '--harness', 'cursor', '--handle', 'bob'])
		const who: { handle: string; id: string }[] = JSON.parse(legion(['unit', 'who', '--format', 'json']))
		const bobEnv = { CYBERLEGION_AGENT_ID: who.find((a) => a.handle === 'bob')!.id }
		const sent = JSON.parse(
			legion(['mail', 'send', '--from', alice.id, '--to', 'bob', '--body', 'brief', '--format', 'json']),
		)

		const out = legion(['mail', 'read', sent.id, '--ack'], bobEnv)
		expect(out).toContain('brief')
		expect(out).toContain('acked: true')
		expect(legion(['mail', 'inbox', '--unread'], bobEnv)).toContain('0 messages (0 unread)')

		// idempotent: a second read --ack still prints the body and exits 0 (no double-ack error)
		const again = JSON.parse(legion(['mail', 'read', sent.id, '--ack', '--format', 'json'], bobEnv))
		expect(again.body).toBe('brief')
		expect(again.acked).toBe(false)
	})

	it('inbox reports a definitive empty state and exits 0 for a registered caller with no mail', () => {
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		const who = JSON.parse(legion(['unit', 'who', '--format', 'json']))
		const aliceId = who[0].id
		const out = legion(['mail', 'inbox'], { CYBERLEGION_AGENT_ID: aliceId })
		expect(out).toContain('0 messages (0 unread)')
	})

	it('mail hook emits the hookSpecificOutput shape as raw JSON on stdout, not TOON', () => {
		// A payload-BEARING caller: the shape can only be asserted when there is something to inject.
		// The sibling test below covers the empty case, and asserting stdout is empty says nothing
		// about serialization — which is how this scenario read as covered while unbound.
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'bob'])
		const who = JSON.parse(legion(['unit', 'who', '--format', 'json']))
		const aliceId = who.find((a: { handle: string }) => a.handle === 'alice').id
		const bobId = who.find((a: { handle: string }) => a.handle === 'bob').id
		legion(['mail', 'send', '--from', bobId, '--to', 'alice', '--body', 'ping', '--no-nudge'])

		const out = legion(['mail', 'hook', '--event', 'SessionStart'], { CYBERLEGION_AGENT_ID: aliceId })
		const parsed = JSON.parse(out) // raw JSON, parseable — a TOON payload throws here
		expect(parsed.hookSpecificOutput.hookEventName).toBe('SessionStart')
		expect(parsed.hookSpecificOutput.additionalContext).toContain('ping')
	})

	it('mail hook preserves a legacy spawning status on the record it round-trips', () => {
		// The frozen When is "it runs mail hook" — and the COMMAND does more than injectInbox: it
		// touches the caller first, which loads, mutates and re-saves the record. That write is the
		// one place a status could be normalized, and calling injectInbox directly never reaches it.
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'bob'])
		const who = JSON.parse(legion(['unit', 'who', '--format', 'json']))
		const aliceId = who.find((a: { handle: string }) => a.handle === 'alice').id
		const bobId = who.find((a: { handle: string }) => a.handle === 'bob').id
		legion(['mail', 'send', '--from', bobId, '--to', 'alice', '--body', 'ping', '--no-nudge'])

		// plant the retired status an older hub would have written, then run the real command
		const store = new FileStore(space)
		const rec = store.getAgent(aliceId)
		if (!rec) throw new Error('fixture: alice not registered')
		store.putAgent({ ...rec, status: 'spawning' })

		const out = legion(['mail', 'hook', '--event', 'SessionStart'], { CYBERLEGION_AGENT_ID: aliceId })
		expect(JSON.parse(out).hookSpecificOutput.additionalContext).toContain('ping')
		expect(new FileStore(space).getAgent(aliceId)?.status).toBe('spawning') // preserved verbatim
	})

	it('mail hook exits 0 for an unregistered caller with no identity and no pane', () => {
		// The "exits 0" clause of the three unregistered-caller scenarios. Bound in-process they
		// assert injectInbox returns null, which observes no exit code at all — the command could
		// exit non-zero and fail the harness turn with the suite green. Only a real process shows it.
		const res = spawnSync('node', [BIN, 'mail', 'hook', '--event', 'SessionStart', '--space', space], {
			encoding: 'utf8',
			env: baseEnv({}),
		})
		expect(res.status).toBe(0) // never fails the harness turn
		expect(res.stdout.trim()).toBe('')
	})

	// ── The "exits 0" clause the in-process bindings cannot see ──────────────────────────────────
	//
	// Every hook scenario below ends with "the command exits 0" — the whole point of the hook's
	// defensive catches is that a hub-read failure never fails the harness turn. `injectInbox`
	// returns a payload in-process and observes NO exit code at all, so a `process.exitCode` set
	// inside any of those catches (or on the way out of the command) fails every real harness turn
	// with the suite green. Only a real process shows it.
	it('rejects the retired PostToolUse event with a non-zero exit and no payload', () => {
		// A project hook an older init wrote still calls --event PostToolUse; the failure is the signal
		// to re-run init, which removes it.
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'], { CYBERLEGION_AGENT_ID: 'alice1' })
		const res = legionOut(['mail', 'hook', '--event', 'PostToolUse'], { CYBERLEGION_AGENT_ID: 'alice1' })
		expect(res.status).not.toBe(0)
		expect(res.stdout).toBe('')
		expect(JSON.parse(res.stderr).error).toBe('unsupported --event "PostToolUse" (expected SessionStart)')
	})

	describe('mail hook exits 0 on every degraded path', () => {
		/** A registered caller in no multiplexer pane, holding one unread message. Returns its id. */
		function callerWithMail(handle: string, id: string): string {
			legion(['unit', 'register', '--harness', 'claude', '--handle', handle], { CYBERLEGION_AGENT_ID: id })
			legion(['unit', 'register', '--harness', 'claude', '--handle', `${handle}-sender`])
			const who = JSON.parse(legion(['unit', 'who', '--format', 'json']))
			const senderId = who.find((a: { handle: string }) => a.handle === `${handle}-sender`).id
			legion(['mail', 'send', '--from', senderId, '--to', handle, '--body', `${handle} own message`, '--no-nudge'])
			return senderId
		}

		it('no standing owner means no owner-mail section, and the command exits 0', () => {
			callerWithMail('alice', 'alice1') // a registry of non-standing records only
			const res = legionOut(['mail', 'hook', '--event', 'SessionStart'], { CYBERLEGION_AGENT_ID: 'alice1' })
			expect(res.status).toBe(0)
			expect(res.stdout).toContain('alice own message')
			expect(res.stdout).not.toContain('Owner mail')
		})

		it('a failing main-pane lookup drops the owner-mail section, keeps own mail, and exits 0', () => {
			callerWithMail('alice', 'alice1')
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			legion(['mail', 'send', '--from', 'alice', '--to', 'homa', '--body', 'owner report', '--no-nudge'])
			// The main-pane pointer is a FILE; a directory in its place makes the read throw for real,
			// inside the running command, rather than through an injected fake the CLI never sees.
			mkdirSync(join(space, 'main-pane.id'), { recursive: true })
			const res = legionOut(['mail', 'hook', '--event', 'SessionStart'], { CYBERLEGION_AGENT_ID: 'alice1' })
			expect(res.status).toBe(0) // the harness turn is never failed
			expect(res.stdout).toContain('alice own message') // ...and the caller's own mail survives
			expect(res.stdout).not.toContain('Owner mail')
			expect(res.stdout).not.toContain('owner report')
		})

		it('a failing registry read drops the owner-mail section, keeps own mail, and exits 0', () => {
			callerWithMail('alice', 'alice1')
			legion(['unit', 'register', '--standing', '--handle', 'homa'])
			legion(['mail', 'send', '--from', 'alice', '--to', 'homa', '--body', 'owner report', '--no-nudge'])
			// No main pane bound, so the owner block reaches the registry listing — the failure is what
			// removes it. A junk record file makes the listing throw inside the command.
			writeFileSync(join(space, 'agents', 'broken.json'), '{ not json')
			const res = legionOut(['mail', 'hook', '--event', 'SessionStart'], { CYBERLEGION_AGENT_ID: 'alice1' })
			expect(res.status).toBe(0)
			expect(res.stdout).toContain('alice own message')
			expect(res.stdout).not.toContain('Owner mail')
			expect(res.stdout).not.toContain('owner report')
		})

		// The two auto-register arms are the degraded paths this block missed. Both frozen scenarios
		// end in "And the command exits 0", and both clauses were unbound: a `process.exitCode = 1`
		// on the successful auto-register path, or inside its best-effort catch, left the whole suite
		// green while every hook call from a real live pane failed the harness turn. The in-process
		// bindings assert `injectInbox(...)` returns null and observe no exit code at all.
		it('a live-pane session with no identity auto-registers and still exits 0', () => {
			// The frozen Given puts this pane in as the bound main pane.
			mkdirSync(space, { recursive: true })
			writeFileSync(join(space, 'main-pane.id'), 'herdr-pane-e2e-1')
			const res = legionOut(['mail', 'hook', '--event', 'SessionStart'], {
				HERDR_ENV: '1',
				HERDR_PANE_ID: 'herdr-pane-e2e-1',
				CLAUDECODE: '1', // a detectable harness, so `register` succeeds rather than throwing
			})
			expect(res.status).toBe(0)
			expect(res.stdout).toBe('') // nothing to surface: the fresh identity has no mail
			const who = JSON.parse(legion(['unit', 'who', '--format', 'json']))
			expect(who).toHaveLength(1) // ...and the auto-register actually happened
		})

		it('auto-register that cannot detect a harness still exits 0', () => {
			// Every harness signal is removed, so `register` throws inside the hook's own catch and
			// the command bails before any section is built.
			const res = legionOut(
				['mail', 'hook', '--event', 'SessionStart'],
				withoutHarnessSignals({ HERDR_ENV: '1', HERDR_PANE_ID: 'herdr-pane-e2e-2' }),
			)
			expect(res.status).toBe(0) // the turn survives the failed registration
			expect(res.stdout).toBe('')
			const who = JSON.parse(legion(['unit', 'who', '--format', 'json']))
			expect(who).toHaveLength(0) // the failed register left nothing behind
		})
	})

	it('mail hook injects nothing for a registered caller with an empty inbox', () => {
		// A standing owner with nothing unread exists, so no owner section accumulates either.
		// NOTE: this covers the "injects nothing" scenario only. The raw-JSON/not-TOON payload SHAPE is a different
		// scenario and is not asserted here — the old title claimed it and the body never checked it.
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		const who = JSON.parse(legion(['unit', 'who', '--format', 'json']))
		const aliceId = who.find((a: { handle: string }) => a.handle === 'alice').id
		const out = legion(['mail', 'hook', '--event', 'SessionStart'], { CYBERLEGION_AGENT_ID: aliceId })
		expect(out.trim()).toBe('') // empty inbox — nothing injected, still exit 0
	})
})

describe("another unit's mail — mail inbox --unit", () => {
	/** Register a session unit and return its record; `exited` flips it to exited on disk. */
	function unitRec(handle: string, exited = false): { id: string } {
		const rec = JSON.parse(legion(['unit', 'register', '--harness', 'claude', '--handle', handle, '--format', 'json']))
		if (exited) {
			const store = new FileStore(space)
			const r = store.getAgent(rec.id)
			if (r) store.putAgent({ ...r, status: 'exited' })
		}
		return rec
	}

	it('lists an exited unit’s unread mail by handle without acking it or needing an identity', () => {
		unitRec('alice')
		const bob = unitRec('bob')
		legion(['mail', 'send', '--from', 'alice', '--to', 'bob', '--subject', 'left behind', '--body', 'hello'])
		const store = new FileStore(space)
		const r = store.getAgent(bob.id)
		if (r) store.putAgent({ ...r, status: 'exited' })
		const res = legionOut(['mail', 'inbox', '--unit', 'bob', '--unread'], { CYBERLEGION_AGENT_ID: undefined })
		expect(res.status).toBe(0)
		expect(res.stdout).toContain(`unit: ${bob.id}`)
		expect(res.stdout).toContain('mailbox: present')
		expect(res.stdout).toContain('left behind')
		expect(res.stdout).toContain('1 messages (1 unread)')
		expect(store.listInbox(bob.id).unread).toHaveLength(1)
	})

	it('reports a unit that never received mail as having no mailbox, in TOON and JSON', () => {
		const bob = unitRec('bob', true)
		const toon = legion(['mail', 'inbox', '--unit', bob.id, '--unread'])
		expect(toon).toContain('mailbox: none')
		expect(toon).toContain('no mailbox')
		const json = JSON.parse(legion(['mail', 'inbox', '--unit', bob.id, '--unread', '--format', 'json']))
		expect(json).toEqual({ unit: bob.id, handle: 'bob', mailbox: 'none', messages: [] })
	})

	it('reports a present mailbox with no unread mail as present and empty', () => {
		unitRec('alice')
		const bob = unitRec('bob')
		const sent = JSON.parse(
			legion(['mail', 'send', '--from', 'alice', '--to', 'bob', '--body', 'x', '--no-nudge', '--format', 'json']),
		)
		legion(['mail', 'ack', sent.id], { CYBERLEGION_AGENT_ID: bob.id })
		const json = JSON.parse(legion(['mail', 'inbox', '--unit', 'bob', '--unread', '--format', 'json']))
		expect(json).toMatchObject({ unit: bob.id, mailbox: 'present', messages: [] })
		expect(legion(['mail', 'inbox', '--unit', 'bob', '--unread'])).toContain('0 messages (0 unread)')
	})

	it('reports an unreadable mailbox as its own state and exits non-zero', () => {
		unitRec('alice')
		const bob = unitRec('bob')
		legion(['mail', 'send', '--from', 'alice', '--to', 'bob', '--body', 'x'])
		writeFileSync(join(space, 'inbox', bob.id, '2-bad.json'), '{ torn')
		const res = legionOut(['mail', 'inbox', '--unit', 'bob', '--unread', '--format', 'json'])
		expect(res.status).toBe(1)
		const json = JSON.parse(res.stdout)
		expect(json).toMatchObject({ unit: bob.id, mailbox: 'unreadable', messages: [] })
		expect(json.error).toMatch(/2-bad\.json/)
	})

	it('errors on a ref that names no unit', () => {
		const res = legionOut(['mail', 'inbox', '--unit', 'ghost'])
		expect(res.status).toBe(1)
		expect(res.stderr).toContain('no unit addressable as \\"ghost\\"')
	})

	it('refuses --unit together with --owner', () => {
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		unitRec('bob')
		const res = legionOut(['mail', 'inbox', '--unit', 'bob', '--owner', 'homa'])
		expect(res.status).not.toBe(0)
	})
})

describe('the standing owner mailbox — mail --owner', () => {
	it('mail send --to <owner> delivers exactly one message to the standing owner inbox', () => {
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		legion(['mail', 'send', '--from', 'alice', '--to', 'homa', '--body', 'report'])
		const out = legion(['mail', 'inbox', '--owner', 'homa'])
		expect(out).toContain('1 messages (1 unread)')
	})

	it('mail inbox --owner lists the standing owner mailbox, not the caller own inbox', () => {
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		const alice = JSON.parse(
			legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice', '--format', 'json']),
		)
		legion(['mail', 'send', '--from', 'alice', '--to', 'homa', '--body', 'owner mail one'])
		legion(['mail', 'send', '--from', 'alice', '--to', 'homa', '--body', 'owner mail two'])
		legion(['mail', 'send', '--from', 'alice', '--to', 'alice', '--body', 'callers own mail'])
		const out = legion(['mail', 'inbox', '--owner', 'homa'], { CYBERLEGION_AGENT_ID: alice.id })
		expect(out).toContain('2 messages (2 unread)')
		expect(out).not.toContain('callers own mail')
	})

	it('mail read <id> --owner peeks the owner mailbox without consuming', () => {
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		const sent = JSON.parse(
			legion(['mail', 'send', '--from', 'alice', '--to', 'homa', '--body', 'peek me', '--format', 'json']),
		)
		const readOut = legion(['mail', 'read', sent.id, '--owner', 'homa'])
		expect(readOut).toContain('peek me')
		const afterRead = legion(['mail', 'inbox', '--owner', 'homa', '--unread'])
		expect(afterRead).toContain('1 messages (1 unread)')
	})

	it('mail read <id> --ack --owner consumes an owner message in one step, idempotently', () => {
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		const sent = JSON.parse(
			legion(['mail', 'send', '--from', 'alice', '--to', 'homa', '--body', 'consume me', '--format', 'json']),
		)
		const out = legion(['mail', 'read', sent.id, '--ack', '--owner', 'homa'])
		expect(out).toContain('consume me')
		expect(out).toContain('acked: true')
		expect(legion(['mail', 'inbox', '--owner', 'homa', '--unread'])).toContain('0 messages (0 unread)')
		// idempotent through the owner codepath: a second read --ack still prints, exits 0
		const again = JSON.parse(legion(['mail', 'read', sent.id, '--ack', '--owner', 'homa', '--format', 'json']))
		expect(again.body).toBe('consume me')
		expect(again.acked).toBe(false)
	})

	it('mail ack <id> --owner moves the owner message to the read state', () => {
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		const sent = JSON.parse(
			legion(['mail', 'send', '--from', 'alice', '--to', 'homa', '--body', 'ack me', '--format', 'json']),
		)
		const ackOut = legion(['mail', 'ack', sent.id, '--owner', 'homa'])
		expect(ackOut).toContain(`acked: ${sent.id}`)
		const afterAck = legion(['mail', 'inbox', '--owner', 'homa', '--unread'])
		expect(afterAck).toContain('0 messages (0 unread)')
	})

	it('two concurrent mail ack --owner of the same message — the first succeeds, the second errors', () => {
		legion(['unit', 'register', '--standing', '--handle', 'homa'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		const sent = JSON.parse(
			legion(['mail', 'send', '--from', 'alice', '--to', 'homa', '--body', 'once', '--format', 'json']),
		)
		legion(['mail', 'ack', sent.id, '--owner', 'homa']) // first ack succeeds
		expect(() => legion(['mail', 'ack', sent.id, '--owner', 'homa'])).toThrow() // second ack errors
		const read = JSON.parse(legion(['mail', 'inbox', '--owner', 'homa', '--format', 'json']))
		expect(read.filter((m: { id: string }) => m.id === sent.id)).toHaveLength(1)
	})

	it('mail --owner on a non-standing handle errors rather than reading a session inbox', () => {
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'liveSession'])
		expect(() => legion(['mail', 'inbox', '--owner', 'liveSession'])).toThrow()
	})
})

// The push-side doorbell, driven through the real CLI flag (not wakeRecipient directly), so the
// --no-nudge → behavior wiring is actually exercised. A live-pane recipient without --no-nudge
// attempts the ring; the mux is pinned to tmux and the pane does not exist, so the ring fails and
// surfaces a best-effort "doorbell not confirmed" warning on stderr (never failing the send). That
// warning is the observable that separates "ring attempted" from "ring suppressed": with --no-nudge
// no ring is attempted and no warning appears. The slow baseline send exhausts nudge's retry cap
// (~4s), hence the widened timeouts.
describe('spec:cyberlegion/mail/doorbell — CLI --no-nudge', () => {
	const muxEnv = { CYBER_MUX: 'tmux' }

	it('--no-nudge suppresses the delivery doorbell to a peer (the flag reaches the behavior)', () => {
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'bob'], { TMUX: 't', TMUX_PANE: '%77' })
		// Baseline (non-vacuity): a live-pane peer without --no-nudge attempts the ring → stderr warning,
		// send still succeeds.
		const attempted = legionOut(['mail', 'send', '--from', 'alice', '--to', 'bob', '--body', 'wake'], muxEnv)
		expect(attempted.stdout).toContain('sent:')
		expect(attempted.stderr).toMatch(/doorbell/i)
		// --no-nudge suppresses the ring → no warning, message still delivered.
		const suppressed = legionOut(
			['mail', 'send', '--from', 'alice', '--to', 'bob', '--no-nudge', '--body', 'quiet'],
			muxEnv,
		)
		expect(suppressed.stdout).toContain('sent:')
		expect(suppressed.stderr).not.toMatch(/doorbell/i)
	}, 20_000)

	it("--no-nudge suppresses the doorbell to a standing owner's bound main pane", () => {
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'alice'])
		legion(['unit', 'register', '--standing', '--handle', 'owner'])
		legion(['attach'], { TMUX: 't', TMUX_PANE: '%9' }) // bind the main pane — the human's live presence
		// Baseline (non-vacuity): a standing-owner send with a bound main pane attempts the ring → stderr warning.
		const attempted = legionOut(['mail', 'send', '--from', 'alice', '--to', 'owner', '--body', 'report'], muxEnv)
		expect(attempted.stderr).toMatch(/doorbell/i)
		// --no-nudge suppresses the ring to the bound main pane → no warning.
		const suppressed = legionOut(
			['mail', 'send', '--from', 'alice', '--to', 'owner', '--no-nudge', '--body', 'quiet'],
			muxEnv,
		)
		expect(suppressed.stdout).toContain('sent:')
		expect(suppressed.stderr).not.toMatch(/doorbell/i)
	}, 20_000)
})

describe('AXI fail-loud behavior', () => {
	it('an unknown flag fails loud with a nonzero exit', () => {
		expect(() => legion(['unit', 'who', '--bogus'])).toThrow()
	})

	it('mail send without a caller identity fails with a structured stderr error', () => {
		expect(() => legion(['mail', 'send', '--to', 'ghost', '--body', 'hi'])).toThrow()
	})

	it('unit spawn --at rejects a value outside the allowed set (window was removed)', () => {
		const { stderr } = legionOut(['unit', 'spawn', '--harness', 'claude', '--task', 't', '--at', 'window'])
		expect(() => legion(['unit', 'spawn', '--harness', 'claude', '--task', 't', '--at', 'window'])).toThrow()
		expect(stderr).toMatch(/Allowed choices are pane:right, pane:down, tab, workspace/)
	})
})

describe('agent group', () => {
	function agentsProject(): string {
		const dir = mkdtempSync(join(tmpdir(), 'cl-agent-'))
		mkdirSync(join(dir, '.agents', 'agents'), { recursive: true })
		return dir
	}

	function writeDef(dir: string, name: string, contents: string): void {
		writeFileSync(join(dir, '.agents', 'agents', `${name}.md`), contents)
	}

	it('list reports a definitive empty state when no defs exist', () => {
		const dir = agentsProject()
		const out = legion(['agent', 'list', '--dir', dir])
		expect(out).toContain('0 agent definitions')
	})

	it('list shows name/model/harness for every def', () => {
		const dir = agentsProject()
		writeDef(dir, 'reviewer', '---\nmodel: sonnet\nharness: claude\n---\n\nReview it.\n')
		writeDef(dir, 'writer', '---\nmodel: opus\n---\n\nWrite it.\n')
		const out = legion(['agent', 'list', '--dir', dir])
		expect(out).toContain('2 agent definitions')
		expect(out).toContain('reviewer')
		expect(out).toContain('writer')
	})

	it('show reports the resolved model/effort/harness/warm/interactive and truncated instructions', () => {
		const dir = agentsProject()
		const longBody = 'x'.repeat(300)
		writeDef(dir, 'reviewer', `---\nmodel: sonnet\neffort: high\nharness: claude\nwarm: true\n---\n\n${longBody}\n`)
		const out = legion(['agent', 'show', 'reviewer', '--dir', dir])
		expect(out).toContain('model: sonnet')
		expect(out).toContain('effort: high')
		expect(out).toContain('harness: claude')
		expect(out).toContain('warm: true')
		expect(out).toContain('pass --full')
		expect(out).not.toContain(longBody)
	})

	it('show --full prints the entire instructions body', () => {
		const dir = agentsProject()
		const longBody = 'y'.repeat(300)
		writeDef(dir, 'reviewer', `---\nmodel: sonnet\n---\n\n${longBody}\n`)
		const out = legion(['agent', 'show', 'reviewer', '--dir', dir, '--full'])
		expect(out).toContain(longBody)
	})

	it('show reflects a missing model as a harness-default note rather than erroring', () => {
		const dir = agentsProject()
		writeDef(dir, 'minimal', '---\nharness: claude\n---\n\nDo it.\n')
		const out = legion(['agent', 'show', 'minimal', '--dir', dir])
		expect(out).toContain('(harness default)')
	})

	it('resolve --format json emits the full AgentDef payload', () => {
		const dir = agentsProject()
		writeDef(dir, 'reviewer', '---\nmodel: sonnet\n---\n\nReview it.\n')
		const out = legion(['agent', 'resolve', 'reviewer', '--dir', dir, '--format', 'json'])
		expect(JSON.parse(out)).toMatchObject({ name: 'reviewer', model: 'sonnet', instructions: 'Review it.' })
	})

	it('resolve --file reads an exact path, bypassing name search', () => {
		const dir = agentsProject()
		const outside = mkdtempSync(join(tmpdir(), 'cl-agent-plugin-'))
		writeFileSync(join(outside, 'sdd-impl-judge.md'), '---\nmodel: sonnet\n---\n\nGrade it.\n')
		const out = legion(['agent', 'resolve', '--file', join(outside, 'sdd-impl-judge.md'), '--dir', dir])
		expect(out).toContain('sdd-impl-judge')
	})

	it('path prints the resolved def file path', () => {
		const dir = agentsProject()
		writeDef(dir, 'reviewer', '---\nmodel: sonnet\n---\n\nReview it.\n')
		const out = legion(['agent', 'path', 'reviewer', '--dir', dir])
		expect(out).toContain(join(dir, '.agents', 'agents', 'reviewer.md'))
	})

	it('agent list fails loud when any def carries an unknown harness', () => {
		const dir = agentsProject()
		writeDef(dir, 'reviewer', '---\nharness: claude\n---\n\nReview it.\n')
		writeDef(dir, 'typo', '---\nharness: claud\n---\n\nDo it.\n')
		const { stdout, stderr, status } = legionOut(['agent', 'list', '--dir', dir])
		expect(status).not.toBe(0)
		expect(JSON.parse(stderr.trim()).error).toMatch(/unknown harness "claud"/)
		expect(stdout).not.toContain('reviewer')
	})

	it('a bad name fails loud with a nonzero exit and a structured stderr error', () => {
		const dir = agentsProject()
		expect(() => legion(['agent', 'show', 'ghost', '--dir', dir])).toThrow()
	})
})

describe('spec:cyberlegion/mux', () => {
	it('doctor reports harness, mux, hub root, and self-id', () => {
		const out = legion(['mux', 'doctor'])
		expect(out).toContain('hubRoot:')
		expect(out).toContain(space)
	})

	it('doctor reports whether Claude Code allows the cyberlegion CLI, advising init --allow-cli when not', () => {
		const claudeDir = mkdtempSync(join(tmpdir(), 'cl-claude-'))
		const missing = legionOut(['mux', 'doctor'], { CLAUDECODE: '1', CLAUDE_CONFIG_DIR: claudeDir })
		expect(missing.stdout).toContain('permissionRule: missing')
		expect(missing.stderr).toMatch(/init --allow-cli/)
		writeFileSync(join(claudeDir, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(*)'] } }))
		const present = legionOut(['mux', 'doctor'], { CLAUDECODE: '1', CLAUDE_CONFIG_DIR: claudeDir })
		expect(present.stdout).toContain('permissionRule: present')
		expect(present.stderr).not.toMatch(/init --allow-cli/)
	})

	it('doctor reports the Claude Code auto-mode force-close rule and mail environment note', () => {
		const claudeDir = mkdtempSync(join(tmpdir(), 'cl-claude-'))
		const env = { CLAUDECODE: '1', CLAUDE_CONFIG_DIR: claudeDir }
		const missing = legionOut(['mux', 'doctor'], env)
		expect(missing.stdout).toContain('forceCloseRule: missing')
		expect(missing.stdout).toContain('mailEnvironment: missing')
		writeFileSync(
			join(claudeDir, 'settings.json'),
			JSON.stringify({
				autoMode: {
					allow: ['$defaults', 'cyberlegion unit close <id> --force when the user approved it here'],
					environment: ['$defaults', 'cyberlegion mail send is local'],
				},
			}),
		)
		const present = legionOut(['mux', 'doctor'], env)
		expect(present.stdout).toContain('forceCloseRule: present')
		expect(present.stdout).toContain('mailEnvironment: present')
	})

	it('mode reports the detected session-backend mode', () => {
		const out = legion(['mux', 'mode'])
		expect(out).toContain('mode:')
	})

	// "mux mode reports none when no backend is selectable" — the pair above only proves a `mode:`
	// label prints, which a run that genuinely detects tmux/herdr satisfies just as well as `none`.
	// baseEnv only strips env vars, not real process ancestry, so a bare invocation still resolves
	// truthfully on a machine that is itself inside a real multiplexer. CYBER_MUX=none is the
	// frozen override — it forces the none-branch host-independently without touching ancestry at
	// all, giving a deterministic value assertion instead of a presence-only one.
	it('mode reports none when no backend is selectable', () => {
		expect(legion(['mux', 'mode'], { CYBER_MUX: 'none' })).toContain('mode: none')
	})

	// The two below run BEHIND A DETECTED MULTIPLEXER — the precondition the pair above never meets,
	// because `baseEnv` strips every mux var unless the test passes one. Without them, the frozen
	// scenarios "mux doctor reports the detected mux and prints a pin hint" and "mux mode reports the
	// detected session backend" have no verification at all: the pair above assert only that a label
	// is present, which a run reporting `none` satisfies just as well as a run that detected tmux.

	it('doctor reports the detected mux and pane, and prints the pin hint', () => {
		// The pin hint is an AXI next-step, so it rides stderr — read both streams or it is invisible.
		const { stdout, stderr } = legionOut(['mux', 'doctor'], { CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%3' })
		expect(stdout).toContain('mux: tmux')
		expect(stdout).toContain('pane: %3')
		// via=env proves the fast-path was TRUSTED rather than the ancestry walk having run.
		expect(stdout).toContain('via: env')
		// The pin hint carries the CURRENT namespace — the whole user-visible half of the migration.
		expect(stderr).toContain('export CYBER_MUX=tmux')
		expect(stderr).not.toContain('CYBERLEGION_MUX=')
	})

	it('mode reports the detected session backend by name, not just a label', () => {
		expect(legion(['mux', 'mode'], { CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%3' })).toContain('mode: tmux')
		expect(legion(['mux', 'mode'], { CYBER_MUX: 'herdr', CYBER_MUX_PANE: 'w1:p2' })).toContain('mode: herdr')
	})

	// The legacy pair drives the same two verbs, so a pane spawned before the namespace migration
	// still resolves — and the hint it is told to pin is the CURRENT name, not the one it carries.
	it('doctor honors the legacy fast-path pair and still pins the current namespace', () => {
		const { stdout, stderr } = legionOut(['mux', 'doctor'], {
			CYBERLEGION_MUX: 'herdr',
			CYBERLEGION_MUX_PANE: 'w1:p2',
		})
		expect(stdout).toContain('mux: herdr')
		expect(stdout).toContain('pane: w1:p2')
		expect(stdout).toContain('via: env')
		expect(stderr).toContain('export CYBER_MUX=herdr')
	})
})

describe('admin group', () => {
	it('migrate merges one hub root into another and reports the counts', () => {
		const src = join(mkdtempSync(join(tmpdir(), 'cl-mig-src-')), 'hub')
		const dst = join(mkdtempSync(join(tmpdir(), 'cl-mig-dst-')), 'hub')
		const alice = JSON.parse(
			legionAt(src, ['unit', 'register', '--harness', 'claude', '--handle', 'alice', '--format', 'json']),
		)
		legionAt(src, ['unit', 'register', '--harness', 'cursor', '--handle', 'bob'])
		legionAt(src, ['mail', 'send', '--from', alice.id, '--to', 'bob', '--body', 'hi'])
		const out = JSON.parse(legion(['admin', 'migrate', '--from', src, '--to', dst, '--format', 'json']))
		expect(out).toMatchObject({ agents: 2, messages: 1 })
		expect(legionAt(dst, ['unit', 'who', '--all'])).toContain('alice')
	})
})

describe('spec:cyberlegion/init', () => {
	it('a malformed --pin is rejected before any hook is registered', () => {
		const proj = mkdtempSync(join(tmpdir(), 'cl-init-'))
		// execFileSync throws on a non-zero exit — a rejected pin must fail cleanly, not stack-trace.
		expect(() => legion(['init', '--agent', 'cursor', '--dir', proj, '--pin', '1.2.3 && evil'])).toThrow()
		expect(existsSync(join(proj, '.cursor/hooks.json'))).toBe(false)
	})

	it('a --pin that is a version or dist-tag token is accepted', () => {
		const proj = mkdtempSync(join(tmpdir(), 'cl-init-'))
		expect(() => legion(['init', '--agent', 'cursor', '--dir', proj, '--pin', '0.2.0'])).not.toThrow()
		const cfg = JSON.parse(readFileSync(join(proj, '.cursor/hooks.json'), 'utf8'))
		expect(cfg.hooks.sessionStart[0].command).toBe(
			'if command -v cyberlegion >/dev/null 2>&1; then cyberlegion mail hook --event SessionStart; else npx -y cyberlegion@0.2.0 mail hook --event SessionStart; fi',
		)
	})
})

describe('spec:cyberlegion/unit/runtime — CLI mail hook records the conversation', () => {
	it("the session-start hook records the harness's conversation id from its stdin", () => {
		const pane = { TMUX: 't', TMUX_PANE: '%77' }
		legion(['unit', 'register', '--harness', 'claude', '--handle', 'bob'], pane)
		execFileSync('node', [BIN, 'mail', 'hook', '--event', 'SessionStart', '--space', space], {
			encoding: 'utf8',
			env: baseEnv(pane),
			input: JSON.stringify({ session_id: 'c-7', hook_event_name: 'SessionStart', source: 'startup' }),
		})
		const bob = new FileStore(space).listAgents().find((a) => a.handle === 'bob')
		expect(bob?.conversation).toBe('c-7')
	})
})

// spec: unit/registry/registry.feature — the grok harness. `grok` resolves on PATH only when the
// scenario's Given says so: `baseEnv` strips every directory holding a `grok`, and `withGrok` puts a
// stub one back. The deprecation line goes to stderr (`nextStep`), never stdout.
function withGrok(): NodeJS.ProcessEnv {
	const bin = mkdtempSync(join(tmpdir(), 'cl-e2e-grok-'))
	writeFileSync(join(bin, 'grok'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
	return { PATH: `${bin}:${process.env.PATH ?? ''}` }
}

describe('spec:cyberlegion/unit/registry — grok replaces the cursor harness', () => {
	const register = (harness: string, env: NodeJS.ProcessEnv) =>
		legionOut(['unit', 'register', '--harness', harness, '--handle', 'bob', '--format', 'json'], env)

	it('unit register says cursor is deprecated when detection marks the alias', () => {
		const res = register('cursor', withGrok())
		expect(res.status).toBe(0)
		expect(JSON.parse(res.stdout).harness).toBe('grok')
		expect(res.stderr).toMatch(/cursor is deprecated/)
		expect(res.stdout).not.toMatch(/deprecated/)
	})

	it('unit register stores cursor and does not say cursor is deprecated when the grok executable does not resolve', () => {
		const res = register('cursor', {})
		expect(res.status).toBe(0)
		expect(JSON.parse(res.stdout).harness).toBe('cursor')
		expect(res.stderr).not.toMatch(/deprecated/)
	})

	it('unit register does not say cursor is deprecated when detection returns grok without the alias', () => {
		const res = register('grok', withGrok())
		expect(res.status).toBe(0)
		expect(JSON.parse(res.stdout).harness).toBe('grok')
		expect(res.stderr).not.toMatch(/deprecated/)
	})

	function standingHome(harness: string, env: NodeJS.ProcessEnv) {
		const desk = mkdtempSync(join(tmpdir(), 'cl-e2e-desk-'))
		const res = legionOut(
			[
				'unit',
				'register',
				'--standing',
				'--handle',
				'keeper',
				'--home',
				desk,
				'--harness',
				harness,
				'--format',
				'json',
			],
			env,
		)
		return { res, desk }
	}

	it('a home with --harness cursor stores cursor and does not say cursor is deprecated when the grok executable does not resolve', () => {
		const { res, desk } = standingHome('cursor', {})
		expect(res.status).toBe(0)
		expect(JSON.parse(res.stdout).home).toEqual({ dir: desk, harness: 'cursor' })
		expect(res.stderr).not.toMatch(/deprecated/)
	})

	it('a home with --harness grok records grok when the grok executable resolves', () => {
		const { res, desk } = standingHome('grok', withGrok())
		expect(res.status).toBe(0)
		expect(JSON.parse(res.stdout).home).toEqual({ dir: desk, harness: 'grok' })
		expect(res.stderr).not.toMatch(/deprecated/)
	})

	it('a home with --harness cursor records grok and says cursor is deprecated when the grok executable resolves', () => {
		const { res, desk } = standingHome('cursor', withGrok())
		expect(res.status).toBe(0)
		expect(JSON.parse(res.stdout).home).toEqual({ dir: desk, harness: 'grok' })
		expect(res.stderr).toMatch(/cursor is deprecated/)
	})
})
