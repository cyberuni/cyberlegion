import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { gitWorktreeCreator, primaryRoot as libraryPrimaryRoot, type WorktreeCreator } from 'cyber-agentkit/worktrees'
import { callerPane, type MuxPlacement, type MuxTarget, type NudgeOptions } from 'cyber-mux'
import { assertDistinctFromPrimary, resolvePrimaryRoot } from 'cyber-mux/worktree'
import { DELIVERY_DOORBELL, isRingText, wakeSpawn } from './console/doorbell.ts'
import { type DraftGuardOptions, withDraftGuard } from './console/prompt-guard.ts'
import { ringTurn } from './console/ring.ts'
import { answerTrustPrompt, blockedMessage, EXIT_ECHO, type TrustOptions, type TrustOutcome } from './console/trust.ts'
import {
	type AgentRecord,
	type Exec,
	grokExecutableResolves,
	type Harness,
	type IdContext,
	openedPaneLocator,
	randomId,
	realExec,
	resolveAgent,
	resolveSelfId,
	saveAgent,
	selectAgent,
	sharedCheckoutAt,
	type UnitSelector,
} from './identity.ts'
import { normalizeMuxEnv } from './mux-env.ts'
import { selectSessionAdapter } from './mux-select.ts'
import { ensureMarker, paths } from './paths.ts'
import { deriveWorkspaceLabel } from './workspace-label.ts'
import { asyncExec, LEASE_IGNORE, leaseHolder, libraryLeases } from './worktree-lease.ts'

/** How each harness's own CLI is launched in the new pane. */
export const LAUNCH_MAP: Record<Harness, string> = {
	claude: 'claude',
	cursor: 'cursor-agent',
	codex: 'codex',
	grok: 'grok',
}

/** The launch map a new spawn may name: grok is in it only when the grok executable resolves. */
export function visibleLaunchMap(grokResolves: boolean): Record<string, string> {
	if (grokResolves) return LAUNCH_MAP
	const { grok: _grok, ...rest } = LAUNCH_MAP
	return rest
}

/**
 * Per-harness fresh-context ("reset") command `clear` injects into a warm peer's pane to return
 * its conversation to a cold context without tearing the pane/session down — keyed on genuine
 * fresh-context semantics, never on the literal word "clear".
 */
const RESET_MAP: Record<string, string> = {
	claude: '/clear',
	codex: '/clear',
	copilot: '/clear',
	cursor: '/new-chat',
	grok: '/new',
}

/**
 * Harnesses whose apparent "clear" command does NOT truly empty the model context — e.g. gemini's
 * `/clear` wipes only the terminal screen, leaving the model's own context stale. There is no
 * honest fresh-context command for these, so they are refused explicitly rather than lumped in
 * with a harness that is merely unmapped.
 */
const FALSE_FRIEND_HARNESSES = new Set(['gemini'])

/**
 * Resolve `harness`'s own fresh-context command from the reset map. String-keyed (not `Harness`)
 * so it also guards a harness present in `LAUNCH_MAP`/`identity.ts`'s `Harness` union but not yet
 * given an honest reset mapping here. Throws rather than guessing:
 * - a known false-friend harness (its "clear" only clears the screen, not the context)
 * - any harness absent from the map entirely
 */
export function resetCommandFor(harness: string): string {
	const mapped = RESET_MAP[harness]
	if (mapped) return mapped
	if (FALSE_FRIEND_HARNESSES.has(harness)) {
		throw new Error(
			`"${harness}" has no honest fresh-context command — its own "/clear" clears only the terminal screen, ` +
				'not the model context, so unit clear refuses to send a false-friend reset that would leave stale context behind',
		)
	}
	throw new Error(
		`"${harness}" is not in the reset map (${Object.keys(RESET_MAP).join(' | ')}) — unit clear refuses to guess a command`,
	)
}

