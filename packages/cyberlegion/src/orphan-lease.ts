import { existsSync, statSync } from 'node:fs'
import {
	leaseFile,
	primaryRoot as libraryPrimaryRoot,
	listWorktrees,
	normalizeWorktreePath,
	occupants,
	parseLeaseReason,
	type WorktreeEntry,
} from 'cyber-agentkit/worktrees'
import { type IdContext, listAgents, realExec, STALE_MS } from './identity.ts'
import { asyncExec, LEASE_IGNORE, leaseHolder, libraryLeases } from './worktree-lease.ts'

/**
 * Leases whose holder is a unit nothing has a record of. A record is what `unit close` and
 * `releaseExitedLeases` release a lease from, so once it is gone only the worktree's lock names the
 * lease, and no other pass would ever free it.
 */

const HOLDER_PREFIX = leaseHolder('')

export interface OrphanLeaseDeps {
	/** Whether a holder has a record outside `ctx.store`, such as in another hub. */
	isRecorded?: (id: string) => boolean
	/** Whether a live agent session works inside a worktree; `undefined` when it cannot be told. */
	occupied?: (root: string) => Promise<boolean | undefined>
}

export interface OrphanLeaseOptions extends OrphanLeaseDeps {
	/** A folder whose repository is searched too, since every record naming it may be gone. */
	from?: string | undefined
	/** The repositories to search, when the caller read them before records were deleted. */
	repos?: readonly string[]
}

/** A lease whose holder has no record, and what happened to it. */
export interface OrphanLease {
	/** The holder's unit id. */
	id: string
	worktree: string
	lease: 'released' | 'lost' | 'kept'
	/** Why it was released, or why it was kept. */
	reason: string
}

/** The holder's unit id and the lease, when the lock is a cyberlegion lease nothing has a record of. */
export function orphanLease(
	ctx: IdContext,
	entry: WorktreeEntry,
	isRecorded: OrphanLeaseDeps['isRecorded'] = () => false,
): { id: string; leaseId: string; holder: string } | undefined {
	const lease = parseLeaseReason(entry.locked)
	if (!entry.linked || !lease?.holder.startsWith(HOLDER_PREFIX)) return undefined
	const id = lease.holder.slice(HOLDER_PREFIX.length)
	if (listAgents(ctx.store).some((u) => u.id === id) || isRecorded(id)) return undefined
	return { id, leaseId: lease.leaseId, holder: lease.holder }
}

/** Why the lease on `entry`, a worktree of `primary`, must stay; `undefined` when it may be released. */
export async function orphanKeepReason(
	ctx: IdContext,
	primary: string,
	entry: WorktreeEntry,
	occupied: (root: string) => Promise<boolean | undefined> = libraryOccupied,
): Promise<string | undefined> {
	const exec = ctx.exec ?? realExec
	if (entry.prunable) return 'its checkout is gone'
	for (const unit of listAgents(ctx.store)) {
		for (const checkout of [unit.worktree, unit.sharedWorktree]) {
			if (checkout?.root && (await normalizeWorktreePath(checkout.root)) === entry.root)
				return 'another unit points at its worktree'
		}
	}
	if (entry.dirty !== false)
		return entry.dirty ? 'uncommitted changes' : 'cannot tell whether it has uncommitted changes'
	if (entry.merged !== true) return 'its work has not landed'
	if (commitsOnNoRemote(exec, entry.root) && !headOnDefaultBranch(exec, primary, entry.root))
		return 'commits on no remote'
	// Spawn takes the lease before it saves the unit's record.
	const file = await leaseFile(entry.root, asyncExec(exec))
	if (!file || (ctx.now?.() ?? Date.now()) - statSync(file).mtimeMs < STALE_MS)
		return 'leased in the last 15 minutes: a spawn may still be recording its unit'
	const busy = await occupied(entry.root)
	if (busy !== false) return busy ? 'a live session works inside' : 'cannot tell whether a session works inside'
	return undefined
}

