#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Command, Option } from 'commander'
import { currentPane, probeMultiplexer } from 'cyber-mux'
import { activityOf, readActivity } from './activity.ts'
import { migrateStore } from './admin.ts'
import { type AgentDef, listAgentDefs, resolveAgentDef } from './agentdef/resolve.ts'
import { readCommandOutput, spawnCommandInput } from './cli-input.ts'
import { DELIVERY_DOORBELL, spawnDoorbell, wakeRecipient } from './console/doorbell.ts'
import { listCursorModels } from './cursor-models.ts'
import { decommission } from './decommission.ts'
import {
	type AgentRecord,
	bumpLastSeen,
	claimPresence,
	clearPresence,
	detectHarness,
	detectHarnessResult,
	fillConversations,
	grokExecutableResolves,
	type Harness,
	type IdContext,
	listAgents,
	loadAgent,
	onCallerServer,
	type PrunedRecord,
	prune,
	type ReleasedRecord,
	realExec,
	reconcile,
	registerSelf,
	registerStanding,
	releaseExitedLeases,
	resolveAgent,
	resolveOwnerMailbox,
	resolvePresence,
	resolveSelfId,
	resolveUnitMailbox,
	touch,
} from './identity.ts'
import { install } from './install.ts'
import { landedWorktrees } from './landed.ts'
import {
	ack,
	deleteMessage,
	type InboxItem,
	inbox,
	originLabel,
	peek,
	readAck,
	resolveBody,
	send,
	unitInbox,
} from './message.ts'
import { normalizeMuxEnv } from './mux-env.ts'
import { selectSessionAdapter } from './mux-select.ts'
import { leaseRepos, releaseOrphanLeases } from './orphan-lease.ts'
import { emit, type Format, fail, nextStep, toonList, toonObject } from './output.ts'
import { projectAddress, syncCynapse } from './participants.ts'
import { resolveRoot } from './paths.ts'
import {
	addForceCloseRule,
	addMailEnvironmentNote,
	addPermissionRule,
	claudeUserSettingsFile,
	forceCloseRuleState,
	mailEnvironmentState,
	type PermissionRuleState,
	permissionRuleState,
} from './permission.ts'
import { spawnPresence } from './presence-spawn.ts'
import { listProjects, type ProjectRecord, registerProject, resolveProject } from './project.ts'
import { injectInbox } from './runtime/inject-inbox.ts'
import {
	acquireService,
	bindService,
	handoffService,
	releaseService,
	resolveService,
	type ServiceView,
	startService,
	verifyOwnership,
} from './service.ts'
import { clearUnit, focusUnit, nudgeUnit, readUnit, selfInvocation, spawnAndWake } from './session.ts'
import { findStale, type StaleFinding } from './stale.ts'
import { resolveHomeFlags } from './standing-home.ts'
import { FileStore } from './store/file-store.ts'
import type { StandingHome } from './store/store.ts'
import { rebindUnit, recordConversation, restartUnit, showUnit, stopUnit } from './unit-runtime.ts'
import { awaitReply } from './wake/await.ts'
import { watchMail } from './wake/watch.ts'

// cyberlegion — the CLI is pure mechanism (dumb hands a routing layer composes). Routing
// (warm-peer vs cold-subagent vs run-inline), the wake-matrix decision, and result collection are
// never decided here — a cold subagent returns via the caller's own Task-result, a warm peer via
// `mail await`; the Legate plugin governance composes those primitives. Command groups (ADR-0024):
//   mux · unit · project · service · mail · agent · attach · init · admin

// Read from the package manifest at runtime rather than a literal: a hardcoded constant silently
// reports the wrong version to every `--version` caller for as long as nobody re-edits it by hand.
// `../package.json` resolves identically from `src/` and from the bundled `dist/`, so one URL serves both.
// A compiled skill script has no package.json beside it; `plugin build` embeds the plugin version in
// the script's header as `globalThis.__SKILL_SCRIPT__`, which wins when present.
const VERSION: string =
	(globalThis as { __SKILL_SCRIPT__?: { version?: string | null } }).__SKILL_SCRIPT__?.version ??
	JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

interface GlobalOpts {
	space?: string
	format?: string
}

function ctxOf(opts: GlobalOpts): IdContext {
	const store = new FileStore(resolveRoot({ space: opts.space }))
	return { store, env: process.env, self: selfInvocation() }
}

function formatOf(opts: GlobalOpts): Format {
	return opts.format === 'json' ? 'json' : 'toon'
}

function requireSelf(ctx: IdContext): string {
	const id = resolveSelfId(ctx)
	if (!id) fail('no identity in this session — run `cyberlegion unit register` first')
	bumpLastSeen(ctx, id)
	return id
}

function withGlobals(cmd: Command): Command {
	return cmd
		.option('--space <path>', 'isolate the hub root (overrides the global hub / $CYBERLEGION_ROOT)')
		.addOption(new Option('--format <format>', 'output format').choices(['toon', 'json']).default('toon'))
}

/**
 * After a command that registers, spawns, closes, renames, or culls units, mirror the hub's units
 * into cynapse as participants (`participants.ts`). A no-op when cynapse is not installed.
 */
function syncsUnits(cmd: Command): Command {
	return cmd.hook('postAction', async (_cmd, action) => {
		const opts = action.opts() as GlobalOpts & { reconcile?: boolean }
		if (action.name() === 'who' && !opts.reconcile) return
		if ((opts as { dryRun?: boolean }).dryRun) return
		await syncCynapse(ctxOf(opts).store)
	})
}

const program = new Command()
program
	.name('cyberlegion')
	.description('Harness-agnostic agent session spawning and messaging over the filesystem')
	.version(VERSION)
	// The program carries --space/--format for the bare-status default action; the same names are
	// declared on every leaf subcommand. Positional options keep a post-verb --space bound to the
	// subcommand (a program option is only recognized before the subcommand token).
	.enablePositionalOptions()

// -------------------------------------------------------------------------------------------
// unit — legion units: register/discover the instance registry, spawn/reap warm sessions
// (identity + session dissolved here, ADR-0024)
// -------------------------------------------------------------------------------------------
const unit = program.command('unit').description('legion units — register, discover, spawn, and reap')

/** The standing-owner branch of `unit register --standing` (folds the old `identity owner`). */
function runStanding(
	ctx: IdContext,
	opts: GlobalOpts & { handle?: string; harness?: string },
	home: StandingHome | null | undefined,
): void {
	if (!opts.handle) {
		const standing = listAgents(ctx.store).filter((a) => a.kind === 'standing')
		emit(formatOf(opts), {
			toon: toonList(
				'agents',
				standing,
				[
					{ key: 'id', get: (a) => a.id },
					{ key: 'handle', get: (a) => a.handle },
					{ key: 'harness', get: (a) => a.harness ?? '-' },
					{ key: 'status', get: (a) => a.status },
				],
				`${standing.length} standing`,
			),
			json: standing,
		})
		return
	}
	const liveClaim = listAgents(ctx.store).find(
		(a) => a.handle === opts.handle && a.kind !== 'standing' && a.status !== 'exited',
	)
	const rec = registerStanding(ctx, { handle: opts.handle, home })
	if (opts.harness === 'cursor' && rec.home && 'harness' in rec.home && rec.home.harness === 'grok') {
		nextStep('cursor is deprecated')
	}
	if (liveClaim) {
		console.error(`a live session already claims handle "${opts.handle}"`)
	}
	emit(formatOf(opts), {
		toon: toonObject({
			id: rec.id,
			handle: rec.handle,
			kind: rec.kind,
			status: rec.status,
			home: rec.home?.dir ?? 'none',
			...(rec.home ? { launch: rec.home.agent ? `agent ${rec.home.agent}` : `harness ${rec.home.harness}` } : {}),
		}),
		json: rec,
	})
}