export interface SpawnInput {
	harness?: string
	task?: string
	briefFile?: string
	handle?: string
	/** Override the default per-harness launch command (e.g. an agent-def's `realizeLaunch` output,
	 * carrying `--model`/`--append-system-prompt`) — composed in by callers, never by `spawn` itself
	 * (avoids a session.ts ↔ agentdef/realize.ts import cycle, since `realizeLaunch` already reads
	 * `LAUNCH_MAP` from here). */
	command?: string
	/** A def's instructions its harness cannot take on the command line (an agent-def's
	 * `realizeLaunch` output, for cursor): written in front of the brief under their own heading. */
	briefInstructions?: string
	/** Branch to create the unit's worktree on; defaults to `cyberlegion/unit-<id>`. */
	branch?: string
	/** Where to check out the unit's worktree. Absent, the worktree library leases one — an idle
	 * worktree recycled, else a new slot `<parent>/<repo>.worktrees/<repo>-<n>`, never nested inside the
	 * primary's own tree. Named, the path is outside the library's naming, so the spawn bypasses it:
	 * the worktree is created there with no lease, and close removes it rather than releasing it. */
	worktreePath?: string
	/** Spawn into this existing directory instead — creates no worktree. Mutually exclusive with
	 * `branch`/`worktreePath` (those create a worktree; this reuses one). */
	cwd?: string
	/** Create the worktree from the repository containing this path rather than the caller's cwd —
	 * so a caller spawns for another repository without a `cd` chained in front of the command.
	 * Mutually exclusive with `cwd` (that one creates no worktree to place). */
	repo?: string
	/** Start point for the new worktree's branch. With none, spawn fetches origin and cuts from
	 * origin's default branch, falling back to local HEAD (and saying so) when it cannot. Named
	 * explicitly, it is used as given and nothing is fetched. */
	base?: string
	/** Placement relative to the caller; defaults to 'tab'. */
	at?: MuxPlacement
	/** With `cwd`: keep the unit out of the primary checkout of the repository **containing `cwd`**,
	 * not the caller's, and allow a `cwd` in no repository at all. For a spawn whose caller may run
	 * anywhere — the delivery doorbell's spawn into a standing owner's home, sent from a cron job in
	 * no repository. */
	cwdOwnRepo?: boolean
}

/** The primary checkout of the repository containing `repo`, asked of git from inside it (`git -C`)
 * rather than from the process cwd. */
async function primaryRootOfRepo(exec: Exec, repo: string): Promise<string> {
	try {
		return await libraryPrimaryRoot({ from: resolve(repo), exec: asyncExec(exec) })
	} catch {
		throw new Error(`--repo ${repo} is not inside a git repository`)
	}
}

/** The primary checkout of the repository containing `dir`, or `undefined` when `dir` is in no git
 * repository — for a folder that may sit outside any repository, where there is no primary checkout
 * to keep a unit out of. */
export function primaryRootOf(exec: Exec, dir: string): string | undefined {
	const at = resolve(dir)
	try {
		return resolvePrimaryRoot((cmd, args) => exec(cmd, cmd === 'git' ? ['-C', at, ...args] : args))
	} catch {
		return undefined
	}
}

/** The commit a new worktree's branch was cut from. `fallback` says why it is local HEAD rather than
 * the upstream default — present only when spawn wanted the upstream and could not reach it. */
interface SpawnBase {
	ref: string
	fallback?: string
}

export interface SpawnResult {
	agent: AgentRecord
	pane: string
	launch: string
	/** Absent for a `--cwd` spawn, which creates no worktree. */
	base?: SpawnBase
	/** Whether the worktree library recycled an idle worktree rather than creating one. Absent when
	 * the spawn acquired nothing: a `--cwd` or `--worktree-path` spawn. */
	reused?: boolean
}

/**
 * The start point for a new unit worktree. A caller's local HEAD is often behind its upstream, and a
 * unit cut from it starts stale and has to rebase before doing anything, so the default is origin's
 * default branch, fetched first. Every way that can fail falls back to local HEAD and names why —
 * a spawn never fails for being offline.
 */
function resolveSpawnBase(exec: Exec, primaryRoot: string, base?: string): SpawnBase {
	if (base) return { ref: base }
	const git = (...args: string[]) => exec('git', ['-C', primaryRoot, ...args])
	const local = (fallback: string): SpawnBase => ({ ref: 'HEAD', fallback })
	if (git('remote', 'get-url', 'origin') === null) return local('there is no origin remote')
	if (git('fetch', '--quiet', 'origin') === null) return local('the fetch of origin failed')
	const head = git('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD')
	if (!head) return local("origin's default branch is unknown (origin/HEAD is not set)")
	return { ref: head }
}