/**
 * The primary checkout of every repository a unit record names, and of the repository holding `from`.
 * Read it before deleting records, or a repository only they named drops out.
 */
export async function leaseRepos(ctx: IdContext, from?: string): Promise<string[]> {
	const exec = asyncExec(ctx.exec ?? realExec)
	const folders = listAgents(ctx.store).flatMap((u) =>
		[u.worktree, u.sharedWorktree].flatMap((c) => [c?.root, c?.primaryRoot]),
	)
	const repos = new Set<string>()
	for (const folder of [from, ...folders]) {
		if (!folder || !existsSync(folder)) continue
		const primary = await libraryPrimaryRoot({ from: folder, exec }).catch(() => undefined)
		if (primary) repos.add(await normalizeWorktreePath(primary))
	}
	return [...repos]
}

/**
 * Release every cyberlegion lease whose holder has no unit record, once its worktree is clean, its
 * work has landed, and nothing works inside. Only the lease is released: the checkout and its branch
 * stay for the library's next `acquire`. A kept lease is reported with the reason.
 */
export async function releaseOrphanLeases(ctx: IdContext, options: OrphanLeaseOptions = {}): Promise<OrphanLease[]> {
	const exec = asyncExec(ctx.exec ?? realExec)
	const found: OrphanLease[] = []
	for (const primary of options.repos ?? (await leaseRepos(ctx, options.from))) {
		const entries = await listWorktrees({ primaryRoot: primary, exec, ignore: LEASE_IGNORE }).catch(() => [])
		for (const entry of entries) {
			const lease = orphanLease(ctx, entry, options.isRecorded)
			if (!lease) continue
			const base = { id: lease.id, worktree: entry.root }
			const reason = await orphanKeepReason(ctx, primary, entry, options.occupied)
			if (reason) {
				found.push({ ...base, lease: 'kept', reason })
				continue
			}
			const result = await libraryLeases.release(
				{ worktree: entry.root, leaseId: lease.leaseId, holder: lease.holder },
				{ exec },
			)
			found.push({
				...base,
				lease: result.released ? 'released' : 'lost',
				reason: 'no unit record, and its work has landed',
			})
		}
	}
	return found
}

/** Whether HEAD at `root` carries a commit no remote-tracking branch has. A repository git cannot
 * answer for counts as carrying one. */
export function commitsOnNoRemote(exec: NonNullable<IdContext['exec']>, root: string): boolean {
	const out = exec('git', ['-C', root, 'rev-list', '--count', 'HEAD', '--not', '--remotes'])
	return out === null || Number(out.trim()) !== 0
}

/**
 * Whether the default branch holds what HEAD at `root` holds: HEAD is an ancestor of it, or HEAD's
 * changes collapsed to one commit are already applied there (a squash merge). A branch whose remote
 * branch is gone counts as landed for the library even with later commits, which this catches.
 */
function headOnDefaultBranch(exec: NonNullable<IdContext['exec']>, primary: string, root: string): boolean {
	const git = (...args: string[]) => exec('git', ['-C', root, ...args])
	const target =
		exec('git', ['-C', primary, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD']) ||
		exec('git', ['-C', primary, 'symbolic-ref', '--short', 'HEAD'])
	if (!target) return false
	if (git('merge-base', '--is-ancestor', 'HEAD', target) !== null) return true
	const base = git('merge-base', target, 'HEAD')
	if (!base) return false
	const squashed = exec('git', [
		'-c',
		'user.name=cyberlegion',
		'-c',
		'user.email=probe@cyberlegion.invalid',
		'-C',
		root,
		'commit-tree',
		'HEAD^{tree}',
		'-p',
		base.trim(),
		'-m',
		'squash probe',
	])
	if (!squashed) return false
	return git('cherry', target, squashed.trim())?.startsWith('-') ?? false
}

/** The worktree library's process probe: whether a live agent session works inside. */
export async function libraryOccupied(root: string): Promise<boolean | undefined> {
	const sessions = await occupants(root).catch(() => undefined)
	return sessions === undefined ? undefined : sessions.length > 0
}
