import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acquire } from 'cyber-agentkit/worktrees'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AgentRecord, loadAgent, releaseExitedLeases, saveAgent } from './identity.ts'
import { landedWorktrees } from './landed.ts'
import { FileStore } from './store/file-store.ts'
import { leaseHolder, libraryLeases } from './worktree-lease.ts'

let base: string
let store: FileStore
let primary: string
beforeEach(() => {
	base = mkdtempSync(join(tmpdir(), 'cl-prune-lease-'))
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
	return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

function commit(cwd: string, message: string): void {
	git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', message)
}

/** A unit whose worktree spawn acquired from the worktree library, so it holds a lease on it. */
async function leasedUnit(id: string, status: AgentRecord['status']): Promise<AgentRecord> {
	const lease = await acquire({ primaryRoot: primary, holder: leaseHolder(id), branch: id })
	const rec: AgentRecord = {
		id,
		handle: id,
		harness: 'claude',
		cwd: lease.worktree,
		pane: null,
		status,
		createdAt: '2026-01-01T00:00:00.000Z',
		lastSeen: '2026-01-01T00:00:00.000Z',
		worktree: {
			root: lease.worktree,
			branch: id,
			primaryRoot: primary,
			lease: { leaseId: lease.leaseId, holder: lease.holder },
		},
	}
	saveAgent(store, rec)
	return rec
}

/** Whether git still records a lock on the worktree at `root`. */
function locked(root: string): boolean {
	const gitDir = git(root, 'rev-parse', '--path-format=absolute', '--git-dir').trim()
	return existsSync(join(gitDir, 'locked'))
}

async function reclaim() {
	const ctx = { store, env: {} }
	return releaseExitedLeases(ctx, { landed: await landedWorktrees(ctx) })
}

describe('spec:cyberlegion/unit/registry — prune releases the lease of an exited unit whose work has landed', () => {
	it('prune releases the lease of an exited unit whose clean worktree has landed, and deletes the unit', async () => {
		const rec = await leasedUnit('u1', 'exited')
		const root = rec.worktree?.root as string
		store.writeBrief('u1', 'the brief')
		expect(locked(root)).toBe(true)

		const changed = await reclaim()

		expect(changed.map((r) => [r.id, r.pruned, r.lease])).toEqual([['u1', 'deleted', 'released']])
		expect(locked(root)).toBe(false)
		expect(existsSync(root)).toBe(true)
		expect(loadAgent(store, 'u1')).toBeUndefined()
		expect(store.readBrief('u1')).toBeUndefined()
	})

	it('prune keeps the lease of an exited unit whose branch carries a commit the default branch lacks', async () => {
		const rec = await leasedUnit('u1', 'exited')
		const root = rec.worktree?.root as string
		commit(root, 'unlanded work')

		expect(await reclaim()).toEqual([])
		expect(locked(root)).toBe(true)
		expect(loadAgent(store, 'u1')?.status).toBe('exited')
	})

	it('prune keeps the lease of an exited unit whose worktree has uncommitted changes', async () => {
		const rec = await leasedUnit('u1', 'exited')
		const root = rec.worktree?.root as string
		writeFileSync(join(root, 'wip.txt'), 'work in progress')

		expect(await reclaim()).toEqual([])
		expect(locked(root)).toBe(true)
		expect(loadAgent(store, 'u1')?.status).toBe('exited')
	})

	it('prune never releases the lease of a running or stopped unit, however landed', async () => {
		const active = await leasedUnit('u1', 'active')
		const stopped = await leasedUnit('u2', 'stopped')

		expect(await reclaim()).toEqual([])
		expect(locked(active.worktree?.root as string)).toBe(true)
		expect(locked(stopped.worktree?.root as string)).toBe(true)
		expect(loadAgent(store, 'u1')?.status).toBe('active')
		expect(loadAgent(store, 'u2')?.status).toBe('stopped')
	})

	it('prune keeps the lease of an exited unit while another record still points at its worktree', async () => {
		const rec = await leasedUnit('u1', 'exited')
		const root = rec.worktree?.root as string
		saveAgent(store, {
			id: 'sharer',
			handle: 'sharer',
			harness: 'claude',
			cwd: root,
			pane: null,
			status: 'stopped',
			createdAt: '2026-01-01T00:00:00.000Z',
			lastSeen: '2026-01-01T00:00:00.000Z',
			sharedWorktree: { root, primaryRoot: primary, owner: 'u1' },
		})

		expect(await reclaim()).toEqual([])
		expect(locked(root)).toBe(true)
		expect(loadAgent(store, 'u1')?.status).toBe('exited')
	})

	it('prune deletes an exited landed unit whose lease is no longer held, reporting it lost', async () => {
		await leasedUnit('u1', 'exited')
		vi.spyOn(libraryLeases, 'release').mockResolvedValue({ released: false, reason: 'lost' })

		const changed = await reclaim()

		expect(changed.map((r) => [r.id, r.pruned, r.lease])).toEqual([['u1', 'deleted', 'lost']])
		expect(loadAgent(store, 'u1')).toBeUndefined()
	})

	it('prune leaves everything in place when releasing the lease throws', async () => {
		const rec = await leasedUnit('u1', 'exited')
		vi.spyOn(libraryLeases, 'release').mockRejectedValue(new Error('disk on fire'))

		await expect(reclaim()).rejects.toThrow('disk on fire')
		expect(loadAgent(store, 'u1')?.worktree?.lease).toEqual(rec.worktree?.lease)
	})
})