/**
 * Launch a new peer session as a genuine sibling unit: lease a git worktree distinct from the primary
 * checkout (refuse the primary checkout), open a session backend (tmux or herdr) with its cwd set to
 * that worktree, pre-register the peer, and drop its brief as a file — never typed into its prompt.
 * Nothing loads that file for the peer: it is the spawn wake that tells the peer to go read it, naming
 * its path (`spawnAndWake` below, and ADR-0032). `spawn` alone therefore leaves a peer sitting idle
 * with its brief unread, which is why callers want `spawnAndWake`.
 *
 * The worktree comes from the worktree library's `acquire` (`cyber-agentkit/worktrees`): an
 * idle worktree a closed unit released is recycled onto the new branch, and only when none is idle is
 * a new one created, at the library's own slot path (`<parent>/<repo>.worktrees/<repo>-<n>`) — a
 * sibling of the primary checkout, never nested inside it. The unit holds the lease until `unit close`
 * releases it. A `--worktree-path` names a path outside the library's naming, so that spawn bypasses
 * the library: the worktree is created there, holds no lease, and close removes it as before.
 *
 * The registry/mailbox itself lives in the global hub — the hub addresses units across project and
 * worktree boundaries, but a unit's checkout is necessarily scoped to this one project's git remote.
 */
