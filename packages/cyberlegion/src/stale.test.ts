import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acquire, release } from 'cyber-agentkit/worktrees'
import { beforeEach, describe, expect, it } from 'vitest'
import { type AgentRecord, type Exec, realExec, saveAgent } from './identity.ts'
import { paths } from './paths.ts'
import { findStale, type StaleFinding, type StaleOptions } from './stale.ts'
import { FileStore } from './store/file-store.ts'
import { leaseHolder } from './worktree-lease.ts'

const NOW = Date.parse('2026-06-01T00:00:00.000Z')
const RECENT = new Date(NOW - 60_000).toISOString()

let base: string
let store: FileStore
let primary: string
let claudeDir: string

beforeEach(() => {
	base = mkdtempSync(join(tmpdir(), 'cl-stale-'))
	store = new FileStore(join(base, 'hub'))
	primary = join(base, 'app')
	const origin = join(base, 'origin.git')
	git(base, 'init', '-q', '--bare', '-b', 'main', origin)
	mkdirSync(primary)
	git(primary, 'init', '-q', '-b', 'main')
	commit(primary, 'init')
	git(primary, 'remote', 'add', 'origin', origin)
	git(primary, 'push', '-q', '-u', 'origin', 'main')
	git(primary, 'remote', 'set-head', 'origin', 'main')
	claudeDir = join(base, 'claude')
	mkdirSync(join(claudeDir, 'sessions'), { recursive: true })
})

