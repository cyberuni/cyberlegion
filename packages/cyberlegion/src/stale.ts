import { existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import {
	primaryRoot as libraryPrimaryRoot,
	listWorktrees,
	normalizeWorktreePath,
	parseLeaseReason,
	type WorktreeEntry,
	worktreesDir,
} from 'cyber-agentkit/worktrees'
import { type Activity, activityOf, readActivity } from './activity.ts'
import {
	type AgentRecord,
	type IdContext,
	isPrimaryCheckout,
	isSessionIndependent,
	keepsWorktree,
	linkedOnDisk,
	listAgents,
	pointedAtByOther,
	realExec,
	type SessionProbe,
	sessionGone,
} from './identity.ts'
import { commitsOnNoRemote, libraryOccupied, orphanKeepReason, orphanLease } from './orphan-lease.ts'
import { asyncExec, LEASE_IGNORE, leaseHolder } from './worktree-lease.ts'

/**
 * What a stale finding is about:
 * - `session-gone` — a unit recorded active (or legacy) whose session is gone.
 * - `exited` — a unit already marked exited.
 * - `landed-idle` — a live unit whose own worktree's work has landed: its branch is merged, or every
 *   pull request for it is closed.
 * - `orphan-worktree` — a linked worktree under its repository's `<repo>.worktrees/` folder that no
 *   unit record names.
 */
export type StaleKind = 'session-gone' | 'exited' | 'landed-idle' | 'orphan-worktree'

/**
 * What would clean it up: `prune` — `unit prune` does it; `close` — `unit close <handle>` would
 * (prune never closes a live session or removes a worktree); `remove` — nothing needs the worktree, and
 * no cyberlegion command removes a worktree no unit holds; `keep` — it must stay, for the `reason`.
 */
export type StaleAction = 'prune' | 'close' | 'remove' | 'keep'

export interface StaleFinding {
	kind: StaleKind
	/** The unit, or `null` for an orphan worktree. */
	id: string | null
	handle: string | null
	worktree: string | null
	branch: string | null
	activity: Activity
	action: StaleAction
	reason: string
}

/** The states (`OPEN`, `CLOSED`, `MERGED`) of each branch's pull requests in one repository, or
 * `undefined` when the forge cannot say. */
export type PullRequestStates = (primaryRoot: string) => Promise<Map<string, string[]> | undefined>

export interface StaleOptions {
	/** Defaults to the GitHub CLI (`ghPullRequestStates`). */
	pullRequests?: PullRequestStates
	/** Whether a live agent session works inside a worktree; `undefined` when it cannot be told.
	 * Defaults to the worktree library's process probe. */
	occupied?: (root: string) => Promise<boolean | undefined>
	/** A folder whose repository is read too, since every record naming it may be gone. */
	from?: string
	/** Whether a lease holder has a record outside this hub. */
	isRecorded?: (id: string) => boolean
}

/** One repository's worktrees, keyed by normalized root, and its pull requests, read at most once. */
interface Repo {
	primary: string
	entries: Map<string, WorktreeEntry>
	prs?: Promise<Map<string, string[]> | undefined>
}

const BUSY: ReadonlySet<Activity> = new Set(['working', 'blocked'])

/**
 * Find the units and worktrees that hold resources but no longer do work, and say what would clean
 * each up. Read-only: it writes no record, follows no moved pane, and touches no worktree.
 *
 * Nothing that may still be working is ever offered for cleanup: a unit whose activity is `working`
 * or `blocked` is `keep`, and so is a worktree with uncommitted changes, commits no remote has, or a
 * live session inside. A fact that cannot be read keeps what depends on it.
 */
export async function findStale(ctx: IdContext, options: StaleOptions = {}): Promise<StaleFinding[]> {
	const exec = ctx.exec ?? realExec
	const units = listAgents(ctx.store).filter((u) => !isSessionIndependent(u))
	const activity = readActivity(ctx, units)
	const pullRequests = options.pullRequests ?? ghPullRequestStates(exec)
	const occupied = options.occupied ?? libraryOccupied
	const repos = await readRepos(ctx, units, options.from)
	const repoOf = (root: string) => repos.byRoot.get(resolve(root))
	const unpushed = (root: string) => commitsOnNoRemote(exec, root)
	const findings: StaleFinding[] = []
	const probe: SessionProbe = {}

	for (const unit of units) {
		const act = activityOf(unit, activity)
		const own = unit.worktree
		const base = {
			id: unit.id,
			handle: unit.handle,
			worktree: own?.root ?? null,
			branch: own?.branch ?? null,
			activity: act,
		}
		if (sessionGone(ctx, unit, probe)) {
			findings.push(
				BUSY.has(act)
					? { ...base, kind: 'session-gone', action: 'keep', reason: `its pane is gone but the session reads ${act}` }
					: {
							...base,
							kind: 'session-gone',
							action: 'prune',
							reason: unit.pane ? 'its pane is gone' : 'no pane, and not seen for 15 minutes',
						},
			)
			continue
		}
		if (unit.status === 'exited') {
			findings.push({ ...base, kind: 'exited', ...(await exitedVerdict(ctx, unit, act, repoOf, unpushed)) })
			continue
		}
		if (unit.status !== 'active' || !own || !linkedOnDisk(own) || isPrimaryCheckout(own.root, own.primaryRoot)) continue
		const repo = repoOf(own.root)
		const entry = repo?.entries.get(resolve(own.root))
		if (!repo || !entry) continue
		const landed = await landedBy(repo, entry, pullRequests)
		if (!landed) continue
		findings.push({ ...base, kind: 'landed-idle', ...(await liveVerdict(entry, act, landed, unpushed)) })
	}

	for (const repo of repos.list) findings.push(...(await orphans(ctx, repo, unpushed, occupied, options.isRecorded)))
	return findings
}

/** What would clean up an exited unit, mirroring what `unit prune` does with it. */
async function exitedVerdict(
	ctx: IdContext,
	unit: AgentRecord,
	act: Activity,
	repoOf: (root: string) => Repo | undefined,
	unpushed: (root: string) => boolean,
): Promise<{ action: StaleAction; reason: string }> {
	if (BUSY.has(act)) return { action: 'keep', reason: `recorded exited but the session reads ${act}` }
	const own = unit.worktree
	const landedRoot = (root: string) => {
		const entry = repoOf(root)?.entries.get(resolve(root))
		return entry?.merged === true && entry.dirty === false
	}
	if (!keepsWorktree(ctx.store, unit, landedRoot)) return { action: 'prune', reason: 'it leaves no work on disk' }
	if (!own || !linkedOnDisk(own)) return { action: 'keep', reason: 'the last record pointing at unlanded work' }
	if (pointedAtByOther(ctx.store, own.root, unit.id))
		return { action: 'keep', reason: 'another unit points at its worktree' }
	const entry = repoOf(own.root)?.entries.get(resolve(own.root))
	if (entry?.dirty !== false) return { action: 'keep', reason: dirtyReason(entry) }
	if (entry.merged !== true) return { action: 'keep', reason: 'its work has not landed' }
	if (own.lease) return { action: 'prune', reason: 'its work landed: prune releases its lease' }
	if (unpushed(own.root)) return { action: 'keep', reason: 'commits on no remote' }
	return { action: 'close', reason: 'its work landed: unit close removes its worktree' }
}

/** What would clean up a live unit whose work has landed. */
async function liveVerdict(
	entry: WorktreeEntry,
	act: Activity,
	landed: string,
	unpushed: (root: string) => boolean,
): Promise<{ action: StaleAction; reason: string }> {
	if (entry.dirty !== false) return { action: 'keep', reason: `${landed}, but ${dirtyReason(entry)}` }
	if (unpushed(entry.root)) return { action: 'keep', reason: `${landed}, but commits on no remote` }
	if (act === 'idle' || act === 'done') return { action: 'close', reason: `${landed} and the session is ${act}` }
	return { action: 'keep', reason: `${landed}, but the session reads ${act}` }
}

/** Why a worktree counts as landed — its branch merged, or every pull request for it closed — or
 * `undefined` when it has not. */
async function landedBy(
	repo: Repo,
	entry: WorktreeEntry,
	pullRequests: PullRequestStates,
): Promise<string | undefined> {
	if (entry.merged === true) return 'branch merged'
	if (!entry.branch) return undefined
	repo.prs ??= pullRequests(repo.primary).catch(() => undefined)
	const states = (await repo.prs)?.get(entry.branch)
	if (!states?.length || states.includes('OPEN')) return undefined
	return states.includes('MERGED') ? 'pull request merged' : 'pull request closed'
}

/** The linked worktrees under the repository's `<repo>.worktrees/` folder that no unit record names. */
async function orphans(
	ctx: IdContext,
	repo: Repo,
	unpushed: (root: string) => boolean,
	occupied: (root: string) => Promise<boolean | undefined>,
	isRecorded: StaleOptions['isRecorded'],
): Promise<StaleFinding[]> {
	const folder = await normalizeWorktreePath(worktreesDir(repo.primary)).catch(() => worktreesDir(repo.primary))
	const named = new Set<string>()
	for (const u of listAgents(ctx.store)) {
		for (const checkout of [u.worktree, u.sharedWorktree]) {
			if (checkout?.root) named.add(await normalizeWorktreePath(checkout.root).catch(() => resolve(checkout.root)))
		}
	}
	const ids = new Set(listAgents(ctx.store).map((u) => leaseHolder(u.id)))
	const found: StaleFinding[] = []
	for (const entry of repo.entries.values()) {
		if (!entry.linked || !entry.root.startsWith(folder + sep) || named.has(entry.root)) continue
		const lease = parseLeaseReason(entry.locked)
		// A lock that is no lease of the library's is another tool's or a person's hold; a lease whose
		// holder a record carries is held.
		if (entry.locked !== undefined && !lease) continue
		if (lease && ids.has(lease.holder)) continue
		const base = {
			kind: 'orphan-worktree' as const,
			id: null,
			handle: null,
			worktree: entry.root,
			branch: entry.branch ?? null,
		}
		const activity: Activity = 'unknown'
		if (entry.prunable) {
			found.push({ ...base, activity, action: 'remove', reason: 'its checkout is gone: git worktree prune clears it' })
			continue
		}
		const held = lease ? `, leased by ${lease.holder}, which no unit carries` : ''
		const keep = (reason: string): StaleFinding => ({ ...base, activity, action: 'keep', reason: `${reason}${held}` })
		// A cyberlegion lease no record holds is `unit prune`'s to release, by prune's own test.
		if (orphanLease(ctx, entry, isRecorded)) {
			const reason = await orphanKeepReason(ctx, repo.primary, entry, occupied)
			found.push(
				reason
					? keep(reason)
					: { ...base, activity, action: 'prune', reason: `its work landed${held}: prune releases it` },
			)
			continue
		}
		if (entry.dirty !== false) {
			found.push(keep(dirtyReason(entry)))
			continue
		}
		if (entry.merged !== true) {
			found.push(keep('its work has not landed'))
			continue
		}
		if (unpushed(entry.root)) {
			found.push(keep('commits on no remote'))
			continue
		}
		const busy = await occupied(entry.root)
		if (busy !== false) {
			found.push(keep(busy ? 'a live session works inside' : 'cannot tell whether a session works inside'))
			continue
		}
		found.push({
			...base,
			activity,
			action: 'remove',
			reason: lease ? `clean and landed${held}: release the lease, then remove it` : 'clean, landed, and unleased',
		})
	}
	return found
}

function dirtyReason(entry: WorktreeEntry | undefined): string {
	return entry?.dirty === true ? 'uncommitted changes' : 'cannot tell whether it has uncommitted changes'
}

/** Every repository a unit's worktree is in, with its worktrees listed once. */
async function readRepos(
	ctx: IdContext,
	units: readonly AgentRecord[],
	from?: string,
): Promise<{ list: Repo[]; byRoot: Map<string, Repo> }> {
	const exec = asyncExec(ctx.exec ?? realExec)
	const byPrimary = new Map<string, Repo>()
	const byRoot = new Map<string, Repo>()
	const read = async (primary: string): Promise<Repo> => {
		let repo = byPrimary.get(primary)
		if (!repo) {
			const listed = await listWorktrees({ primaryRoot: primary, exec, ignore: LEASE_IGNORE }).catch(() => [])
			repo = { primary, entries: new Map(listed.map((e) => [e.root, e])) }
			byPrimary.set(primary, repo)
		}
		return repo
	}
	const here = from ? await libraryPrimaryRoot({ from, exec }).catch(() => undefined) : undefined
	if (here) await read(here)
	for (const unit of units) {
		for (const checkout of [unit.worktree, unit.sharedWorktree]) {
			if (!checkout?.root || !existsSync(checkout.root)) continue
			const primary = await libraryPrimaryRoot({ from: checkout.root, exec }).catch(() => checkout.primaryRoot)
			if (!primary) continue
			const repo = await read(primary)
			const normalized = await normalizeWorktreePath(checkout.root).catch(() => resolve(checkout.root))
			const entry = repo.entries.get(normalized)
			// Key the entry by the recorded root too, so a lookup by the record's own path finds it.
			if (entry) repo.entries.set(resolve(checkout.root), entry)
			byRoot.set(resolve(checkout.root), repo)
		}
	}
	return { list: [...byPrimary.values()], byRoot }
}

/** The pull request states of one repository's branches, from one `gh pr list`. */
export function ghPullRequestStates(exec: NonNullable<IdContext['exec']>): PullRequestStates {
	return async (primaryRoot) => {
		const url = exec('git', ['-C', primaryRoot, 'remote', 'get-url', 'origin'])
		const slug = url ? /[:/]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(url.trim())?.[1] : undefined
		if (!slug) return undefined
		const out = exec('gh', [
			'pr',
			'list',
			'--repo',
			slug,
			'--state',
			'all',
			'--limit',
			'1000',
			'--json',
			'headRefName,state',
		])
		if (out === null) return undefined
		try {
			const states = new Map<string, string[]>()
			for (const pr of JSON.parse(out) as { headRefName?: unknown; state?: unknown }[]) {
				if (typeof pr.headRefName !== 'string' || typeof pr.state !== 'string') continue
				states.set(pr.headRefName, [...(states.get(pr.headRefName) ?? []), pr.state])
			}
			return states
		} catch {
			return undefined
		}
	}
}