export async function spawn(ctx: IdContext, input: SpawnInput): Promise<SpawnResult> {
	ctx.store.ensureMarker()
	const env = ctx.env ?? process.env
	const exec = ctx.exec ?? realExec
	const sessionAdapter = selectSessionAdapter(env, exec)
	const normalizedEnv = normalizeMuxEnv(env)

	const harness = input.harness as Harness | undefined
	const launchMap = visibleLaunchMap(grokExecutableResolves(ctx))
	if (!harness || !(harness in launchMap)) {
		throw new Error(`spawn needs a --harness in the launch map (${Object.keys(launchMap).join(' | ')})`)
	}
	const brief = resolveBrief(input)
	if (brief == null) {
		throw new Error('spawn needs a brief — pass --task <text>, --task - (stdin), or --brief-file <path>')
	}

	if (input.cwd && (input.branch || input.worktreePath || input.repo || input.base)) {
		throw new Error('--cwd cannot combine with the worktree-creating flags --branch/--worktree-path/--repo/--base')
	}

	const id = randomId()
	// Only a `cwdOwnRepo` spawn can find no primary checkout (its folder is in no repository); every
	// other spawn has one or throws here, before anything opens.
	const ownRepo = input.cwd !== undefined && input.cwdOwnRepo === true
	const primaryRoot = ownRepo
		? primaryRootOf(exec, input.cwd as string)
		: input.repo
			? await primaryRootOfRepo(exec, input.repo)
			: await libraryPrimaryRoot({ exec: asyncExec(exec) })
	const launch = input.command ?? launchMap[harness]
	// Called only past every refusal, right before a session opens: a refused spawn leaves no shim
	// behind, and the harness — which boots the moment its pane does — finds it on its first call.
	const launchLine = (): string => composeLaunchLine(ctx, sessionAdapter.name, id, launch) + EXIT_ECHO
	// A pane placement splits the CALLER's own pane, never whichever pane the backend defaults to —
	// each backend's own default tracks the pane a HUMAN is looking at, which diverges exactly when a
	// program is driving, which spawn always is (mux.feature: "a pane placement splits the calling
	// pane, not whichever pane is active"). Ignored by tab/workspace opens, which split nothing.
	const from = callerPane(sessionAdapter, normalizedEnv)

	let cwd: string
	let worktree: AgentRecord['worktree']
	let sharedWorktree: AgentRecord['sharedWorktree']
	let base: SpawnBase | undefined
	let reused: boolean | undefined
	let target: MuxTarget
	if (input.cwd) {
		if (!existsSync(input.cwd)) {
			throw new Error(`--cwd directory must already exist: ${input.cwd}`)
		}
		cwd = resolve(input.cwd)
		if (primaryRoot !== undefined) assertDistinctFromPrimary(cwd, primaryRoot)
		worktree = null
		// The checkout it opens into, if any, is one spawn did not create: recorded as shared so a sweep
		// can judge the unit by it, and never as `worktree`, which close would remove or release.
		sharedWorktree = sharedCheckoutAt(ctx.store, exec, cwd)
		// A --cwd spawn reuses the caller's current space, so its default placement is a tab there —
		// the caller opted into an existing dir, not into carving out an isolated space.
		const at = input.at ?? 'tab'
		target = sessionAdapter.open(exec, { cwd, launch: launchLine(), at, from, ...labelFor(at, input, brief, id) })
	} else {
		if (primaryRoot === undefined) throw new Error('a worktree spawn needs a primary checkout')
		const branch = input.branch ?? `cyberlegion/unit-${id}`
		// A spawn that CREATES A NEW WORKTREE gets its own isolated, VISIBLE space by default — the
		// fleet-layer caller expresses that intent as `workspace`, never a mux-specific placement.
		// Mapped per-mux: herdr nests a new workspace under its source; tmux (no Workspace tier) opens
		// a visible window. Deterministic — independent of whichever workspace is currently focused.
		const at = input.at ?? 'workspace'
		// Refuse the primary checkout BEFORE anything is created or opened. The post-hoc asserts below
		// stay as a backstop against a backend returning a root other than the one asked for, but they
		// fire too late to honor "no worktree is created / no session is opened": the atomic branch
		// creates the worktree AND opens the session in one call, so a check after it has already
		// stranded a pane. The frozen scenarios say nothing is opened, so nothing may be.
		if (input.worktreePath) assertDistinctFromPrimary(resolve(input.worktreePath), primaryRoot)
		base = resolveSpawnBase(exec, primaryRoot, input.base)
		const label = labelFor(at, input, brief, id)
		// The backend can create the worktree and open its new workspace in one atomic call — a real
		// organizational improvement (herdr nests the worktree under its source workspace) over a
		// separate worktree-add followed by a disconnected open(). Handed to the library as its
		// creator, so herdr still binds the worktrees it creates while the library picks their path.
		const atomic = at === 'workspace' ? sessionAdapter.worktree : undefined
		let opened: MuxTarget | undefined
		const create: WorktreeCreator = atomic
			? async (req) => {
					const made = atomic.createInWorkspace(exec, {
						primaryRoot,
						branch,
						path: req.path,
						base: req.base,
						launch: launchLine(),
						...label,
					})
					assertDistinctFromPrimary(made.worktree.root, primaryRoot)
					opened = made.target
				}
			: gitWorktreeCreator(asyncExec(exec))
		let root: string
		if (input.worktreePath) {
			await create({ primaryRoot, path: input.worktreePath, base: base.ref, branch })
			root = resolve(input.worktreePath)
			worktree = { root, branch, primaryRoot }
		} else {
			const holder = leaseHolder(id)
			const lease = await libraryLeases.acquire({
				primaryRoot,
				holder,
				branch,
				base: base.ref,
				exec: asyncExec(exec),
				ignore: LEASE_IGNORE,
				create,
			})
			root = lease.worktree
			reused = lease.reused
			worktree = { root, branch, primaryRoot, lease: { leaseId: lease.leaseId, holder } }
		}
		assertDistinctFromPrimary(root, primaryRoot)
		// Stamp the worktree-unit with its own tracked marker immediately — its state hasn't been
		// committed yet, so without this the freshly spawned unit wouldn't detect itself until then. A
		// recycled worktree lost it to the recycle's clean, so it is stamped on every route.
		ensureMarker(join(root, '.agents', 'cyberlegion'))
		cwd = root
		target =
			opened ??
			(atomic
				? // A recycled worktree already exists, so the atomic route opens it in a bound workspace.
					atomic.openInWorkspace(exec, { primaryRoot, path: root, launch: launchLine(), ...label }).target
				: sessionAdapter.open(exec, { cwd, launch: launchLine(), at, from, ...label }))
	}

	const ts = new Date(ctx.now?.() ?? Date.now()).toISOString()
	const muxName = sessionAdapter.name
	const rec: AgentRecord = {
		id,
		handle: input.handle ?? id.slice(0, 6),
		harness,
		cwd,
		worktree,
		...(sharedWorktree ? { sharedWorktree } : {}),
		// Tag the pane with its multiplexer so the unit's own `prune` runs the right liveness check.
		pane: openedPaneLocator(exec, muxName, target.id, ctx.env ?? process.env),
		status: 'active',
		createdAt: ts,
		lastSeen: ts,
		brief: paths.briefFile(ctx.store.root, id),
		launch,
		...(resolveSelfId(ctx) ? { spawnedBy: resolveSelfId(ctx) } : {}),
	}
	saveAgent(ctx.store, rec)
	ctx.store.putPaneIndex(target.id, id)
	ctx.store.writeBrief(id, composeBrief(brief, input.briefInstructions))

	return {
		agent: rec,
		pane: target.id,
		launch,
		...(base ? { base } : {}),
		...(reused !== undefined ? { reused } : {}),
	}
}

