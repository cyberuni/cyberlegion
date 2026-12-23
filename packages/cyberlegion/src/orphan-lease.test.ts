import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acquire } from 'cyber-agentkit/worktrees'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AgentRecord, saveAgent } from './identity.ts'
import { type OrphanLeaseOptions, releaseOrphanLeases } from './orphan-lease.ts'
import { FileStore } from './store/file-store.ts'
import { leaseHolder, libraryLeases } from './worktree-lease.ts'

let base: string
let store: FileStore
let primary: string
beforeEach(() => {
	base = mkdtempSync(join(tmpdir(), 'cl-orphan-lease-'))
	store = new FileStore(join(base, 'hub'))
	primary = join(base, 'app')
	mkdirSync(primary)
	git(primary, 'init', '-q', '-b', 'main')
	commit(primary, 'init')
})
afterEach(() => {
	vi.restoreAllMocks()
})

function git(cwd: string, ...args: string[]): string {
	return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

function commit(cwd: string, message: string): void {
	git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', message)
}

function commitFile(cwd: string, name: string): void {
	writeFileSync(join(cwd, name), name)
	git(cwd, 'add', name)
	commit(cwd, name)
}

/** A worktree the library leased to `holder`, with no unit record naming it. */
async function leased(branch: string, holder = leaseHolder(branch)) {
	return acquire({ primaryRoot: primary, holder, branch })
}

function lockFile(root: string): string {
	return join(git(root, 'rev-parse', '--path-format=absolute', '--git-dir'), 'locked')
}

function locked(root: string): boolean {
	return existsSync(lockFile(root))
}

/** Give the primary checkout an `origin` with `main` pushed to it. */
function withOrigin(): void {
	const origin = join(base, 'origin.git')
	git(base, 'init', '-q', '--bare', '-b', 'main', origin)
	git(primary, 'remote', 'add', 'origin', origin)
	git(primary, 'push', '-q', '-u', 'origin', 'main')
	git(primary, 'remote', 'set-head', 'origin', 'main')
}

/** Delete `branch` on origin and drop its tracking ref, as a forge does after a merge. */
function deleteOnOrigin(branch: string): void {
	git(primary, 'push', '-q', 'origin', '--delete', branch)
	git(primary, 'fetch', '-q', '--prune')
}

const anHourOn = () => Date.now() + 60 * 60 * 1000

function reclaim(options: Partial<OrphanLeaseOptions> = {}, now: () => number = anHourOn) {
	return releaseOrphanLeases({ store, env: {}, now }, { from: primary, occupied: async () => false, ...options })
}

const outcome = async (changed: ReturnType<typeof reclaim>) => (await changed).map((r) => [r.id, r.lease, r.reason])

function record(id: string, over: Partial<AgentRecord> = {}): void {
	saveAgent(store, {
		id,
		handle: id,
		harness: 'claude',
		cwd: base,
		pane: null,
		status: 'stopped',
		createdAt: '2026-01-01T00:00:00.000Z',
		lastSeen: '2026-01-01T00:00:00.000Z',
		...over,
	})
}

describe('spec:cyberlegion/unit/registry — prune releases a lease whose holder has no unit record', () => {
	it('prune releases a landed, clean lease whose holder has no record, keeping checkout and branch', async () => {
		const lease = await leased('gone1')

		expect(await outcome(reclaim())).toEqual([['gone1', 'released', 'no unit record, and its work has landed']])
		expect(locked(lease.worktree)).toBe(false)
		expect(existsSync(lease.worktree)).toBe(true)
		expect(git(primary, 'branch', '--list', 'gone1')).toContain('gone1')
		expect(await reclaim()).toEqual([])
	})

	it('prune releases a no-record lease written under the old library tag', async () => {
		const lease = await leased('old1')
		writeFileSync(
			lockFile(lease.worktree),
			JSON.stringify({ library: '@cyberuni/agent-harness', leaseId: lease.leaseId, holder: lease.holder }),
		)

		expect((await reclaim()).map((r) => [r.id, r.lease])).toEqual([['old1', 'released']])
		expect(locked(lease.worktree)).toBe(false)
	})

	it('prune finds a no-record lease through the repository of a unit it has a record of', async () => {
		const anchor = await leased('anchor')
		record('anchor', { worktree: { root: anchor.worktree, branch: 'anchor', primaryRoot: primary } })
		await leased('gone1')

		expect((await reclaim({ from: undefined })).map((r) => [r.id, r.lease])).toEqual([['gone1', 'released']])
		expect(locked(anchor.worktree)).toBe(true)
	})

	it('prune leaves a lease whose holder has a record', async () => {
		const here = await leased('here')
		record('here')
		const elsewhere = await leased('elsewhere')

		expect(await reclaim({ isRecorded: (id) => id === 'elsewhere' })).toEqual([])
		expect(locked(here.worktree)).toBe(true)
		expect(locked(elsewhere.worktree)).toBe(true)
	})

	it("prune never touches a lease that is not cyberlegion's, or a plain git lock", async () => {
		const other = await leased('other', 'someone-else')
		const plain = join(base, 'plain')
		git(primary, 'worktree', 'add', '-q', '-b', 'plain', plain)
		git(primary, 'worktree', 'lock', '--reason', 'cyberlegion:plain', plain)

		expect(await reclaim()).toEqual([])
		expect(locked(other.worktree)).toBe(true)
		expect(locked(plain)).toBe(true)
	})

	it('prune keeps a no-record lease on a worktree with uncommitted changes', async () => {
		const lease = await leased('gone1')
		writeFileSync(join(lease.worktree, 'wip.txt'), 'wip')

		expect(await outcome(reclaim())).toEqual([['gone1', 'kept', 'uncommitted changes']])
		expect(locked(lease.worktree)).toBe(true)
	})

	it('prune keeps a no-record lease whose work has not landed', async () => {
		const lease = await leased('gone1')
		commit(lease.worktree, 'unlanded')

		expect(await outcome(reclaim())).toEqual([['gone1', 'kept', 'its work has not landed']])
		expect(locked(lease.worktree)).toBe(true)
	})

	it('prune releases a no-record lease whose branch was squash-merged and deleted on the remote', async () => {
		withOrigin()
		const lease = await leased('gone1')
		commitFile(lease.worktree, 'feature.txt')
		git(lease.worktree, 'push', '-q', '-u', 'origin', 'gone1')
		commitFile(primary, 'feature.txt')
		git(primary, 'push', '-q', 'origin', 'main')
		deleteOnOrigin('gone1')

		expect((await reclaim()).map((r) => [r.id, r.lease])).toEqual([['gone1', 'released']])
	})

	it('prune keeps a no-record lease with a commit that was never pushed', async () => {
		withOrigin()
		const lease = await leased('gone1')
		git(lease.worktree, 'push', '-q', '-u', 'origin', 'gone1')
		commitFile(lease.worktree, 'late.txt')
		deleteOnOrigin('gone1')

		expect(await outcome(reclaim())).toEqual([['gone1', 'kept', 'commits on no remote']])
		expect(locked(lease.worktree)).toBe(true)
	})

	it('prune keeps a no-record lease while a session works inside or when that cannot be told', async () => {
		const lease = await leased('gone1')

		expect(await outcome(reclaim({ occupied: async () => true }))).toEqual([
			['gone1', 'kept', 'a live session works inside'],
		])
		expect(await outcome(reclaim({ occupied: async () => undefined }))).toEqual([
			['gone1', 'kept', 'cannot tell whether a session works inside'],
		])
		expect(locked(lease.worktree)).toBe(true)
	})

	it('prune keeps a no-record lease taken in the last 15 minutes', async () => {
		const lease = await leased('gone1')

		expect(await outcome(reclaim({}, Date.now))).toEqual([
			['gone1', 'kept', 'leased in the last 15 minutes: a spawn may still be recording its unit'],
		])
		expect(locked(lease.worktree)).toBe(true)
	})

	it('prune keeps a no-record lease on a worktree another unit points at', async () => {
		const lease = await leased('gone1')
		record('sharer', { sharedWorktree: { root: lease.worktree, primaryRoot: primary, owner: 'gone1' } })

		expect(await outcome(reclaim())).toEqual([['gone1', 'kept', 'another unit points at its worktree']])
		expect(locked(lease.worktree)).toBe(true)
	})

	it('prune reports a no-record lease that is no longer held as lost', async () => {
		await leased('gone1')
		vi.spyOn(libraryLeases, 'release').mockResolvedValue({ released: false, reason: 'lost' })

		expect((await reclaim()).map((r) => [r.id, r.lease])).toEqual([['gone1', 'lost']])
	})
})