function git(cwd: string, ...args: string[]): string {
	return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

function commit(cwd: string, message: string): void {
	git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', message)
}

/** The tmux panes the fake backend lists; git runs for real. */
function exec(livePanes: string[] = ['%1']): Exec {
	return (cmd, args) => {
		if (cmd === 'tmux') {
			const verb = args[0] === '-u' ? args[1] : args[0]
			return verb === 'list-panes' ? livePanes.map((id) => `${id}\tclaude\t/x\t\th\t0`).join('\n') : null
		}
		return realExec(cmd, args)
	}
}

/** A live Claude Code session file for `conversation`, written by this (live) test process. */
function claudeSays(conversation: string, status: 'busy' | 'waiting' | 'idle'): void {
	writeFileSync(
		join(claudeDir, 'sessions', `${conversation}.json`),
		JSON.stringify({ pid: process.pid, sessionId: conversation, status }),
	)
}

const noForge: StaleOptions = { pullRequests: async () => new Map(), occupied: async () => false }

async function stale(options: StaleOptions = noForge, livePanes?: string[]): Promise<StaleFinding[]> {
	return findStale(
		{ store, env: { CLAUDE_CONFIG_DIR: claudeDir, TMUX: 't' }, exec: exec(livePanes), now: () => NOW },
		options,
	)
}

function unit(id: string, over: Partial<AgentRecord> = {}): AgentRecord {
	const rec: AgentRecord = {
		id,
		handle: id,
		harness: 'claude',
		cwd: base,
		pane: null,
		status: 'active',
		createdAt: RECENT,
		lastSeen: RECENT,
		conversation: `conv-${id}`,
		...over,
	}
	saveAgent(store, rec)
	return rec
}

/** A unit holding a lease on a worktree spawn would have acquired, on branch `id` at main. */
async function leasedUnit(id: string, over: Partial<AgentRecord> = {}): Promise<AgentRecord> {
	const lease = await acquire({ primaryRoot: primary, holder: leaseHolder(id), branch: id })
	return unit(id, {
		cwd: lease.worktree,
		worktree: {
			root: lease.worktree,
			branch: id,
			primaryRoot: primary,
			lease: { leaseId: lease.leaseId, holder: lease.holder },
		},
		...over,
	})
}

function ageLock(root: string): void {
	const gitDir = git(root, 'rev-parse', '--path-format=absolute', '--git-dir').trim()
	const taken = new Date(NOW - 60 * 60 * 1000)
	utimesSync(join(gitDir, 'locked'), taken, taken)
}

const row = (f: StaleFinding) => [f.kind, f.handle ?? f.worktree, f.action]

describe('spec:cyberlegion/unit/registry — prune --dry-run reports stale units and worktrees', () => {
	it('prune --dry-run reports an active unit whose session is gone, for prune to mark exited', async () => {
		unit('gone', { pane: { mux: 'tmux', id: '%9' } })
		unit('live', { pane: { mux: 'tmux', id: '%1' } })
		expect((await stale()).map(row)).toEqual([['session-gone', 'gone', 'prune']])
	})

	it('prune --dry-run keeps a unit whose pane is gone while its session reads working or blocked', async () => {
		unit('busy', { pane: { mux: 'tmux', id: '%9' } })
		unit('asking', { pane: { mux: 'tmux', id: '%8' } })
		claudeSays('conv-busy', 'busy')
		claudeSays('conv-asking', 'waiting')
		const found = await stale()
		expect(found.map(row)).toEqual([
			['session-gone', 'asking', 'keep'],
			['session-gone', 'busy', 'keep'],
		])
		expect(found.map((f) => f.activity)).toEqual(['blocked', 'working'])
	})

	it('prune --dry-run reports a live idle unit whose branch has merged, for unit close', async () => {
		await leasedUnit('merged')
		claudeSays('conv-merged', 'idle')
		const [finding] = await stale()
		expect(row(finding as StaleFinding)).toEqual(['landed-idle', 'merged', 'close'])
		expect(finding?.reason).toBe('branch merged and the session is idle')
	})

	it('prune --dry-run reports a live idle unit whose pull request was closed, for unit close', async () => {
		const rec = await leasedUnit('abandoned')
		commit(rec.cwd, 'work')
		git(rec.cwd, 'push', '-q', 'origin', 'abandoned')
		claudeSays('conv-abandoned', 'idle')
		const found = await stale({ ...noForge, pullRequests: async () => new Map([['abandoned', ['CLOSED']]]) })
		expect(found.map(row)).toEqual([['landed-idle', 'abandoned', 'close']])
		expect(found[0]?.reason).toBe('pull request closed and the session is idle')
	})

	it('prune --dry-run reports nothing for a live unit whose pull request is still open', async () => {
		const rec = await leasedUnit('review')
		commit(rec.cwd, 'work')
		git(rec.cwd, 'push', '-q', 'origin', 'review')
		claudeSays('conv-review', 'idle')
		expect(await stale({ ...noForge, pullRequests: async () => new Map([['review', ['CLOSED', 'OPEN']]]) })).toEqual([])
	})

	it('prune --dry-run keeps a landed unit that is working, blocked, or of unknown activity', async () => {
		await leasedUnit('w')
		await leasedUnit('b')
		await leasedUnit('u')
		claudeSays('conv-w', 'busy')
		claudeSays('conv-b', 'waiting')
		const found = await stale()
		expect(found.map(row)).toEqual([
			['landed-idle', 'b', 'keep'],
			['landed-idle', 'u', 'keep'],
			['landed-idle', 'w', 'keep'],
		])
		expect(found.map((f) => f.activity)).toEqual(['blocked', 'unknown', 'working'])
	})

	it('prune --dry-run keeps a landed unit whose worktree has uncommitted changes or commits on no remote', async () => {
		const dirty = await leasedUnit('dirty')
		writeFileSync(join(dirty.cwd, 'scratch.txt'), 'wip')
		const local = await leasedUnit('local')
		commit(local.cwd, 'unpushed')
		claudeSays('conv-dirty', 'idle')
		claudeSays('conv-local', 'idle')
		const found = await stale({ ...noForge, pullRequests: async () => new Map([['local', ['CLOSED']]]) })
		expect(found.map((f) => [f.handle, f.action, f.reason])).toEqual([
			['dirty', 'keep', 'branch merged, but uncommitted changes'],
			['local', 'keep', 'pull request closed, but commits on no remote'],
		])
	})

	it('prune --dry-run reports an exited unit whose landed worktree prune would release', async () => {
		await leasedUnit('done', { status: 'exited' })
		unit('empty', { status: 'exited' })
		expect((await stale()).map((f) => [f.kind, f.handle, f.action, f.reason])).toEqual([
			['exited', 'done', 'prune', 'its work landed: prune releases its lease'],
			['exited', 'empty', 'prune', 'it leaves no work on disk'],
		])
	})

	it('prune --dry-run reports a worktree no unit holds, removable only when clean, landed, pushed, and idle', async () => {
		// Acquire every slot before releasing any, since acquire recycles a released, landed slot.
		const free = await acquire({ primaryRoot: primary, holder: 'someone', branch: 'free' })
		const orphaned = await acquire({ primaryRoot: primary, holder: leaseHolder('deadbeef'), branch: 'orphaned' })
		const dirty = await acquire({ primaryRoot: primary, holder: 'someone', branch: 'messy' })
		const busy = await acquire({ primaryRoot: primary, holder: 'someone', branch: 'busy' })
		await leasedUnit('anchor', { status: 'stopped' })
		for (const lease of [free, dirty, busy]) await release(lease)
		// A lease this old is past the window a spawn may still be recording its unit in.
		ageLock(orphaned.worktree)
		writeFileSync(join(dirty.worktree, 'wip.txt'), 'wip')
		const found = await stale({ ...noForge, occupied: async (root) => root === busy.worktree })
		expect(found.map((f) => [f.kind, f.branch, f.action, f.reason])).toEqual([
			['orphan-worktree', 'free', 'remove', 'clean, landed, and unleased'],
			[
				'orphan-worktree',
				'orphaned',
				'prune',
				'its work landed, leased by cyberlegion:deadbeef, which no unit carries: prune releases it',
			],
			['orphan-worktree', 'messy', 'keep', 'uncommitted changes'],
			['orphan-worktree', 'busy', 'keep', 'a live session works inside'],
		])
	})

	it('prune --dry-run changes no record', async () => {
		unit('gone', { pane: { mux: 'tmux', id: '%9' } })
		await leasedUnit('done', { status: 'exited' })
		const before = ['gone', 'done'].map((id) => readFileSync(paths.agentFile(store.root, id), 'utf8'))
		await stale()
		expect(['gone', 'done'].map((id) => readFileSync(paths.agentFile(store.root, id), 'utf8'))).toEqual(before)
	})
})