/**
 * `unit spawn` end to end: open the peer, then deliver its first turn.
 *
 * The two acts live together here rather than at the CLI call site so the **brief path the doorbell
 * names is derived from the record `spawn` just wrote**, not handed in by a caller. That is the
 * point of the seam: a caller cannot ring with the wrong path because it supplies no path — an
 * empty string, a stale path, or the brief's whole body are all unrepresentable here, rather than
 * merely untested.
 *
 * The ring is best-effort on top of the guaranteed spawn effect (worktree + session + registry
 * record): `--no-wake` rings nothing, and a ring that never completes is reported as a warning on
 * the result rather than thrown, so it can never fail a spawn that already landed.
 *
 * Before the ring, the harness's folder-trust prompt is answered (`answerTrustPrompt`), with or
 * without `--no-wake`: a unit stuck at that prompt never reads its brief, and the doorbell typed into
 * it would answer it wrongly (Claude Code's focused option is "No, exit"). A worktree spawn made the
 * folder from the caller's own repository, so its prompt is accepted. A `--cwd` folder was not made
 * here, so its prompt is left for a person. A prompt left showing either way rings nothing and is
 * reported as `trustBlocked`, a failure the caller must surface, not a best-effort warning. So is a
 * pane that shows a dialog spawn does not know, or has gone back to the shell, whether seen while
 * the prompt is watched for or when the doorbell is about to be typed.
 */
export async function spawnAndWake(
	ctx: IdContext,
	input: SpawnInput,
	options: { noWake?: boolean; nudgeOpts?: NudgeOptions; trustOpts?: TrustOptions } = {},
): Promise<SpawnResult & FirstTurn> {
	const res = await spawn(ctx, input)
	const trust = await settleSpawnTrust(ctx, res, options)
	if (trust.trustBlocked) return { ...res, ...trust }
	return { ...res, ...(await ringSpawnFirstTurn(ctx, res, trust, options)) }
}

/** What happened after a spawn landed: whether its first turn was rung, and how its trust prompt went. */
export interface FirstTurn {
	rung: boolean
	warning?: string
	trust: TrustOutcome['state']
	trustBlocked?: string
}

/** How a just-spawned unit's folder-trust prompt was settled; `trustBlocked` when a person must act,
 * in which case nothing is rung. */
export interface SpawnTrust {
	rung: false
	trust: TrustOutcome['state']
	trustBlocked?: string
}

/**
 * Settle a just-spawned unit's folder-trust prompt — the first half of `spawnAndWake` after the spawn
 * itself. Split from the ring so `spawnPresence` (`presence-spawn.ts`) can hold the presence lock
 * across this step and release it before the ring. `trustFolder` says a person already vouched for
 * this folder (a standing owner's registered home), so its prompt is accepted as a worktree spawn's is.
 */
export async function settleSpawnTrust(
	ctx: IdContext,
	res: SpawnResult,
	options: { trustOpts?: TrustOptions; trustFolder?: boolean },
): Promise<SpawnTrust> {
	const trust = await settleTrust(ctx, res, options.trustOpts, options.trustFolder)
	if ('message' in trust) {
		return { rung: false, trust: trust.state, trustBlocked: trust.message }
	}
	return { rung: false, trust: trust.state }
}

/** Ring a just-spawned unit's first turn once its trust prompt has settled — the second half of
 * `spawnAndWake`. */
export async function ringSpawnFirstTurn(
	ctx: IdContext,
	res: SpawnResult,
	trust: SpawnTrust,
	options: { noWake?: boolean; nudgeOpts?: NudgeOptions },
): Promise<FirstTurn> {
	const env = ctx.env ?? process.env
	const exec = ctx.exec ?? realExec
	// `spawn` always records where it wrote the brief. The guard is not defensive padding: a doorbell
	// with no path to name is not an instruction, so ring nothing rather than type the degenerate
	// "Read your brief at , then begin work." — a silent half-wake is worse than an unrung peer.
	const briefPath = res.agent.brief
	const wake = await wakeSpawn(
		() => selectSessionAdapter(env, exec),
		exec,
		{
			target: { id: res.pane },
			briefPath: briefPath ?? '',
			noWake: options.noWake || !briefPath,
			harness: res.agent.harness,
		},
		options.nudgeOpts,
	)
	if (wake.blocked) {
		const at = { harness: res.agent.harness as Harness, folder: res.agent.cwd, pane: res.pane }
		return {
			rung: false,
			trust: wake.blocked === 'trust' ? 'needs-human' : wake.blocked,
			trustBlocked: blockedMessage(wake.blocked, at),
		}
	}
	return { rung: wake.rung, trust: trust.trust, ...(wake.warning ? { warning: wake.warning } : {}) }
}