syncsUnits(withGlobals(unit.command('register')))
	.description('register or refresh this session identity (or --standing: a session-independent owner inbox)')
	.option('--handle <name>', 'human handle for this agent')
	.option(
		'--harness <h>',
		'claude | cursor | grok | codex (else auto-detected; grok when the grok executable resolves)',
	)
	.option('--standing', 'mint a standing, session-independent owner inbox (bare, with no --handle: list them)')
	.option(
		'--home <dir>',
		'with --standing: the existing folder a presence is spawned in when mail arrives and none is live',
	)
	.option('--agent <name>', 'with --home: launch that agent definition, resolved from the home')
	.option('--clear-home', "with --standing: drop the owner's home")
	.action((opts) => {
		const ctx = ctxOf(opts)
		let home: StandingHome | null | undefined
		try {
			home = resolveHomeFlags(ctx.exec ?? realExec, opts, grokExecutableResolves(ctx))
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		if (opts.standing) {
			runStanding(ctx, opts, home)
			return
		}
		const { rec, minted, cursorAlias } = registerSelf(ctx, { handle: opts.handle, harness: opts.harness })
		emit(formatOf(opts), {
			toon: toonObject({ id: rec.id, handle: rec.handle, harness: rec.harness ?? '-', status: rec.status }),
			json: rec,
		})
		if (cursorAlias) nextStep('cursor is deprecated')
		// stderr only: a session in a pane that expected to be an existing unit learns it was not found
		// (#284). Outside any pane nothing can identify a session, so a mint there says nothing new.
		if (minted && rec.pane) nextStep(`minted new unit ${rec.id} — no unit is registered for this pane or conversation`)
	})

withGlobals(unit.command('claim'))
	.description("bind the caller's unit as a standing owner's presence; --show reads it, --clear unbinds")
	.argument('<handle>', 'standing owner handle')
	.option('--clear', 'unbind the presence (a no-op when nothing is bound)')
	.option('--show', 'print the bound presence instead of claiming')
	.action((handle, opts) => {
		const ctx = ctxOf(opts)
		if (opts.show) {
			let presence: ReturnType<typeof resolvePresence>
			try {
				presence = resolvePresence(ctx.store, handle)
			} catch (err) {
				fail(err instanceof Error ? err.message : String(err))
			}
			emit(formatOf(opts), {
				toon: toonObject({ presence: presence?.id ?? 'none' }),
				json: { presence: presence?.id ?? null },
			})
			return
		}
		if (opts.clear) {
			try {
				clearPresence(ctx, handle)
			} catch (err) {
				fail(err instanceof Error ? err.message : String(err))
			}
			emit(formatOf(opts), { toon: toonObject({ presence: 'none' }), json: { presence: null } })
			return
		}
		let rec: ReturnType<typeof claimPresence>
		try {
			rec = claimPresence(ctx, handle)
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		emit(formatOf(opts), {
			toon: toonObject({ owner: rec.handle, presence: rec.presence }),
			json: { owner: rec.handle, presence: rec.presence },
		})
	})

withGlobals(unit.command('whoami'))
	.description('print this session own identity')
	.action((opts) => {
		const ctx = ctxOf(opts)
		const id = resolveSelfId(ctx)
		if (!id) fail('no identity in this session — run `cyberlegion unit register` first')
		const rec = loadAgent(ctx.store, id)
		if (!rec) fail(`registered self id "${id}" has no agent record`)
		emit(formatOf(opts), {
			toon: toonObject({ id: rec.id, handle: rec.handle, harness: rec.harness ?? '-', status: rec.status }),
			json: rec,
		})
	})

function runWho(opts: GlobalOpts & { all?: boolean; reconcile?: boolean; sameServer?: boolean }): void {
	const ctx = ctxOf(opts)
	let here: (a: AgentRecord) => boolean = () => true
	if (opts.sameServer) {
		try {
			here = onCallerServer(ctx)
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
	}
	touch(ctx)
	if (opts.reconcile) reconcile(ctx, { adopt: true, onDeprecatedCursor: () => nextStep('cursor is deprecated') })
	fillConversations(ctx)
	const listed = listAgents(ctx.store).filter((a) => (opts.all || a.status !== 'exited') && here(a))
	const read = readActivity(ctx, listed)
	const agents = listed.map((a) => ({ ...a, activity: activityOf(a, read) }))
	emit(formatOf(opts), {
		toon: toonList(
			'units',
			agents,
			[
				{ key: 'id', get: (a) => a.id },
				{ key: 'handle', get: (a) => a.handle },
				{ key: 'harness', get: (a) => a.harness ?? '-' },
				{ key: 'status', get: (a) => a.status },
				{ key: 'activity', get: (a) => a.activity },
				{ key: 'pane', get: (a) => a.pane?.id ?? '-' },
				{ key: 'shared', get: (a) => a.sharedWorktree?.root ?? '-' },
			],
			`${agents.length} units`,
		),
		json: agents,
	})
	if (agents.length === 0) nextStep('cyberlegion unit register to join')
}

syncsUnits(withGlobals(unit.command('who')))
	.description('list the addressable units')
	.option('--all', 'include exited units')
	.option(
		'--reconcile',
		'live-probe the current mux: cull dead-pane records and adopt unbound harness-bearing panes before listing',
	)
	.option(
		'--same-server',
		"only units whose pane is on the caller's multiplexer server (its herdr session or tmux server)",
	)
	.action(runWho)

syncsUnits(withGlobals(unit.command('prune')))
	.description(
		'mark dead units exited, delete exited units that leave no work on disk, and release the worktree lease of exited units and of holders with no unit record once the work has landed',
	)
	.option(
		'--dry-run',
		'change nothing: report every stale unit and worktree, what would clean it up, and why anything is kept',
	)
	.action(async (opts) => {
		const ctx = ctxOf(opts)
		if (opts.dryRun) return runStaleReport(ctx, formatOf(opts))
		touch(ctx)
		const landed = await landedWorktrees(ctx)
		// Read before anything is deleted, or a repository only those records named drops out.
		const repos = await leaseRepos(ctx, process.cwd())
		const read = readActivity(ctx, listAgents(ctx.store))
		const busy = (rec: AgentRecord) => ['working', 'blocked'].includes(activityOf(rec, read))
		const marked = prune(ctx, { landed, busy })
		const released = await releaseExitedLeases(ctx, { landed, busy })
		const freed = new Set(released.map((r) => r.id))
		const changed: (PrunedRecord & { lease?: ReleasedRecord['lease'] })[] = [
			...marked.filter((r) => !freed.has(r.id)),
			...released,
		]
		const orphaned = await releaseOrphanLeases(ctx, { repos, isRecorded: recordedInGlobalHub() })
		const rows: PruneRow[] = [
			...changed.map((r) => ({ id: r.id, handle: r.handle, pruned: r.pruned, lease: r.lease })),
			...orphaned.map((o) => ({ ...o, handle: '-', pruned: '-' })),
		]
		const leases = orphaned.length
			? `, ${orphaned.length} unrecorded leases (${orphaned.filter((o) => o.lease === 'kept').length} kept)`
			: ''
		emit(formatOf(opts), {
			toon: toonList(
				'pruned',
				rows,
				[
					{ key: 'id', get: (a) => a.id },
					{ key: 'handle', get: (a) => a.handle },
					{ key: 'pruned', get: (a) => a.pruned },
					{ key: 'lease', get: (a) => a.lease ?? '-' },
					{ key: 'worktree', get: (a) => a.worktree ?? '-' },
					{ key: 'reason', get: (a) => a.reason ?? '-' },
				],
				`${changed.length} pruned (${changed.filter((a) => a.pruned === 'deleted').length} deleted)${leases}`,
			),
			json: [...changed, ...orphaned.map((o) => ({ ...o, pruned: '-' }))],
		})
	})

/** One line of `unit prune`: a record it changed, or a lease no record holds. */
interface PruneRow {
	id: string
	handle: string
	pruned: string
	lease?: string | undefined
	worktree?: string
	reason?: string
}

/** Whether the global hub has a record for a holder. A prune over an isolated hub (`--space`) has no
 * record of the units in it, and their leases are not its to release. */
function recordedInGlobalHub(): (id: string) => boolean {
	const ids = new Set(listAgents(new FileStore(resolveRoot({ env: {} }))).map((u) => u.id))
	return (id) => ids.has(id)
}

/** `unit prune --dry-run`: the stale report (`stale.ts`), with nothing written. */
async function runStaleReport(ctx: IdContext, format: Format): Promise<void> {
	const found = await findStale(ctx, { from: process.cwd(), isRecorded: recordedInGlobalHub() })
	const count = (action: StaleFinding['action']) => found.filter((f) => f.action === action).length
	emit(format, {
		toon: toonList(
			'stale',
			found,
			[
				{ key: 'kind', get: (f) => f.kind },
				{ key: 'handle', get: (f) => f.handle ?? '-' },
				{ key: 'worktree', get: (f) => f.worktree ?? '-' },
				{ key: 'activity', get: (f) => f.activity },
				{ key: 'action', get: (f) => f.action },
				{ key: 'reason', get: (f) => f.reason },
			],
			`${found.length} stale (${count('prune')} prune, ${count('close')} close, ${count('remove')} remove, ${count('keep')} keep)`,
		),
		json: found,
	})
	if (count('prune') > 0) nextStep('cyberlegion unit prune')
}

/** What a model/effort/harness field reads when no source set it and the harness's own default applies. */
const HARNESS_DEFAULT = '(harness default)'

/** The effort a spawn reports: what launched, or the level asked for marked not applied. */
function reportedEffort(launched: { effort?: string; effortNotApplied?: string }): string {
	if (launched.effortNotApplied) return `${launched.effortNotApplied} (not applied)`
	return launched.effort ?? HARNESS_DEFAULT
}

/** Warn on stderr when the launch dropped an effort it could not carry: cursor with no model, or with
 * no `<model>-<level>` id in `cursor-agent models`. */
function warnEffortNotApplied(spawnInput: ReturnType<typeof spawnCommandInput>): void {
	const { effortNotApplied: level, model } = spawnInput.launched
	if (!level) return
	if (model) {
		console.error(
			`${spawnInput.input.harness} carries effort only in a model id that cursor-agent models lists, and it lists no "${model}-${level}"; ` +
				`effort "${level}" not applied — launching ${model} at its default effort (run cursor-agent models to pick an id)`,
		)
		return
	}
	console.error(
		`${spawnInput.input.harness} carries effort only as a parameter on a named model and none was set; ` +
			`effort "${level}" not applied — launching at the harness default model and effort (pass --model to apply it)`,
	)
}

/** The launch options `unit spawn` and `service start` share. */
function withSpawnOptions(cmd: Command): Command {
	return withGlobals(cmd)
		.option('--harness <h>', 'claude | cursor | grok | codex (required unless --agent/--agent-file resolves one)')
		.option('--agent <name>', 'resolve an agent def (.agents/agents/<name>.md) for harness/model/effort/instructions')
		.option('--agent-file <path>', 'read an exact agent def file instead of resolving by name')
		.option('--model <name>', 'model for this launch only (flag > agent def > harness default)')
		.option('--effort <level>', 'effort for this launch only (flag > agent def > harness default)')
		.option('--task <text>', 'brief text, or - for stdin')
		.option('--brief-file <path>', 'read the brief from a file')
		.option('--handle <name>', 'handle for the new peer')
		.option('--branch <name>', 'branch for the new worktree (default cyberlegion/unit-<id>)')
		.option('--worktree-path <path>', 'where to check out the new worktree')
		.option(
			'-C, --repo <path>',
			"create the worktree from the git repository containing <path>, not the current directory's",
		)
		.option(
			'--base <ref>',
			"start the new worktree's branch from <ref> (default: fetch origin and use its default branch, else local HEAD)",
		)
		.option(
			'--cwd <path>',
			'spawn the session in an existing directory; create no worktree (mutually exclusive with --branch/--worktree-path/--repo/--base)',
		)
		.addOption(
			// No hard default here — spawn resolves the default by mode (new-worktree → workspace,
			// its own visible space; --cwd → tab in the caller's current space). Explicit wins.
			new Option(
				'--at <placement>',
				'where to open the new session (default: new-worktree → workspace, --cwd → tab)',
			).choices(['pane:right', 'pane:down', 'tab', 'workspace']),
		)
		.option('--no-wake', 'suppress the first-turn doorbell (spawn idle; the caller drives the first turn itself)')
}

/**
 * A spawn whose pane cannot take its first turn — a trust prompt or unknown dialog left showing, or a
 * harness that exited — is a failure the caller must see, not a best-effort warning. The spawn still
 * landed, so the report names the step that finishes it, and the exit code is non-zero.
 */
function reportTrustBlocked(res: {
	trust?: string
	trustBlocked?: string
	agent: { handle: string; brief?: string }
}): void {
	if (!res.trustBlocked) return
	console.error(res.trustBlocked)
	if (res.trust === 'exited') {
		// The pane is a shell now, so a nudge would run the brief's first line as a command.
		console.error(`then: cyberlegion unit close ${res.agent.handle}`)
	} else if (res.agent.brief) {
		const doorbell = spawnDoorbell(res.agent.brief).replaceAll("'", "'\\''")
		console.error(`then: cyberlegion unit nudge ${res.agent.handle} --message '${doorbell}'`)
	}
	process.exitCode = 1
}

/** A spawn that wanted origin's default branch and cut from local HEAD instead says so: the unit may
 * start behind its upstream, and the caller would otherwise not know. */
function reportBaseFallback(res: { base?: { fallback?: string } }): void {
	if (res.base?.fallback) console.error(`base: fell back to local HEAD — ${res.base.fallback}`)
}

function defineSpawn(cmd: Command): Command {
	return syncsUnits(withSpawnOptions(cmd))
		.description('launch a new peer session in its own git worktree (tmux or herdr)')
		.action(async (opts) => {
			const ctx = ctxOf(opts)
			touch(ctx)
			let spawnInput: ReturnType<typeof spawnCommandInput>
			try {
				spawnInput = spawnCommandInput(opts, listCursorModels, grokExecutableResolves(ctx))
			} catch (err) {
				fail(err instanceof Error ? err.message : String(err))
			}
			if (spawnInput.cursorAlias) nextStep('cursor is deprecated')
			warnEffortNotApplied(spawnInput)
			// Spawn AND deliver the first turn — `spawnAndWake` owns both acts so the brief path the
			// doorbell names is derived from the record spawn just wrote, never assembled here.
			// `--no-wake` opts out (Commander sets opts.wake === false).
			const res = await spawnAndWake(ctx, spawnInput.input, { noWake: spawnInput.noWake })
			if (res.warning) {
				console.error(`first-turn doorbell not confirmed (peer still spawned; nudge it manually): ${res.warning}`)
			}
			reportTrustBlocked(res)
			reportBaseFallback(res)
			emit(formatOf(opts), {
				toon: toonObject({
					spawned: res.agent.id,
					handle: res.agent.handle,
					harness: res.agent.harness,
					model: spawnInput.launched.model ?? HARNESS_DEFAULT,
					effort: reportedEffort(spawnInput.launched),
					worktree: res.agent.worktree?.root,
					reused: res.reused ?? '-',
					base: res.base?.ref,
					pane: res.pane,
					rung: res.rung,
					trust: res.trust,
				}),
				json: {
					agent: res.agent,
					pane: res.pane,
					launch: res.launch,
					base: res.base,
					...(res.reused !== undefined ? { reused: res.reused } : {}),
					model: spawnInput.launched.model ?? HARNESS_DEFAULT,
					effort: reportedEffort(spawnInput.launched),
					rung: res.rung,
					trust: res.trust,
				},
			})
			nextStep(`cyberlegion unit read ${res.agent.id}`)
		})
}
defineSpawn(unit.command('spawn'))

syncsUnits(withGlobals(unit.command('close')))
	.description(
		"release the unit's worktree lease (or remove a worktree it holds no lease on), tear down its session, and reap its state (the inverse of spawn)",
	)
	.argument('<id>', 'unit id, handle, or worktree branch/CR ref')
	.option(
		'--force',
		'discard uncommitted changes in a worktree close removes (refused for a unit on the primary checkout)',
	)
	.option('--keep-worktree', 'leave the worktree on disk for reuse and reap everything else (skips the dirty check)')
	.action(async (ref, opts) => {
		const ctx = ctxOf(opts)
		touch(ctx)
		const agent = resolveAgent(ctx.store, ref)
		const res = await decommission(ctx, { id: agent.id, force: opts.force, keepWorktree: opts.keepWorktree })
		emit(formatOf(opts), {
			toon: toonObject({
				closed: agent.id,
				worktree: res.worktreeRoot ?? '-',
				retained: res.retainedWorktree ?? '-',
				lease: res.lease ? (res.lease.released ? 'released' : res.lease.reason) : '-',
				pane: res.pane ?? '-',
			}),
			json: res,
		})
	})

withGlobals(unit.command('stop'))
	.description(
		"end a unit's session and keep the unit — its id, handle, inbox, brief, and worktree stay (unit close destroys them)",
	)
	.argument('<ref>', 'unit id, handle, or worktree branch/CR ref')
	.action((ref, opts) => {
		const ctx = ctxOf(opts)
		touch(ctx)
		const res = stopUnit(ctx, ref)
		emit(formatOf(opts), {
			toon: toonObject({
				stopped: res.agent.id,
				pane: res.pane ?? '-',
				verified: res.verified,
				already: res.alreadyStopped,
			}),
			json: {
				stopped: res.agent.id,
				pane: res.pane ?? null,
				verified: res.verified,
				alreadyStopped: res.alreadyStopped,
			},
		})
		if (!res.alreadyStopped) nextStep(`cyberlegion unit restart ${res.agent.handle}`)
	})

withGlobals(unit.command('restart'))
	.description(
		"give a unit a new session and keep the unit — stops a running session, relaunches it resuming the harness's recorded conversation where it can, and otherwise rebriefs it",
	)
	.argument('<ref>', 'unit id, handle, or worktree branch/CR ref')
	.option('--no-wake', 'do not ring the new session to read its brief (the caller briefs it by mail)')
	.option('--fresh', "start an empty session and rebrief it, even when the unit's conversation could be resumed")
	.action(async (ref, opts) => {
		const ctx = ctxOf(opts)
		touch(ctx)
		const res = await restartUnit(ctx, ref, { noWake: opts.wake === false, fresh: opts.fresh === true })
		emit(formatOf(opts), {
			toon: toonObject({
				restarted: res.agent.id,
				previous: res.previousPane ?? '-',
				pane: res.pane,
				resumed: res.resumed,
				rung: res.rung,
			}),
			json: res,
		})
		if (res.warning) nextStep(`warning: ${res.warning}`)
	})

withGlobals(unit.command('rebind'))
	.description(
		'bind a stopped unit to the calling pane — for a session started by hand, or resumed after it registered a duplicate, that should be this unit',
	)
	.argument('<ref>', 'unit id, handle, or worktree branch/CR ref')
	.action((ref, opts) => {
		const ctx = ctxOf(opts)
		const rec = rebindUnit(ctx, ref)
		emit(formatOf(opts), {
			toon: toonObject({ rebound: rec.id, pane: rec.pane?.id ?? '-' }),
			json: { rebound: rec.id, pane: rec.pane },
		})
	})

withGlobals(unit.command('show'))
	.description(
		"show a unit's runtime: where it is, whether it is live now, and the controls that work on it (read-only)",
	)
	.argument('<ref>', 'unit id, handle, or worktree branch/CR ref')
	.action((ref, opts) => {
		const ctx = ctxOf(opts)
		touch(ctx)
		const view = showUnit(ctx, ref)
		emit(formatOf(opts), {
			toon: toonObject({
				id: view.id,
				handle: view.handle,
				harness: view.harness ?? '-',
				status: view.status,
				liveness: view.liveness,
				activity: view.activity,
				pane: view.pane ? `${view.pane.mux}:${view.pane.id}` : '-',
				cwd: view.cwd,
				worktree: view.worktree?.root ?? '-',
				shared: view.sharedWorktree?.root ?? '-',
				lastSeen: view.lastSeen,
				controls: view.controls.join(',') || '-',
			}),
			json: view,
		})
	})

withGlobals(unit.command('focus'))
	.description("move input focus to a peer's session, named by a ref or picked by its worktree's repo/branch")
	.argument('[ref]', 'unit id, handle, or worktree branch/CR ref')
	.option(
		'--repo <name>',
		"pick the one live unit in this repository (its primary checkout's folder name, else its cwd's)",
	)
	.option('--branch <name>', 'pick the one live unit whose worktree is on this branch')
	.action((ref: string | undefined, opts) => {
		const selector = { repo: opts.repo as string | undefined, branch: opts.branch as string | undefined }
		if (ref !== undefined && (selector.repo !== undefined || selector.branch !== undefined)) {
			fail('a ref and --repo/--branch cannot be combined — pass one or the other')
		}
		const ctx = ctxOf(opts)
		touch(ctx)
		const { agent, pane } = focusUnit(ctx, ref ?? selector)
		const focused = ref ?? agent.id
		emit(formatOf(opts), { toon: toonObject({ focused, pane }), json: { ref: focused, pane } })
	})

// The doorbell must carry a message: a live agent session only takes a turn when it receives
// actual input (an empty ring is a no-op). Default points the peer at its inbox; the mail it
// already has is the real payload.
withGlobals(unit.command('nudge'))
	.description(
		"deliver text as a turn in a peer's session — by default a doorbell telling them to check their mail; --message relays any text (e.g. a decision) instead",
	)
	.argument('<ref>', 'unit id, handle, or worktree branch/CR ref')
	.option('--message <text>', 'text delivered as a turn in the peer session', DELIVERY_DOORBELL)
	.action(async (ref, opts) => {
		const ctx = ctxOf(opts)
		touch(ctx)
		const { pane, message, resubmits } = await nudgeUnit(ctx, ref, { message: opts.message })
		emit(formatOf(opts), {
			toon: toonObject({ nudged: ref, pane }),
			json: { ref, pane, message, resubmits },
		})
	})

withGlobals(unit.command('read'))
	.description("scrape a peer's session screen")
	.argument('<ref>', 'unit id, handle, or worktree branch/CR ref')
	.option('--lines <n>', 'trailing lines to capture', (v) => Number.parseInt(v, 10))
	.action((ref, opts) => {
		const ctx = ctxOf(opts)
		touch(ctx)
		const { pane, output } = readUnit(ctx, ref, { lines: opts.lines })
		console.log(readCommandOutput(formatOf(opts), { ref, pane, output }))
	})

withGlobals(unit.command('clear'))
	.description(
		"reset a warm peer's context to cold by injecting its own harness fresh-context command — keeps the pane/session warm; tears down nothing",
	)
	.argument('<ref>', 'unit id, handle, or worktree branch/CR ref')
	.action(async (ref, opts) => {
		const ctx = ctxOf(opts)
		touch(ctx)
		let res: Awaited<ReturnType<typeof clearUnit>>
		try {
			res = await clearUnit(ctx, ref)
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		emit(formatOf(opts), {
			toon: toonObject({ cleared: ref, pane: res.pane, command: res.command }),
			json: { cleared: ref, pane: res.pane, command: res.command },
		})
	})

// -------------------------------------------------------------------------------------------
// project — a stable reference to one repository, shared by its default checkout and worktrees
// -------------------------------------------------------------------------------------------
const project = program.command('project').description('register and resolve projects (one per git repository)')

function projectFields(p: ProjectRecord) {
	return { id: p.id, name: p.name, root: p.root }
}

/** A project, with the repository's native ID handed to cynapse when it is installed: the channel
 * cynapse keys by that ID, if anyone has created it. */
async function emitProject(ctx: IdContext, opts: GlobalOpts, rec: ProjectRecord): Promise<void> {
	const address = await projectAddress(ctx.store, rec, ctx.exec ?? realExec)
	const project = address ? { ...rec, subject: address.subject } : rec
	emit(formatOf(opts), {
		toon: toonObject({ ...projectFields(project), ...(address ? { channel: address.channel?.handle ?? 'none' } : {}) }),
		json: address ? { ...project, ...(address.channel ? { channel: address.channel } : {}) } : project,
	})
}

withGlobals(project.command('register'))
	.description('register (or refresh) the project containing a directory — any checkout of it')
	.option('--dir <path>', 'a directory inside the project (default: the current directory)')
	.action(async (opts) => {
		const ctx = ctxOf(opts)
		let rec: ProjectRecord
		try {
			rec = registerProject({ store: ctx.store }, { dir: opts.dir })
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		await emitProject(ctx, opts, rec)
	})

withGlobals(project.command('list'))
	.description('list the registered projects')
	.action((opts) => {
		const ctx = ctxOf(opts)
		const projects = listProjects(ctx.store)
		emit(formatOf(opts), {
			toon: toonList(
				'projects',
				projects,
				[
					{ key: 'id', get: (p) => p.id },
					{ key: 'name', get: (p) => p.name },
					{ key: 'root', get: (p) => p.root },
				],
				`${projects.length} projects`,
			),
			json: projects,
		})
		if (projects.length === 0) nextStep('cyberlegion project register to add the current repository')
	})

withGlobals(project.command('show'))
	.description('resolve a registered project by id, path, or unique name')
	.argument('<ref>', 'project id, a path inside any of its checkouts, or its name')
	.action(async (ref, opts) => {
		const ctx = ctxOf(opts)
		let rec: ProjectRecord
		try {
			rec = resolveProject({ store: ctx.store }, ref)
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		await emitProject(ctx, opts, rec)
	})

// -------------------------------------------------------------------------------------------
// service — one owner per project service: resolve-or-start, handoff, and the fencing check
// -------------------------------------------------------------------------------------------
const service = program
	.command('service')
	.description('project services — one authoritative owner each, fenced by generation')

function serviceFields(v: ServiceView) {
	return {
		project: v.project.id,
		service: v.lease.service,
		endpoint: v.endpoint.id,
		generation: v.lease.generation,
		state: v.lease.state,
		holder: v.lease.holder ?? null,
		health: v.health,
		control: v.control,
		...(v.note ? { note: v.note } : {}),
	}
}

function toonFields(fields: Record<string, unknown>): Record<string, unknown> {
	return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v ?? '-']))
}

function emitService(opts: GlobalOpts, fields: Record<string, unknown>): void {
	emit(formatOf(opts), { toon: toonObject(toonFields(fields)), json: fields })
}

/** Run a service operation, rendering any refusal through `fail` (stderr + non-zero exit). */
function orFail<T>(fn: () => T): T {
	try {
		return fn()
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err))
	}
}

const generationOf = (v: string) => Number.parseInt(v, 10)

/** `service <verb> [project] <name>`: with one argument it is the name, and the project is the one
 * containing the current directory (registered on first use, like any path). */
function serviceTarget(first: string, second: string | undefined): [string, string] {
	return second === undefined ? ['.', first] : [first, second]
}

/** A unit reference option, defaulting to the calling session's own identity. */
function unitOrSelf(ctx: IdContext, ref: string | undefined): string {
	return ref ? orFail(() => resolveAgent(ctx.store, ref)).id : requireSelf(ctx)
}

withGlobals(service.command('resolve'))
	.description("show a service's owner, generation, health, and whether its session is controllable")
	.argument('<project-or-name>', 'project id, path, or unique name — omit to use the current directory')
	.argument('[name]', 'service name')
	.action((first, second, opts) => {
		const [projectRef, name] = serviceTarget(first, second)
		const ctx = ctxOf(opts)
		emitService(opts, serviceFields(orFail(() => resolveService(ctx, projectRef, name))))
	})

withGlobals(service.command('acquire'))
	.description('resolve the healthy owner, or reserve the right to start one (exactly one caller wins)')
	.argument('<project-or-name>', 'project id, path, or unique name — omit to use the current directory')
	.argument('[name]', 'service name')
	.option('--ttl <ms>', 'how long the reservation holds before another caller may take over', generationOf)
	.option(
		'--force-generation <n>',
		'reserve even over a healthy owner — must name the current generation',
		generationOf,
	)
	.action((first, second, opts) => {
		const [projectRef, name] = serviceTarget(first, second)
		const ctx = ctxOf(opts)
		const res = orFail(() =>
			acquireService(ctx, projectRef, name, {
				by: resolveSelfId(ctx),
				ttlMs: opts.ttl,
				...(opts.forceGeneration !== undefined ? { force: { generation: opts.forceGeneration } } : {}),
			}),
		)
		emitService(opts, {
			outcome: res.outcome,
			...serviceFields(res.view),
			...(res.outcome === 'reserved' ? { token: res.token, expiresAt: res.lease.reservation?.expiresAt } : {}),
		})
		if (res.outcome === 'reserved') {
			nextStep(
				`start the runtime, then: cyberlegion service bind ${projectRef} ${name} --generation ${res.lease.generation} --token ${res.token}`,
			)
		} else if (res.outcome === 'starting') {
			nextStep(`another caller is starting it — re-run to resolve: cyberlegion service resolve ${projectRef} ${name}`)
		}
	})

withGlobals(service.command('bind'))
	.description('complete a reservation: make a live unit (default: this session) the owner')
	.argument('<project-or-name>', 'project id, path, or unique name — omit to use the current directory')
	.argument('[name]', 'service name')
	.requiredOption('--generation <n>', 'the reserved generation', generationOf)
	.requiredOption('--token <token>', 'the reservation token from acquire')
	.option('--unit <ref>', 'the unit to bind (default: this session)')
	.action((first, second, opts) => {
		const [projectRef, name] = serviceTarget(first, second)
		const ctx = ctxOf(opts)
		const unitId = unitOrSelf(ctx, opts.unit)
		const v = orFail(() =>
			bindService(ctx, projectRef, name, { generation: opts.generation, token: opts.token, unit: unitId }),
		)
		emitService(opts, serviceFields(v))
	})

withGlobals(service.command('release'))
	.description('abandon a reservation (--token) or step down as owner (default: this session)')
	.argument('<project-or-name>', 'project id, path, or unique name — omit to use the current directory')
	.argument('[name]', 'service name')
	.requiredOption('--generation <n>', 'the current generation', generationOf)
	.option('--token <token>', 'release a reservation instead of an active ownership')
	.option('--unit <ref>', 'the owning unit (default: this session)')
	.action((first, second, opts) => {
		const [projectRef, name] = serviceTarget(first, second)
		const ctx = ctxOf(opts)
		const input = opts.token
			? { generation: opts.generation, token: opts.token }
			: { generation: opts.generation, unit: unitOrSelf(ctx, opts.unit) }
		emitService(opts, serviceFields(orFail(() => releaseService(ctx, projectRef, name, input))))
	})

withGlobals(service.command('handoff'))
	.description('transfer ownership to another live unit under a new generation')
	.argument('<project-or-name>', 'project id, path, or unique name — omit to use the current directory')
	.argument('[name]', 'service name')
	.requiredOption('--generation <n>', 'the current generation', generationOf)
	.requiredOption('--to <ref>', 'the unit taking over')
	.option('--from <ref>', 'the current owner (default: this session)')
	.action((first, second, opts) => {
		const [projectRef, name] = serviceTarget(first, second)
		const ctx = ctxOf(opts)
		const from = unitOrSelf(ctx, opts.from)
		const to = orFail(() => resolveAgent(ctx.store, opts.to)).id
		emitService(
			opts,
			serviceFields(orFail(() => handoffService(ctx, projectRef, name, { generation: opts.generation, from, to }))),
		)
	})

withGlobals(service.command('verify'))
	.description(
		'the fencing check: exit 0 only when the unit (default: this session) owns the service at this generation',
	)
	.argument('<project-or-name>', 'project id, path, or unique name — omit to use the current directory')
	.argument('[name]', 'service name')
	.requiredOption('--generation <n>', 'the generation the caller believes it owns', generationOf)
	.option('--unit <ref>', 'the unit to check (default: this session)')
	.action((first, second, opts) => {
		const [projectRef, name] = serviceTarget(first, second)
		const ctx = ctxOf(opts)
		const unitId = unitOrSelf(ctx, opts.unit)
		const v = orFail(() => verifyOwnership(ctx, projectRef, name, { unit: unitId, generation: opts.generation }))
		emitService(opts, serviceFields(v))
	})

syncsUnits(withSpawnOptions(service.command('start')))
	.description('resolve the healthy owner, or spawn one peer and bind it — concurrent starts launch once')
	.argument('<project-or-name>', 'project id, path, or unique name — omit to use the current directory')
	.argument('[name]', 'service name')
	.option('--ttl <ms>', 'how long the reservation holds while the peer launches', generationOf)
	.action(async (first, second, opts) => {
		const [projectRef, name] = serviceTarget(first, second)
		const ctx = ctxOf(opts)
		touch(ctx)
		let spawnInput: ReturnType<typeof spawnCommandInput>
		try {
			spawnInput = spawnCommandInput(opts, listCursorModels, grokExecutableResolves(ctx))
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		warnEffortNotApplied(spawnInput)
		let warning: string | undefined
		let res: Awaited<ReturnType<typeof startService>>
		try {
			res = await startService(ctx, projectRef, name, {
				by: resolveSelfId(ctx),
				ttlMs: opts.ttl,
				launch: async () => {
					const spawned = await spawnAndWake(ctx, spawnInput.input, { noWake: spawnInput.noWake })
					warning = spawned.warning
					reportTrustBlocked(spawned)
					reportBaseFallback(spawned)
					// A pane back at its shell runs no unit, so it is not the service's owner.
					if (spawned.trust === 'exited') throw new Error(`unit "${spawned.agent.handle}" did not start`)
					return { unit: spawned.agent.id, pane: spawned.pane }
				},
			})
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		if (warning) console.error(`first-turn doorbell not confirmed (peer still spawned; nudge it manually): ${warning}`)
		emitService(opts, { outcome: res.outcome, ...serviceFields(res.view) })
		if (res.outcome === 'starting') {
			nextStep(`another caller is starting it — re-run to resolve: cyberlegion service resolve ${projectRef} ${name}`)
		}
	})

// -------------------------------------------------------------------------------------------
// mail — durable inter-agent messaging
// -------------------------------------------------------------------------------------------
const mail = program.command('mail').description('durable inter-agent messaging')

function defineSend(cmd: Command): Command {
	return withGlobals(cmd)
		.description('send a message to a peer (by handle or id)')
		.requiredOption('--to <peer>', 'recipient handle or id')
		.option('--from <id>', 'sender id (else this session own identity)')
		.option('--subject <s>', 'subject')
		.option('--body <text>', 'message body')
		.option('--body-file <path>', 'read body from a file, or - for stdin')
		.option('--thread <id>', 'thread id')
		.option('--reply-to <msg>', 'message id this replies to')
		.option('--blocked', "mark that you are blocked waiting on the recipient's answer")
		.option('--no-nudge', "suppress the delivery doorbell (do not wake the recipient's pane)")
		.action(async (opts) => {
			const ctx = ctxOf(opts)
			const fromId = opts.from ?? requireSelf(ctx)
			const body = resolveBody(opts.body, opts.bodyFile)
			const msg = send(
				{ store: ctx.store },
				{
					fromId,
					to: opts.to,
					subject: opts.subject,
					body,
					thread: opts.thread,
					replyTo: opts.replyTo,
					blocked: opts.blocked,
				},
			)
			// Durable delivery is done; wake the recipient best-effort on top — never fails the send.
			// The adapter is resolved lazily inside wakeRecipient (only when a pane is actually rung), so
			// a no-mux session sending to a headless recipient never trips selectSessionAdapter's throw.
			const wake = await wakeRecipient(ctx.store, () => selectSessionAdapter(ctx.env ?? process.env), realExec, {
				toId: msg.to,
				fromId,
				noNudge: opts.nudge === false,
				// A standing owner with a home and no live presence gets one spawned there. Any failure
				// comes back as a warning: the message has already landed.
				spawnHome: (owner) => spawnPresence(ctx, owner),
			})
			if (wake.warning) console.error(`delivery doorbell not confirmed (message still delivered): ${wake.warning}`)
			emit(formatOf(opts), {
				toon: toonObject({
					sent: msg.id,
					to: opts.to,
					subject: msg.subject,
					rung: wake.rung,
					...(wake.spawned ? { spawned: wake.spawned } : {}),
				}),
				json: { ...msg, rung: wake.rung, ...(wake.spawned ? { spawned: wake.spawned } : {}) },
			})
		})
}
defineSend(mail.command('send'))

type InboxOpts = GlobalOpts & { unread?: boolean; from?: string; thread?: string; owner?: string; unit?: string }

/** The `mail inbox` listing's columns: `blocked` says the sender is waiting on the reader, `origin`
 * names where it sent from (empty for mail sent before origins were recorded). */
const INBOX_COLUMNS: { key: string; get: (m: InboxItem) => unknown }[] = [
	{ key: 'id', get: (m) => m.id },
	{ key: 'from', get: (m) => m.fromHandle },
	{ key: 'subject', get: (m) => m.subject ?? '' },
	{ key: 'read', get: (m) => m.read },
	{ key: 'blocked', get: (m) => m.blocked === true },
	{ key: 'origin', get: (m) => originLabel(m.origin) },
]

/** List a resolved inbox (the caller's own or an --owner mailbox) as TOON with an aggregate;
 * `readCmd` is the follow-up read command prefix surfaced as the next step. */
function emitInbox(ctx: IdContext, opts: InboxOpts, meId: string, readCmd: string): void {
	const items = inbox({ store: ctx.store }, { meId, unread: opts.unread, from: opts.from, thread: opts.thread })
	const unreadCount = items.filter((i) => !i.read).length
	emit(formatOf(opts), {
		toon: toonList('messages', items, INBOX_COLUMNS, `${items.length} messages (${unreadCount} unread)`),
		json: items,
	})
	const firstUnread = items.find((m) => !m.read)
	if (firstUnread) nextStep(`${readCmd} ${firstUnread.id}`)
}

/** List another unit's mailbox read-only (`--unit`). Its `mailbox` state tells a missing mailbox
 * from an empty one; an unreadable one is reported on stdout and exits 1, never read as empty. */
function emitUnitInbox(ctx: IdContext, opts: InboxOpts, ref: string): void {
	let unit: ReturnType<typeof resolveUnitMailbox>
	try {
		unit = resolveUnitMailbox(ctx.store, ref)
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err))
	}
	const result = unitInbox(
		{ store: ctx.store },
		{ meId: unit.id, unread: opts.unread, from: opts.from, thread: opts.thread },
	)
	const unreadCount = result.messages.filter((m) => !m.read).length
	const summary =
		result.mailbox === 'none'
			? 'no mailbox'
			: result.mailbox === 'unreadable'
				? `mailbox unreadable: ${result.error}`
				: `${result.messages.length} messages (${unreadCount} unread)`
	emit(formatOf(opts), {
		toon: [
			toonObject({ unit: unit.id, handle: unit.handle, mailbox: result.mailbox }),
			toonList('messages', result.messages, INBOX_COLUMNS, summary),
		].join('\n'),
		json: { unit: unit.id, handle: unit.handle, ...result },
	})
	if (result.mailbox === 'unreadable') {
		console.error(JSON.stringify({ error: `mailbox of ${unit.id} is unreadable: ${result.error}` }))
		process.exitCode = 1
	}
}

function runInbox(opts: InboxOpts): void {
	const ctx = ctxOf(opts)
	touch(ctx)
	if (opts.unit) {
		emitUnitInbox(ctx, opts, opts.unit)
		return
	}
	const meId = opts.owner ? resolveOwnerMailbox(ctx.store, opts.owner) : requireSelf(ctx)
	emitInbox(ctx, opts, meId, 'cyberlegion mail read')
}

withGlobals(mail.command('inbox'))
	.description('list your mail')
	.option('--unread', 'only un-acked mail')
	.option('--from <id>', 'filter by sender')
	.option('--thread <id>', 'filter to messages carrying this thread id')
	.option('--owner <handle>', "target a standing owner's mailbox instead of this session's own")
	.addOption(
		new Option(
			'--unit <handle|id>',
			"list another unit's mailbox read-only (exited units too); never acks, reports mailbox: none|present|unreadable",
		).conflicts('owner'),
	)
	.action(runInbox)

withGlobals(mail.command('read'))
	.description('read a message; --ack consumes it in the same step, otherwise it only peeks')
	.argument('<msg-id>', 'message id')
	.option('--ack', 'acknowledge the message in the same step (idempotent — no error if already acked)')
	.option('--owner <handle>', "read a standing owner's mailbox instead of this session's own")
	.action((msgId, opts) => {
		const ctx = ctxOf(opts)
		const meId = opts.owner ? resolveOwnerMailbox(ctx.store, opts.owner) : requireSelf(ctx)
		if (opts.ack) {
			const { msg, acked } = readAck({ store: ctx.store }, meId, msgId)
			emit(formatOf(opts), {
				toon: toonObject({ id: msg.id, from: msg.fromHandle, subject: msg.subject, body: msg.body, acked }),
				json: { ...msg, acked },
			})
			return
		}
		const msg = peek({ store: ctx.store }, meId, msgId)
		if (!msg) fail(`"${msgId}" is not a message in this inbox`)
		emit(formatOf(opts), {
			toon: toonObject({ id: msg.id, from: msg.fromHandle, subject: msg.subject, body: msg.body }),
			json: msg,
		})
		nextStep(`cyberlegion mail ack ${msg.id}${opts.owner ? ` --owner ${opts.owner}` : ''}`)
	})

withGlobals(mail.command('ack'))
	.description('acknowledge a message (moves it out of the unread set)')
	.argument('<msg-id>', 'message id')
	.option('--owner <handle>', "ack a standing owner's mailbox instead of this session's own")
	.action((msgId, opts) => {
		const ctx = ctxOf(opts)
		const meId = opts.owner ? resolveOwnerMailbox(ctx.store, opts.owner) : requireSelf(ctx)
		const msg = ack({ store: ctx.store }, meId, msgId)
		emit(formatOf(opts), { toon: toonObject({ acked: msg.id, from: msg.fromHandle, subject: msg.subject }), json: msg })
	})

withGlobals(mail.command('delete'))
	.description('permanently remove a message from your inbox (unread or already-acked)')
	.argument('<msg-id>', 'message id')
	.action((msgId, opts) => {
		const ctx = ctxOf(opts)
		const meId = requireSelf(ctx)
		deleteMessage({ store: ctx.store }, meId, msgId)
		emit(formatOf(opts), { toon: toonObject({ deleted: msgId }), json: { deleted: msgId } })
	})

withGlobals(mail.command('await'))
	.description('block until a thread-correlated reply arrives, print it, and ack it')
	.requiredOption('--thread <id>', 'thread id to wait on')
	.option('--from <h>', 'only match a reply from this sender')
	.option(
		'--timeout <ms>',
		'give up after this many ms with no match (0 = wait forever); exits non-zero on timeout',
		(v) => Number.parseInt(v, 10),
		600_000,
	)
	.option(
		'--max-wait <s>',
		'self-cap for one internal poll cycle, in seconds — returns the clean "waiting" sentinel ' +
			'at this cap so the caller can re-arm rather than blocking past a harness tool-timeout',
		(v) => Number.parseInt(v, 10),
		240,
	)
	.addHelpText(
		'after',
		'\nThree outcomes:\n' +
			'  matched      — exit 0; the message is printed on stdout and acked (moved out of the unread set).\n' +
			'  waiting      — exit 0; a stderr "waiting" line and nothing on stdout — the per-call --max-wait\n' +
			'                 cap was hit with no match yet; re-run the same command to keep waiting.\n' +
			'  timed-out    — exit 1; a clear stderr message and nothing on stdout — --timeout elapsed with no match.\n',
	)
	.action(async (opts) => {
		const ctx = ctxOf(opts)
		const meId = requireSelf(ctx)
		const outcome = await awaitReply(
			{ store: ctx.store },
			{ meId, thread: opts.thread, from: opts.from, timeoutMs: opts.timeout, maxWaitS: opts.maxWait },
		)
		if (outcome.kind === 'matched') {
			const msg = outcome.message
			emit(formatOf(opts), {
				toon: toonObject({ id: msg.id, from: msg.fromHandle, subject: msg.subject, body: msg.body }),
				json: msg,
			})
			return
		}
		if (outcome.kind === 'waiting') {
			console.error(
				`waiting — no reply on thread "${opts.thread}" within --max-wait ${opts.maxWait}s; re-run to keep waiting`,
			)
			return
		}
		fail(`no reply on thread "${opts.thread}" within ${opts.timeout}ms`)
	})

withGlobals(mail.command('watch'))
	.description('stream new matching mail as it arrives — an observer only, it never acks; Ctrl-C to stop')
	.option('--thread <id>', 'filter to a thread')
	.option('--from <h>', 'filter by sender')
	.action(async (opts) => {
		const ctx = ctxOf(opts)
		const meId = requireSelf(ctx)
		await watchMail({ store: ctx.store }, { meId, thread: opts.thread, from: opts.from }, (msg) => {
			emit(formatOf(opts), {
				toon: toonObject({ id: msg.id, from: msg.fromHandle, subject: msg.subject, body: msg.body }),
				json: msg,
			})
		})
	})

withGlobals(mail.command('hook'))
	.description('emit the harness hook injection payload (raw JSON on stdout, not TOON)')
	.option('--event <event>', 'SessionStart', 'SessionStart')
	.action((opts) => {
		const ctx = ctxOf(opts)
		touch(ctx)
		// The harness pipes its hook input as JSON; a person running this at a terminal pipes nothing.
		if (!process.stdin.isTTY) {
			try {
				recordConversation(ctx, readFileSync(0, 'utf8'))
			} catch {
				// no readable stdin — nothing to record, and never a failed harness hook
			}
		}
		const payload = injectInbox(ctx, opts.event)
		if (payload) console.log(JSON.stringify(payload))
	})

// -------------------------------------------------------------------------------------------
// agent — resolve reusable agent definitions (.agents/agents/*.md)
// -------------------------------------------------------------------------------------------
const agent = program.command('agent').description('resolve reusable agent definitions')

const INSTRUCTIONS_PREVIEW_LEN = 200

function truncated(text: string, full?: boolean): string {
	if (full || text.length <= INSTRUCTIONS_PREVIEW_LEN) return text
	return `${text.slice(0, INSTRUCTIONS_PREVIEW_LEN)}… (${text.length} chars total, pass --full)`
}

function agentDefFields(d: AgentDef) {
	return {
		name: d.name,
		description: d.description,
		model: d.model ?? HARNESS_DEFAULT,
		effort: d.effort,
		harness: d.harness ?? HARNESS_DEFAULT,
		warm: d.warm ?? false,
		interactive: d.interactive ?? false,
		path: d.path,
	}
}

withGlobals(agent.command('list'))
	.description('list resolvable agent definitions under .agents/agents/')
	.option('--dir <path>', 'project dir to search from', process.cwd())
	.action((opts) => {
		const defs = listAgentDefs({ cwd: opts.dir, grokResolves: grokExecutableResolves(ctxOf(opts)) })
		emit(formatOf(opts), {
			toon: toonList(
				'defs',
				defs,
				[
					{ key: 'name', get: (d: AgentDef) => d.name },
					{ key: 'model', get: (d: AgentDef) => d.model ?? '-' },
					{ key: 'harness', get: (d: AgentDef) => d.harness ?? '-' },
				],
				`${defs.length} agent definitions`,
			),
			json: defs,
		})
		if (defs.length === 0) nextStep('add a .md file under .agents/agents/ to define one')
	})

withGlobals(agent.command('show'))
	.description('show a resolved agent definition (model/effort/harness/warm/interactive + instructions)')
	.argument('<name>', 'agent def name (file stem under .agents/agents/)')
	.option('--dir <path>', 'project dir to search from', process.cwd())
	.option('--full', 'show the full instructions body (default: truncated)')
	.action((name, opts) => {
		let def: AgentDef
		try {
			def = resolveAgentDef({ name, cwd: opts.dir })
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		emit(formatOf(opts), {
			toon: toonObject({ ...agentDefFields(def), instructions: truncated(def.instructions, opts.full) }),
			json: { ...def, instructions: opts.full ? def.instructions : truncated(def.instructions, opts.full) },
		})
	})

withGlobals(agent.command('resolve'))
	.description('emit the full machine payload for a def — for a routing caller to compose a launch/spawn from')
	.argument('[name]', 'agent def name (omit when passing --file)')
	.option('--file <path>', 'read an exact def file instead of resolving by name (plugin-scoped escape hatch)')
	.option('--dir <path>', 'project dir to search from', process.cwd())
	.action((name, opts) => {
		let def: AgentDef
		try {
			def = resolveAgentDef({ name, file: opts.file, cwd: opts.dir })
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		emit(formatOf(opts), { toon: toonObject(agentDefFields(def)), json: def })
	})

withGlobals(agent.command('path'))
	.description('print the resolved def file path')
	.argument('<name>', 'agent def name (file stem under .agents/agents/)')
	.option('--dir <path>', 'project dir to search from', process.cwd())
	.action((name, opts) => {
		let def: AgentDef
		try {
			def = resolveAgentDef({ name, cwd: opts.dir })
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		emit(formatOf(opts), { toon: toonObject({ path: def.path }), json: { path: def.path } })
	})

// -------------------------------------------------------------------------------------------
// mux — the unit-agnostic pane layer: multiplexer detection and diagnostics (ADR-0024)
// -------------------------------------------------------------------------------------------
// Without the rule, Claude Code's auto-mode classifier can deny a unit's `mail send` (#120).
const ALLOW_CLI_HINT =
	"cyberlegion init --allow-cli to add the cyberlegion rules to Claude Code's permissions.allow, so units can mail their results back"

const mux = program.command('mux').description('the unit-agnostic pane layer — multiplexer detection and diagnostics')

withGlobals(mux.command('doctor'))
	.description('probe harness, multiplexer (ancestry-discovered), hub root, and self-id')
	.action((opts) => {
		const ctx = ctxOf(opts)
		const harness = detectHarness(undefined, ctx) ?? 'unknown'
		const probe = probeMultiplexer(ctx.exec ?? realExec, normalizeMuxEnv(ctx.env ?? process.env))
		const selfId = resolveSelfId(ctx) ?? '-'
		// Only Claude Code's auto-mode classifier gates the CLI on a permission rule and auto-mode entries.
		const settingsFile = claudeUserSettingsFile(ctx.env ?? process.env)
		const claudeState = (state: (file: string) => PermissionRuleState) =>
			harness === 'claude' ? state(settingsFile) : 'n/a'
		const permissionRule = claudeState(permissionRuleState)
		const settings = {
			permissionRule,
			forceCloseRule: claudeState(forceCloseRuleState),
			mailEnvironment: claudeState(mailEnvironmentState),
		}
		const report = { harness, mux: probe.mux, pane: probe.pane, via: probe.via, hubRoot: ctx.store.root, selfId }
		emit(formatOf(opts), {
			toon: toonObject({ ...report, ...settings }),
			json: { ...report, ...settings },
		})
		if (permissionRule === 'missing') nextStep(ALLOW_CLI_HINT)
		if (probe.mux !== 'none') {
			nextStep(
				`export CYBER_MUX=${probe.mux}${probe.pane ? ` CYBER_MUX_PANE=${probe.pane}` : ''}` +
					' — pin the fast-path, skip ancestry discovery on later calls',
			)
		}
	})

withGlobals(mux.command('mode'))
	.description('report the detected session-backend mode')
	.action((opts) => {
		const ctx = ctxOf(opts)
		let mode = 'none'
		try {
			mode = selectSessionAdapter(ctx.env ?? process.env).name
		} catch {
			// no multiplexer detected — reported as 'none'
		}
		emit(formatOf(opts), { toon: toonObject({ mode }), json: { mode } })
	})

// -------------------------------------------------------------------------------------------
// attach — the human's read-pane: bind (bare) / --clear / --show the hub's single main pane
// (was identity bind-main / main, ADR-0024)
// -------------------------------------------------------------------------------------------
withGlobals(program.command('attach'))
	.description("bind this pane as the hub's main pane (the owner's live presence); --show reads it, --clear unbinds")
	.option('--clear', 'unbind the main pane (a no-op when nothing is bound)')
	.option('--show', 'print the bound main pane instead of binding')
	.action((opts) => {
		const ctx = ctxOf(opts)
		if (opts.show) {
			const pane = ctx.store.getMainPane()
			emit(formatOf(opts), { toon: toonObject({ mainPane: pane ?? 'none' }), json: { mainPane: pane ?? null } })
			return
		}
		if (opts.clear) {
			ctx.store.setMainPane(null)
			emit(formatOf(opts), { toon: toonObject({ mainPane: 'none' }), json: { mainPane: null } })
			return
		}
		const cur = currentPane(normalizeMuxEnv(ctx.env ?? process.env))
		if (!cur) fail('no multiplexer pane to bind — run this from inside a tmux or herdr pane')
		ctx.store.setMainPane(cur.pane)
		emit(formatOf(opts), { toon: toonObject({ mainPane: cur.pane }), json: { mainPane: cur.pane } })
	})

// -------------------------------------------------------------------------------------------
// admin — hub-state maintenance (multiplexer diagnostics live in mux; install folded into init)
// -------------------------------------------------------------------------------------------
const admin = program.command('admin').description('hub-state maintenance')

withGlobals(admin.command('migrate'))
	.description('merge one hub root state into another (e.g. an old project-local root into the global hub)')
	.requiredOption('--from <path>', 'source hub root')
	.requiredOption('--to <path>', 'destination hub root')
	.action((opts) => {
		const from = new FileStore(resolve(opts.from))
		const to = new FileStore(resolve(opts.to))
		const res = migrateStore(from, to)
		emit(formatOf(opts), {
			toon: toonObject({ agents: res.agents, messages: res.messages, briefs: res.briefs }),
			json: res,
		})
	})

// -------------------------------------------------------------------------------------------
// init — the onboarding front door: resolve the harness, register the surfacing hook, and point
// at binding the durable owner inbox. init owns hook installation directly (ADR-0024).
// -------------------------------------------------------------------------------------------
withGlobals(program.command('init'))
	.description('resolve this session harness, set up the Legion surfacing hook, and advise owner binding')
	.option('--agent <h>', 'claude | cursor | grok | codex (else auto-detected; grok when the grok executable resolves)')
	.option('--dir <path>', 'project dir to write config into', process.cwd())
	.option('--pin <version>', 'version the npx fallback of the cursor hook fetches (e.g. the bundled plugin version)')
	.option('--allow-cli', "add the cyberlegion rules to Claude Code's user permissions.allow (claude only)")
	.option(
		'--allow-force-close',
		"add the user-approved `unit close --force` rule to Claude Code's user autoMode.allow (claude only)",
	)
	.option(
		'--mark-mail-local',
		"add a note that `mail send` is local messaging to Claude Code's user autoMode.environment (claude only)",
	)
	.action((opts) => {
		const ctx = ctxOf(opts)
		let harness: Harness
		try {
			const detected = detectHarnessResult(opts.agent, ctx)
			if (!detected) fail('could not detect harness — pass --agent claude|cursor|codex')
			if (detected.cursorAlias) nextStep('cursor is deprecated')
			harness = detected.harness
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		for (const [flag, set] of [
			['--allow-cli', opts.allowCli],
			['--allow-force-close', opts.allowForceClose],
			['--mark-mail-local', opts.markMailLocal],
		] as const) {
			if (set && harness !== 'claude') fail(`${flag} applies to claude only, not ${harness}`)
		}
		// The settings go first: a settings file they refuse to rewrite fails init before any hook is touched.
		type SettingState = PermissionRuleState | 'added'
		let permissionRule: SettingState | undefined
		let forceCloseRule: SettingState | undefined
		let mailEnvironment: SettingState | undefined
		if (harness === 'claude') {
			const settingsFile = claudeUserSettingsFile(ctx.env ?? process.env)
			const setting = (add: boolean, write: (f: string) => 'added' | 'present', state: (f: string) => SettingState) =>
				add ? write(settingsFile) : state(settingsFile)
			try {
				permissionRule = setting(opts.allowCli, addPermissionRule, permissionRuleState)
				forceCloseRule = setting(opts.allowForceClose, addForceCloseRule, forceCloseRuleState)
				mailEnvironment = setting(opts.markMailLocal, addMailEnvironmentNote, mailEnvironmentState)
			} catch (err) {
				fail(err instanceof Error ? err.message : String(err))
			}
		}
		let results: ReturnType<typeof install>
		try {
			results = install(harness, opts.dir, opts.pin)
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err))
		}
		emit(formatOf(opts), {
			toon: toonList(
				'hooks',
				results,
				[
					{ key: 'event', get: (r) => r.event },
					{ key: 'status', get: (r) => r.status },
					{ key: 'file', get: (r) => r.file },
				],
				`harness ${harness}, ${results.length} hooks${
					permissionRule
						? `, permission rule ${permissionRule}, force-close rule ${forceCloseRule}, mail environment ${mailEnvironment}`
						: ''
				}`,
			),
			json: { harness, hooks: results, ...(permissionRule && { permissionRule, forceCloseRule, mailEnvironment }) },
		})
		if (permissionRule === 'missing') nextStep(ALLOW_CLI_HINT)
		const hasStandingOwner = listAgents(ctx.store).some((a) => a.kind === 'standing')
		if (!hasStandingOwner) {
			nextStep('cyberlegion unit register --standing --handle <name> to mint the durable owner inbox')
			nextStep('cyberlegion attach to bind this pane as the owner live presence')
		}
	})

// -------------------------------------------------------------------------------------------
// hot-path top-level aliases
// -------------------------------------------------------------------------------------------
defineSpawn(program.command('spawn'))
defineSend(program.command('send'))
withGlobals(program.command('inbox'))
	.description('list your mail (alias of `mail inbox`)')
	.option('--unread', 'only un-acked mail')
	.option('--from <id>', 'filter by sender')
	.option('--thread <id>', 'filter to messages carrying this thread id')
	.action(runInbox)
syncsUnits(withGlobals(program.command('who')))
	.description('list the addressable units (alias of `unit who`)')
	.option('--all', 'include exited units')
	.option(
		'--reconcile',
		'live-probe the current mux: cull dead-pane records and adopt unbound harness-bearing panes before listing',
	)
	.option(
		'--same-server',
		"only units whose pane is on the caller's multiplexer server (its herdr session or tmux server)",
	)
	.action(runWho)

// -------------------------------------------------------------------------------------------
// bare invocation — content-first compact status (AXI #8): this session's own identity, its
// unread count, and how many units are live. Exit 0, never help+error. Works unregistered.
// -------------------------------------------------------------------------------------------
withGlobals(program).action((opts: GlobalOpts) => {
	const ctx = ctxOf(opts)
	touch(ctx)
	const id = resolveSelfId(ctx)
	const rec = id ? loadAgent(ctx.store, id) : undefined
	const unread = id ? inbox({ store: ctx.store }, { meId: id, unread: true }).length : 0
	const units = listAgents(ctx.store).filter((a) => a.status !== 'exited').length
	emit(formatOf(opts), {
		toon: toonObject({ self: rec?.handle ?? id ?? '-', harness: rec?.harness ?? '-', unread, units }),
		json: { self: rec ? { id: rec.id, handle: rec.handle, harness: rec.harness } : null, unread, units },
	})
	if (!id) nextStep('cyberlegion unit register to join')
	else if (unread > 0) nextStep('cyberlegion mail inbox --unread')
})

/**
 * Run the CLI. Exported rather than executed at module scope so the command bodies are reachable
 * from a test: with a bare `program.parseAsync(process.argv)` here, importing this module ran the
 * whole CLI, so every `.action()` body — and every option wire inside it — was unreachable, and a
 * flag that stopped being forwarded changed real behavior with the suite green.
 *
 * `bin/cyberlegion.mjs` calls this; nothing else should.
 */
export async function runCli(argv: string[] = process.argv): Promise<void> {
	try {
		await program.parseAsync(argv)
	} catch (err: unknown) {
		console.error(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
		process.exit(1)
	}
}