/**
 * Answer the new pane's folder-trust prompt, if its harness shows one. A backend that cannot be
 * resolved leaves nothing to read, which is no evidence of a prompt: the ring's own containment
 * reports that backend.
 */
async function settleTrust(
	ctx: IdContext,
	res: SpawnResult,
	opts?: TrustOptions,
	trustFolder = false,
): Promise<TrustOutcome> {
	const exec = ctx.exec ?? realExec
	let adapter: ReturnType<typeof selectSessionAdapter>
	try {
		adapter = selectSessionAdapter(ctx.env ?? process.env, exec)
	} catch {
		return { state: 'unsettled' }
	}
	return answerTrustPrompt(
		adapter,
		exec,
		{ id: res.pane },
		{
			harness: res.agent.harness as Harness,
			folder: res.agent.cwd,
			pane: res.pane,
			policy: res.agent.worktree || trustFolder ? 'accept' : 'ask',
		},
		opts,
	)
}

/**
 * The label a `workspace` placement opens under — the short human-scannable name that makes a unit's
 * own visible space findable by eye (`console/workspace-label.ts` owns the naming rule). Only the
 * `workspace` placement carries one: a pane or tab lives inside a space the caller is already
 * looking at, so it has nothing of its own to name. Spread into the adapter options, so a
 * non-workspace placement passes no `label` key at all rather than an explicit `undefined`.
 *
 * The gate is load-bearing, not defensive: cyber-mux names whatever tier `at` opens — a workspace,
 * a tab, or a pane — so passing a label on a `tab` placement would rename the caller's own tab.
 * Exported so that gate is tested directly rather than only through a backend's arguments.
 */
export function labelFor(
	at: MuxPlacement,
	input: SpawnInput,
	brief: string,
	id: string,
): { label: string } | Record<string, never> {
	if (at !== 'workspace') return {}
	return { label: deriveWorkspaceLabel({ brief, handle: input.handle, id }) }
}

/**
 * The line typed into a unit's new pane: the PATH shim that re-invokes this CLI (when the caller
 * supplied `ctx.self`), the multiplexer env prefix, then the harness launch command. Writes the shim
 * as a side effect, so call it only past every refusal, right before the session opens. Shared by
 * `spawn` and `unit restart` so a restarted unit boots exactly as a spawned one does.
 *
 * `bindSelf` has the new pane run `unit rebind <id>` through the shim before the harness starts, so
 * the session binds itself to the unit even when the caller dies before its own bind write. It needs
 * the shim, so a context with no recorded invocation gets no bind step.
 */
export function composeLaunchLine(
	ctx: IdContext,
	muxName: string,
	id: string,
	launch: string,
	options: { bindSelf?: boolean; fallback?: string } = {},
): string {
	const shim = ctx.self ? writeSelfShim(paths.dataDir(ctx.store.root, id), ctx.self) : undefined
	const bind =
		shim && options.bindSelf
			? `${shellQuote(shim)} unit rebind ${shellQuote(id)} --space ${shellQuote(ctx.store.root)} >/dev/null 2>&1; `
			: ''
	const prefix = `${shim ? shimEnvPrefix(shim) : ''}${muxEnvPrefix(muxName)}`
	// A `VAR=val cmd` prefix scopes to one command, so the fallback carries its own copy.
	const fallback = options.fallback ? ` || ${prefix}${options.fallback}` : ''
	return `${bind}${prefix}${launch}${fallback}`
}

/**
 * How each harness resumes a conversation by id, appended to the unit's own launch command. Cursor is
 * absent: its hook's id is not confirmed to be the chat id `cursor-agent --resume` takes, so a cursor
 * unit restarts fresh and is rebriefed.
 */
const RESUME_MAP: Partial<Record<Harness, (id: string) => string>> = {
	claude: (id) => `--resume ${shellQuote(id)}`,
	codex: (id) => `resume ${shellQuote(id)}`,
}

/**
 * The launch that resumes `conversation`, or undefined when this harness has no resume here or the
 * launch is not the harness's own command — a wrapper script may not take the harness's flags.
 */
export function resumeLaunch(harness: Harness, launch: string, conversation: string): string | undefined {
	const resume = RESUME_MAP[harness]
	if (!resume || launch.split(/\s+/)[0] !== LAUNCH_MAP[harness]) return undefined
	return `${launch} ${resume(conversation)}`
}

/**
 * Put the shim's directory first on PATH, so a brief's bare `cyberlegion` runs it, and name the shim
 * itself in `$CYBERLEGION_CLI`. The plugin's hook runs outside that PATH lookup (and a PATH lookup
 * cannot tell this shim from a stale global install), so it reads the variable instead: set only
 * here, it marks a spawned session and names the CLI that spawned it.
 */
function shimEnvPrefix(shim: string): string {
	return `PATH=${shellQuote(dirname(shim))}:"$PATH" CYBERLEGION_CLI=${shellQuote(shim)} `
}

/**
 * The env prefix typed ahead of the launch command so the spawned peer inherits the caller's
 * multiplexer fast-path and never has to run its own ancestry discovery (`$CYBER_MUX` /
 * `$CYBER_MUX_PANE`). `VAR=val cmd` scopes the vars to that one process (and its children)
 * without needing `export`. tmux natively sets `$TMUX_PANE` for a pane's own processes, so the
 * pane var is expanded by the child's own shell rather than baked in here.
 */
function muxEnvPrefix(muxName: string): string {
	if (muxName === 'tmux') return 'CYBER_MUX=tmux CYBER_MUX_PANE=$TMUX_PANE '
	if (muxName === 'herdr') return 'CYBER_MUX=herdr '
	return ''
}

/**
 * The argv that re-invokes the running CLI exactly: this node binary, its loader flags (tsx under
 * `pnpm cl dev`), and the entry script with symlinks resolved — so an `npx` or `.bin` link reaches
 * the same file it ran from, never whatever the name resolves to later.
 */
export function selfInvocation(): string[] {
	const entry = process.argv[1]
	return [process.execPath, ...process.execArgv, ...(entry ? [realpathSync(entry)] : [])]
}

/**
 * Write `<dataDir>/bin/cyberlegion`, a POSIX shim that execs `self` with the caller's arguments,
 * and return its path. A spawned session gets that directory first on its PATH, so the
 * `cyberlegion` a brief tells it to run is the install that spawned it: nothing is resolved from
 * the registry or the session's own PATH at report time.
 */
function writeSelfShim(dataDir: string, self: string[]): string {
	const dir = join(dataDir, 'bin')
	mkdirSync(dir, { recursive: true })
	const shim = join(dir, 'cyberlegion')
	writeFileSync(shim, `#!/bin/sh\nexec ${self.map(shellQuote).join(' ')} "$@"\n`)
	chmodSync(shim, 0o755)
	return shim
}

/** Single-quote `s` for a POSIX shell, so any path survives word splitting and expansion. */
function shellQuote(s: string): string {
	return `'${s.replaceAll("'", "'\\''")}'`
}

export interface ClearResult {
	agent: AgentRecord
	pane: string
	command: string
}

/**
 * Resolve a unit's live session pane from a ref, or throw naming the ref. The one place
 * focus/nudge/read agree on what "addressable" means — a record's own pane, else a pane pointer
 * keyed by its id (a herdr peer stores its pane only in that index).
 */
function paneTargetOf(ctx: IdContext, ref: string | UnitSelector): { agent: AgentRecord; target: MuxTarget } {
	const agent = typeof ref === 'string' ? resolveAgent(ctx.store, ref) : selectAgent(ctx.store, ref)
	const pane = agent.pane?.id ?? ctx.store.findPaneByAgentId(agent.id)
	if (!pane) throw new Error(`unit "${typeof ref === 'string' ? ref : agent.id}" has no known session pane`)
	return { agent, target: { id: pane } }
}

/**
 * Move input focus to a peer's session, named by a ref or picked by a `UnitSelector` (its worktree's
 * branch or repo — exactly one live match, never a pick among several). The adapter beams the attached view all the way there —
 * across workspace and tab — rather than no-opping when the peer sits outside the caller's current
 * workspace, and surfaces a backend failure instead of reporting a false success.
 *
 * Lives here rather than inline in the CLI for the same reason `spawnAndWake` does: composed at the
 * call site it took a hardcoded `realExec`, so the operation could not be driven with an injected
 * exec and its success path was unreachable from a test.
 */
export function focusUnit(ctx: IdContext, ref: string | UnitSelector): { agent: AgentRecord; pane: string } {
	const { agent, target } = paneTargetOf(ctx, ref)
	const exec = ctx.exec ?? realExec
	selectSessionAdapter(ctx.env ?? process.env, exec).focus(exec, target)
	return { agent, pane: target.id }
}

/**
 * Ring a peer's session as a **taken turn**, not fire-and-forget: `nudge` submits, reads the pane
 * back to confirm the text is no longer staged, and flushes the staged buffer (never re-typing) up
 * to a bounded cap — then throws if the peer never took the turn. A doorbell must carry text; an
 * empty ring is a no-op, so the default points the peer at its inbox. The ring waits out a human's
 * unsent draft in the peer's input box first (`withDraftGuard`).
 */
export async function nudgeUnit(
	ctx: IdContext,
	ref: string,
	options: { message?: string; nudgeOpts?: NudgeOptions; guardOpts?: DraftGuardOptions } = {},
): Promise<{ agent: AgentRecord; pane: string; message: string; resubmits: number }> {
	const { agent, target } = paneTargetOf(ctx, ref)
	const exec = ctx.exec ?? realExec
	const message = options.message || DELIVERY_DOORBELL
	const adapter = selectSessionAdapter(ctx.env ?? process.env, exec)
	const result = await withDraftGuard(
		adapter,
		exec,
		target,
		() => ringTurn(adapter, exec, target, message, options.nudgeOpts),
		{
			...options.guardOpts,
			harness: agent.harness,
			ownText: (text) => isRingText(text, message),
		},
	)
	return { agent, pane: target.id, message, resubmits: result.resubmits }
}

/** Scrape the trailing output of a peer's session screen. */
export function readUnit(
	ctx: IdContext,
	ref: string,
	options: { lines?: number } = {},
): { agent: AgentRecord; pane: string; output: string } {
	const { agent, target } = paneTargetOf(ctx, ref)
	const exec = ctx.exec ?? realExec
	const output = selectSessionAdapter(ctx.env ?? process.env, exec).read(exec, target, { lines: options.lines }).text
	return { agent, pane: target.id, output }
}

/**
 * Reset a warm peer's context to cold WITHOUT tearing anything down — injects the peer's own
 * harness fresh-context command (`resetCommandFor`) into its pane through the session adapter.
 * Warmth is the unit (pane/process stays warm — no cold-start), coldness is the context. The
 * command is resolved (and any false-friend/unmapped harness throws) BEFORE anything is sent, so
 * a fail-loud harness never has anything typed into its pane. Touches neither the registry record
 * nor the worktree — `close` (`decommission`) owns teardown. The reset waits out a human's unsent
 * draft in the peer's input box first (`withDraftGuard`) — typed onto one, it would submit both.
 */
export async function clearUnit(
	ctx: IdContext,
	ref: string,
	options: { guardOpts?: DraftGuardOptions } = {},
): Promise<ClearResult> {
	const { agent, target } = paneTargetOf(ctx, ref)
	const pane = target.id
	if (!agent.harness) throw new Error(`unit "${ref}" has no harness on record — cannot resolve its reset command`)
	// Resolve (and validate) the reset command before sending anything — a false-friend or
	// unmapped harness must fail loud with nothing injected into the pane.
	const command = resetCommandFor(agent.harness)
	const env = ctx.env ?? process.env
	const exec = ctx.exec ?? realExec
	// `submit`, not `sendText` — cyber-mux's `sendText` types literal characters and presses NO Enter
	// (the text is left staged in the pane's input box), while the old fork's `send()` this replaces
	// typed the reset command AND pressed Enter atomically. A one-shot reset command has to actually
	// run, so `submit(exec, target, text)` — "type text, then always press Enter" — is the equivalent
	// primitive here, not `sendText`.
	const adapter = selectSessionAdapter(env, exec)
	await withDraftGuard(adapter, exec, target, async () => adapter.submit(exec, target, command), {
		...options.guardOpts,
		harness: agent.harness,
		ownText: (text) => isRingText(text),
	})
	return { agent, pane, command }
}

/** The brief file's text: the task alone, or — when the harness took no instructions on its command
 * line — the def's instructions under their own heading ahead of it, so the peer can see they reach
 * it as a user turn rather than a system prompt. */
function composeBrief(brief: string, instructions?: string): string {
	if (!instructions) return brief
	return `## Agent instructions\n\n${instructions}\n\n## Brief\n\n${brief}`
}

/** Resolve a spawn brief from --brief-file, --task -, or --task <text>; null if no source given. */
export function resolveBrief(
	input: SpawnInput,
	readStdin: () => string = () => readFileSync(0, 'utf8'),
): string | null {
	if (input.briefFile) return readFileSync(input.briefFile, 'utf8')
	if (input.task === '-') return readStdin()
	if (input.task != null && input.task !== '') return input.task
	return null
}
