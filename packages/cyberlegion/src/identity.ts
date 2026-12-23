import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { detectHarness as agentkitDetectHarness } from 'cyber-agentkit'
import {
	currentPane,
	type Exec,
	herdrMuxAdapter,
	type LivePane,
	nodeExec,
	probeMultiplexer,
	tmuxMuxAdapter,
} from 'cyber-mux'
import { resolvePrimaryRoot } from 'cyber-mux/worktree'
import { normalizeMuxEnv } from './mux-env.ts'
import { sanitizePane } from './paths.ts'
import type { AgentRecord, Harness, StandingHome, Store } from './store/store.ts'
import { asyncExec, libraryLeases } from './worktree-lease.ts'

// The cyber-mux package now owns the synchronous command-runner seam; re-exported under the same
// names (`Exec`/`realExec`) so this public façade is unchanged for every existing consumer.
export type { Exec } from 'cyber-mux'
export type { AgentRecord, Harness } from './store/store.ts'
export const realExec = nodeExec

/** The two backends `unit/registry`'s `AgentRecord.pane` can carry a locator under — narrower than
 * cyber-mux's own `PaneMux` (which also spans wezterm/zellij). Never widened here (mux.feature: "a
 * detected backend a unit record cannot carry is refused before opening anything") — the store's own
 * `pane.mux` type is the enforcement, this is just its local name. */
type StorablePaneMux = 'tmux' | 'herdr'

/** `currentPane`, narrowed to a backend the registry can actually store a locator under. A caller
 * inside a pane-carrying-but-unstorable multiplexer (wezterm/zellij) is simply unpaned here — it can
 * still resolve an identity via the `$CYBERLEGION_AGENT_ID` env fallback, it just cannot bind a pane
 * locator to it. */
function storablePane(env: NodeJS.ProcessEnv): { mux: StorablePaneMux; pane: string } | undefined {
	const cur = currentPane(normalizeMuxEnv(env))
	return cur && (cur.mux === 'tmux' || cur.mux === 'herdr') ? { mux: cur.mux, pane: cur.pane } : undefined
}

/** The calling session's storable pane, resolved the way `register` resolves it: herdr's answer
 * when herdr gives a trustworthy one, `$HERDR_PANE_ID` otherwise (#154, #268). */
export function callingStorablePane(ctx: IdContext): SelfPane<StorablePaneMux> | undefined {
	return selfPane(storablePane(ctx.env ?? process.env), ctx.exec ?? realExec)
}

/**
 * This session's own pane as the multiplexer sees it now. The env names the pane the shell was
 * launched in, and for herdr that goes stale: herdr gives a pane a new id when it moves to another
 * tab or workspace, while the shell keeps its launch-time `$HERDR_PANE_ID`, and herdr ids recur on a
 * hub, so the stale id can be another unit's pane (#154). herdr's `pane current` resolves the
 * calling pane itself, so its answer wins on a herdr that answers it truly (0.8.2 on). When herdr
 * gives no answer, or an older herdr disagrees with the env, the env id stands. tmux pane
 * ids last as long as the pane, so tmux needs no second opinion.
 */
function selfPane<M extends string>(cur: { mux: M; pane: string } | undefined, exec: Exec): SelfPane<M> | undefined {
	if (cur?.mux !== 'herdr') return cur
	const live = herdrCallingPane(exec)
	if (!live) return cur
	// An answer that agrees with the env needs no version check, so the common case costs one call.
	if (live.pane === cur.pane) return { ...cur, ...liveFacts(live) }
	if (!herdrReportsCallingPane(exec)) return cur
	return { ...cur, pane: live.pane, ...liveFacts(live) }
}

function liveFacts(live: HerdrPaneAnswer): { terminal?: string; conversation?: string } {
	return {
		...(live.terminal ? { terminal: live.terminal } : {}),
		...(live.conversation ? { conversation: live.conversation } : {}),
	}
}

/** A calling pane, with the herdr terminal id behind it and the harness conversation herdr resumes it
 * with (`agent_session`), when herdr's own answer named them. Both are set only from an answer that is
 * trusted to be the calling pane, so they are never another pane's. */
type SelfPane<M extends string> = { mux: M; pane: string; terminal?: string; conversation?: string }

/** herdr 0.8.2 fixed `pane current` to answer the calling pane; before it, the command answered
 * another client's focused pane (herdr #2297), which would misattribute exactly as a stale env id
 * does. A version that cannot be read is treated as too old. */
function herdrReportsCallingPane(exec: Exec): boolean {
	const m = exec('herdr', ['--version'])?.match(/(\d+)\.(\d+)\.(\d+)/)
	if (!m) return false
	const [major, minor, patch] = m.slice(1).map(Number) as [number, number, number]
	return major > 0 || minor > 8 || (minor === 8 && patch >= 2)
}

type HerdrPaneAnswer = { pane: string; terminal?: string; conversation?: string }

function herdrCallingPane(exec: Exec): HerdrPaneAnswer | undefined {
	return herdrPaneAnswer(exec('herdr', ['pane', 'current']))
}

/** Parse a herdr `pane current` / `pane get` answer into its pane id, terminal id, and the agent
 * session id herdr resumes the pane with (`agent_session.value`, #242). */
function herdrPaneAnswer(out: string | null): HerdrPaneAnswer | undefined {
	if (!out) return undefined
	try {
		const pane = JSON.parse(out)?.result?.pane
		const id = pane?.pane_id
		if (typeof id !== 'string' || !id) return undefined
		const terminal = pane.terminal_id
		const conversation = pane.agent_session?.value
		return {
			pane: id,
			...(typeof terminal === 'string' && terminal ? { terminal } : {}),
			...(typeof conversation === 'string' && conversation ? { conversation } : {}),
		}
	} catch {
		return undefined
	}
}

/**
 * The herdr terminal id behind a pane id — what a unit's herdr pane record keys on besides the pane
 * id. herdr gives a pane a new id when it moves to another workspace and keeps its terminal id
 * (#272; herdr 0.9.5: `pane move wRD:p2 --tab wRE:t1` answered `wRE:p2` on the same `terminal_id`).
 * Undefined when herdr does not answer or reports no terminal id.
 */
function herdrTerminalOf(exec: Exec, paneId: string): string | undefined {
	return herdrPaneAnswer(exec('herdr', ['pane', 'get', paneId]))?.terminal
}

/** The pane locator for a pane a spawn or restart just opened: tagged with its multiplexer so the
 * unit's own `prune` runs the right liveness check, for herdr carrying the terminal id a move
 * keeps, and naming the server it opened on — the opener's own, since the multiplexer CLI addresses
 * the server the opener's env names (#241). `null` for a backend a record cannot carry. */
export function openedPaneLocator(exec: Exec, mux: string, id: string, env: NodeJS.ProcessEnv): AgentRecord['pane'] {
	if (mux === 'tmux') return { mux, id, ...muxScope(exec, env, mux, id) }
	if (mux !== 'herdr') return null
	const terminal = herdrTerminalOf(exec, id)
	return { mux, id, ...(terminal ? { terminal } : {}), ...muxScope(exec, env, mux, id) }
}

/** The multiplexer server a caller with this env reaches: the herdr socket, or the tmux socket (the
 * first field of `$TMUX`). Undefined when the env names none. */
function serverOf(env: NodeJS.ProcessEnv, mux: StorablePaneMux): string | undefined {
	if (mux === 'herdr') return env.HERDR_SOCKET_PATH || undefined
	return env.TMUX?.split(',')[0] || undefined
}

/**
 * The server a pane reached from this env lives on, and its session name there (#241): for herdr the
 * session whose socket is that server (`herdr session list --json`), for tmux the session holding the
 * pane. Each is left out when it cannot be read.
 */
export function muxScope(
	exec: Exec,
	env: NodeJS.ProcessEnv,
	mux: StorablePaneMux,
	paneId: string,
): { server?: string; session?: string } {
	const server = serverOf(env, mux)
	const session =
		mux === 'tmux'
			? exec('tmux', ['display-message', '-p', '-t', paneId, '#{session_name}']) || undefined
			: server
				? herdrSessionAt(exec, server)
				: undefined
	return { ...(server ? { server } : {}), ...(session ? { session } : {}) }
}

/** The name of the herdr session whose socket is `server`, when herdr lists one. */
function herdrSessionAt(exec: Exec, server: string): string | undefined {
	const out = exec('herdr', ['session', 'list', '--json'])
	if (!out) return undefined
	try {
		const sessions = JSON.parse(out)?.sessions
		if (!Array.isArray(sessions)) return undefined
		const name = sessions.find((s) => s?.socket_path === server)?.name
		return typeof name === 'string' && name ? name : undefined
	} catch {
		return undefined
	}
}

/**
 * A filter for the units whose pane is on the caller's multiplexer server (`unit who --same-server`,
 * #241). A unit on another server, on the other multiplexer, with no pane, or whose record names no
 * server is left out: a sweep must never act on a unit it cannot place in its own server. Throws for
 * a caller in no tmux or herdr pane, or whose env names no server.
 */
export function onCallerServer(ctx: IdContext): (rec: AgentRecord) => boolean {
	const cur = storablePane(ctx.env ?? process.env)
	if (!cur) throw new Error('--same-server needs to run inside a tmux or herdr pane')
	const server = serverOf(ctx.env ?? process.env, cur.mux)
	if (!server) throw new Error(`--same-server cannot tell which ${cur.mux} server this pane is on`)
	return (rec) => rec.pane?.mux === cur.mux && rec.pane.server === server
}

/** A live herdr terminal: the pane id it has now, and the agent session herdr resumes it with. */
type HerdrTerminal = { pane: string; conversation?: string }

/** One pane of `herdr pane list`, as far as cyberlegion reads it. `agentStatus` is herdr's own
 * `agent_status` for the pane, verbatim; absent when herdr reports none. */
export interface HerdrPane {
	pane: string
	terminal: string
	conversation?: string
	agentStatus?: string
}

/** herdr's live panes, from one `herdr pane list`. Empty when herdr gives no list, which says nothing
 * about any pane. */
export function herdrPanes(exec: Exec): HerdrPane[] {
	const out = exec('herdr', ['pane', 'list'])
	if (!out) return []
	try {
		const panes = JSON.parse(out)?.result?.panes
		if (!Array.isArray(panes)) return []
		const listed: HerdrPane[] = []
		for (const p of panes) {
			if (typeof p?.terminal_id !== 'string' || typeof p?.pane_id !== 'string') continue
			const conversation = p.agent_session?.value
			listed.push({
				pane: p.pane_id,
				terminal: p.terminal_id,
				...(typeof conversation === 'string' && conversation ? { conversation } : {}),
				...(typeof p.agent_status === 'string' ? { agentStatus: p.agent_status } : {}),
			})
		}
		return listed
	} catch {
		return []
	}
}

/** herdr's live panes keyed by terminal id. Empty when herdr gives no list, which says nothing about
 * any pane. */
function herdrTerminals(exec: Exec): Map<string, HerdrTerminal> {
	const map = new Map<string, HerdrTerminal>()
	for (const p of herdrPanes(exec)) {
		map.set(p.terminal, { pane: p.pane, ...(p.conversation ? { conversation: p.conversation } : {}) })
	}
	return map
}

/**
 * Where a herdr record that carries its terminal id lives now: the pane id herdr lists for that
 * terminal (`{ id }`), `'gone'` when herdr answered with a list that lacks the terminal, or
 * `undefined` when herdr gave no list. Not called for a record without a terminal id, which keeps
 * being judged by its pane id.
 */
export function locateTerminal(
	exec: Exec,
	terminal: string,
	cache: TerminalCache = {},
): { id: string } | 'gone' | undefined {
	cache.terminals ??= herdrTerminals(exec)
	if (cache.terminals.size === 0) return undefined
	const live = cache.terminals.get(terminal)
	return live ? { id: live.pane } : 'gone'
}

/** One `herdr pane list` read, shared by every record a pass judges. */
type TerminalCache = { terminals?: Map<string, HerdrTerminal> }

/**
 * Fill in the conversation of every live herdr unit that has none from the agent session herdr
 * reports for its terminal (#242) — the id herdr resumes the pane with, so a unit in an environment
 * where its SessionStart hook cannot run still has a findable transcript. One `herdr pane list` read
 * covers every unit, and none when no unit lacks one. A unit is matched by its terminal id only, never
 * its pane id, which herdr hands out again; one whose record names a server other than the caller's is
 * skipped, since the list is the caller's server's. A conversation a unit already carries is kept.
 * Best-effort: a caller outside a herdr pane, or a herdr that gives no list, changes nothing.
 */
export function fillConversations(ctx: IdContext): void {
	const env = ctx.env ?? process.env
	if (storablePane(env)?.mux !== 'herdr') return
	const server = serverOf(env, 'herdr')
	const wanting = listAgents(ctx.store).filter(
		(a) =>
			!a.conversation &&
			!isSessionIndependent(a) &&
			a.status !== 'exited' &&
			a.pane?.mux === 'herdr' &&
			!!a.pane.terminal &&
			(!a.pane.server || a.pane.server === server),
	)
	if (wanting.length === 0) return
	const terminals = herdrTerminals(ctx.exec ?? realExec)
	for (const rec of wanting) {
		const conversation = terminals.get(rec.pane?.terminal as string)?.conversation
		if (!conversation) continue
		rec.conversation = conversation
		saveAgent(ctx.store, rec)
	}
}

/** Point a record whose herdr pane moved at the pane id it has now, moving its pane pointer with it.
 * The old pointer is dropped only while it still names this record, since herdr hands old ids out
 * again. */
function followMove(ctx: IdContext, rec: AgentRecord, id: string): void {
	const pane = rec.pane
	if (!pane || pane.id === id) return
	if (ctx.store.resolvePaneId(pane.id) === rec.id) ctx.store.removePaneIndex(pane.id)
	rec.pane = { ...pane, id }
	saveAgent(ctx.store, rec)
	ctx.store.putPaneIndex(id, rec.id)
}

export interface IdContext {
	store: Store
	env?: NodeJS.ProcessEnv
	exec?: Exec
	now?: () => number
	/** The argv that re-invokes this very CLI — node, its loader flags, and the entry script
	 * (`selfInvocation`). `unit spawn` puts a `cyberlegion` shim over it on the new session's PATH,
	 * so a unit reports through the install that spawned it. Absent, spawn writes no shim. */
	self?: string[]
	/** Test override for whether the `grok` executable resolves on PATH. Absent, an injected `exec`
	 * is treated as the git/mux seam (grok does not resolve); the CLI, with no injected exec, probes
	 * with `which grok`. */
	grokResolves?: boolean
}

/** Whether the `grok` executable resolves on PATH — the switch that makes grok a harness and
 * cursor its deprecated alias. An injected `exec` is the git/mux seam, not PATH: tests set
 * `grokResolves`, and the CLI (no injected exec) probes with `which`. */
export function grokExecutableResolves(ctx: Pick<IdContext, 'exec' | 'grokResolves'>): boolean {
	if (ctx.grokResolves !== undefined) return ctx.grokResolves
	if (ctx.exec) return false
	return Boolean(realExec('which', ['grok'])?.trim())
}

/** The harness names this machine accepts, in the order error messages name them. */
export function allowedHarnessNames(grok: boolean, sep = ' | '): string {
	return grok ? `claude${sep}cursor${sep}grok${sep}codex` : `claude${sep}cursor${sep}codex`
}

export type HarnessDetection = { harness: Harness; cursorAlias: boolean }

/** Map an explicit harness name: grok is unrecognized until its executable resolves, and cursor
 * becomes the grok alias when it does. */
export function resolveHarnessName(name: string, grok: boolean): HarnessDetection {
	if (name === 'claude' || name === 'codex') return { harness: name, cursorAlias: false }
	if (name === 'grok') {
		if (!grok) throw new Error(`unknown --harness "${name}" (expected ${allowedHarnessNames(false)})`)
		return { harness: 'grok', cursorAlias: false }
	}
	if (name === 'cursor')
		return grok ? { harness: 'grok', cursorAlias: true } : { harness: 'cursor', cursorAlias: false }
	throw new Error(`unknown --harness "${name}" (expected ${allowedHarnessNames(grok)})`)
}

const nowIso = (ctx: IdContext) => new Date(ctx.now?.() ?? Date.now()).toISOString()

export function randomId(): string {
	return randomBytes(8).toString('hex')
}

export function loadAgent(store: Store, id: string): AgentRecord | undefined {
	return store.getAgent(id)
}

export function saveAgent(store: Store, rec: AgentRecord): void {
	store.putAgent(rec)
}

export function listAgents(store: Store): AgentRecord[] {
	return store.listAgents()
}

/** Whether the env carries the Grok Build session signal, as cyber-agentkit's `detectHarness` reads it
 * (`GROK_AGENT=1`). Any other `GROK*` key, such as an exported `GROK_BUILD_API_KEY`, is not a signal. */
function grokBuildSession(env: NodeJS.ProcessEnv): boolean {
	return agentkitDetectHarness({ env }).candidates.includes('grok')
}

/** Detect the harness: explicit wins, then env probes, then the tmux pane command. Writes nothing;
 * the returned `cursorAlias` is for the caller to speak. */
export function detectHarnessResult(explicit: string | undefined, ctx: IdContext): HarnessDetection | undefined {
	const grok = grokExecutableResolves(ctx)
	if (explicit) return resolveHarnessName(explicit, grok)
	const env = ctx.env ?? process.env
	if (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT) return { harness: 'claude', cursorAlias: false }
	if (grok && grokBuildSession(env)) return { harness: 'grok', cursorAlias: false }
	if (Object.keys(env).some((k) => k.startsWith('CURSOR'))) {
		return grok ? { harness: 'grok', cursorAlias: true } : { harness: 'cursor', cursorAlias: false }
	}
	if (Object.keys(env).some((k) => k.startsWith('CODEX'))) return { harness: 'codex', cursorAlias: false }
	const pane = env.TMUX_PANE
	if (pane) {
		const cmd = (ctx.exec ?? realExec)('tmux', ['display-message', '-p', '-t', pane, '#{pane_current_command}'])
		return fromPaneCommand(cmd, grok)
	}
	return undefined
}

/** Detect the harness to store — the alias flag is on `detectHarnessResult`. */
export function detectHarness(explicit: string | undefined, ctx: IdContext): Harness | undefined {
	return detectHarnessResult(explicit, ctx)?.harness
}

function paneCommandName(cmd: string): string {
	return (
		cmd
			.trim()
			.split(/[\s/\\]/)
			.filter(Boolean)
			.pop() ?? ''
	)
}

/** Map a pane's running command (or a herdr `agent` string) the same way detection does. */
function fromPaneCommand(cmd: string | null | undefined, grok: boolean): HarnessDetection | undefined {
	if (!cmd) return undefined
	const name = paneCommandName(cmd)
	if (name === 'cursor-agent' || name.includes('cursor-agent')) {
		return grok ? { harness: 'grok', cursorAlias: true } : { harness: 'cursor', cursorAlias: false }
	}
	if (name === 'grok') return grok ? { harness: 'grok', cursorAlias: false } : undefined
	if (name === 'agent') {
		return grok ? { harness: 'grok', cursorAlias: false } : { harness: 'cursor', cursorAlias: false }
	}
	if (name.includes('cursor')) {
		return grok ? { harness: 'grok', cursorAlias: true } : { harness: 'cursor', cursorAlias: false }
	}
	if (name.includes('codex')) return { harness: 'codex', cursorAlias: false }
	if (name.includes('claude')) return { harness: 'claude', cursorAlias: false }
	return undefined
}

/**
 * Recover the calling agent's own id, mux-agnostically. Inside any multiplexer pane (tmux or herdr)
 * the pane index is authoritative — a pane with no pane entry is simply unregistered and must NOT
 * adopt `$CYBERLEGION_AGENT_ID` (that env fallback applies ONLY when the session is in no
 * multiplexer pane at all). There is no shared bare "self" file — self-id is always pane-keyed or
 * explicit via the env var.
 */
export function resolveSelfId(ctx: IdContext, opts: { conversation?: string } = {}): string | undefined {
	return resolveSelf(ctx, opts).id
}

/** The caller's resolved identity: its id, the pane it is in, the harness conversation it is in, and
 * whether the id was found by that conversation rather than by the pane. */
type ResolvedSelf = {
	id: string | undefined
	cur: SelfPane<string> | undefined
	conversation: string | undefined
	byConversation: boolean
}

function resolveSelf(ctx: IdContext, opts: { conversation?: string } = {}): ResolvedSelf {
	const env = ctx.env ?? process.env
	const cur = selfPane(currentPane(normalizeMuxEnv(env)), ctx.exec ?? realExec)
	if (!cur) return { id: env.CYBERLEGION_AGENT_ID || undefined, cur, conversation: undefined, byConversation: false }
	const conversation = opts.conversation || callerConversation(env, cur)
	const byPane = selfIdAt(ctx.store, ctx.exec ?? realExec, cur)
	if (!conversation) return { id: byPane, cur, conversation, byConversation: false }
	const paneRec = byPane ? loadAgent(ctx.store, byPane) : undefined
	if (paneRec?.conversation === conversation) return { id: byPane, cur, conversation, byConversation: false }
	const holder = conversationHolder(ctx.store, conversation)
	if (holder) return { id: holder.id, cur, conversation, byConversation: holder.id !== byPane }
	return { id: byPane, cur, conversation, byConversation: false }
}

/** The harness conversation the calling session is in, when the harness or herdr names it. */
export function callingConversation(ctx: IdContext): string | undefined {
	return resolveSelf(ctx).conversation
}

/**
 * The harness conversation the caller is in: the harness's own word for it (`$CLAUDE_CODE_SESSION_ID`)
 * first, else the agent session herdr reports for the calling pane. It survives a device shutdown and
 * a herdr resume, which hand out new terminal ids and may hand out new pane ids (#284).
 */
function callerConversation(env: NodeJS.ProcessEnv, cur: SelfPane<string>): string | undefined {
	return env.CLAUDE_CODE_SESSION_ID || cur.conversation || undefined
}

/** The unit that carries this conversation — the most recently seen one, if a duplicate minted before
 * the conversation was recorded carries it too. Standing and service records have no session. */
function conversationHolder(store: Store, conversation: string): AgentRecord | undefined {
	let best: AgentRecord | undefined
	for (const a of listAgents(store)) {
		if (a.conversation !== conversation || isSessionIndependent(a)) continue
		if (!best || a.lastSeen > best.lastSeen) best = a
	}
	return best
}

/**
 * The unit a pane belongs to. The pane pointer answers first. When herdr named the calling pane's
 * terminal, a pointer whose record carries a different terminal is stale (the id was handed to
 * this pane after the unit's own pane moved away), and a missing pointer may mean this pane moved:
 * either way the record bearing this terminal is the caller (#272). A record without a terminal id
 * is trusted by its pointer as before.
 *
 * A pointer whose record's terminal herdr lists nowhere is not a move: a moved pane keeps its terminal
 * live under another pane id. It is a resume, which keeps the pane id and hands it a new terminal, so
 * the pointer's unit is the caller and `touch` records the new terminal (#284). A herdr that gives no
 * pane list cannot tell a resume from a move, and the pointer stays untrusted.
 */
function selfIdAt(store: Store, exec: Exec, cur: SelfPane<string>): string | undefined {
	const indexed = store.resolvePaneId(cur.pane)
	if (!cur.terminal) return indexed
	const terminal = indexed ? loadAgent(store, indexed)?.pane?.terminal : undefined
	if (indexed && (!terminal || terminal === cur.terminal)) return indexed
	const bearer = listAgents(store).find((a) => a.pane?.mux === 'herdr' && a.pane.terminal === cur.terminal)?.id
	if (bearer) return bearer
	if (indexed && terminal && locateTerminal(exec, terminal) === 'gone') return indexed
	return undefined
}

export interface RegisterInput {
	handle?: string
	harness?: string
}

/** Register (or idempotently refresh) this session's identity. */
export function register(ctx: IdContext, input: RegisterInput): AgentRecord {
	return registerSelf(ctx, input).rec
}

/**
 * `register`, also saying whether it minted a new unit. A session already registered — found by its
 * pane, or by its harness conversation after a resume moved it to a pane the unit does not know
 * (#284) — refreshes that unit and moves its pane pointer here; only a session nothing identifies
 * mints one.
 */
export function registerSelf(
	ctx: IdContext,
	input: RegisterInput,
): { rec: AgentRecord; minted: boolean; cursorAlias: boolean } {
	ctx.store.ensureMarker()
	const env = ctx.env ?? process.env
	const detected = detectHarnessResult(input.harness, ctx)
	if (!detected) {
		throw new Error(
			`could not detect harness — pass --harness ${allowedHarnessNames(grokExecutableResolves(ctx), '|')}`,
		)
	}
	const { harness, cursorAlias } = detected
	const self = resolveSelf(ctx)
	const existingId = self.id
	const existing = existingId ? loadAgent(ctx.store, existingId) : undefined
	// A caller-provided self id ($CYBERLEGION_AGENT_ID / pane index) IS this agent's id — honor it;
	// only mint a fresh id when nothing self-identifies (a fresh tmux pane).
	const id = existing?.id ?? existingId ?? randomId()
	const ts = nowIso(ctx)
	const exec = ctx.exec ?? realExec
	const cur = selfPane(storablePane(env), exec)
	const conversation = self.conversation ?? existing?.conversation

	const rec: AgentRecord = {
		id,
		handle: input.handle ?? existing?.handle ?? id.slice(0, 6),
		harness,
		cwd: process.cwd(),
		...checkoutFor(ctx.store, exec, id, existing),
		pane: cur ? paneLocator(cur, exec, env) : null,
		status: 'active',
		createdAt: existing?.createdAt ?? ts,
		lastSeen: ts,
		...(existing?.brief ? { brief: existing.brief } : {}),
		...(existing?.spawnedBy ? { spawnedBy: existing.spawnedBy } : {}),
		...(conversation ? { conversation } : {}),
	}
	saveAgent(ctx.store, rec)
	const oldPane = existing?.pane?.id
	if (oldPane && oldPane !== cur?.pane && ctx.store.resolvePaneId(oldPane) === id) ctx.store.removePaneIndex(oldPane)
	if (cur) ctx.store.putPaneIndex(cur.pane, id)
	return { rec, minted: !existingId, cursorAlias }
}

/** Build the record's pane locator. `window` is tmux-only; `server` and `session` name where the
 * pane lives for either multiplexer (#241). */
function paneLocator(
	cur: SelfPane<StorablePaneMux>,
	exec: Exec,
	env: NodeJS.ProcessEnv,
): NonNullable<AgentRecord['pane']> {
	if (cur.mux === 'tmux') {
		const window = exec('tmux', ['display-message', '-p', '-t', cur.pane, '#{window_id}']) || undefined
		return { mux: 'tmux', id: cur.pane, ...(window ? { window } : {}), ...muxScope(exec, env, cur.mux, cur.pane) }
	}
	return {
		mux: cur.mux,
		id: cur.pane,
		...(cur.terminal ? { terminal: cur.terminal } : {}),
		...muxScope(exec, env, cur.mux, cur.pane),
	}
}

/** Derive a standing record's stable id from its handle — same slug rule as `sanitizePane`, prefixed
 * so it reads distinct from a random 16-hex session id or a pane pointer. */
export function standingId(handle: string): string {
	return `standing-${sanitizePane(handle)}`
}

export interface RegisterStandingInput {
	handle: string
	/** `undefined` keeps the record's home, `null` drops it, a value replaces it — already validated
	 * (`standing-home.ts`), since nothing here may throw after deciding to write. */
	home?: StandingHome | null
}

/**
 * Mint (or idempotently refresh) a standing identity: a session-independent, prune-exempt owner
 * inbox keyed by handle, with no pane/tmux/harness. A SIBLING of `register`, not an overload — it
 * skips all pane/tmux machinery and harness auto-detection entirely.
 */
export function registerStanding(ctx: IdContext, input: RegisterStandingInput): AgentRecord {
	ctx.store.ensureMarker()
	const id = standingId(input.handle)
	// Under the presence lock: the refresh carries the bound presence over, so it is a load-mutate-save
	// of the same field `claimPresence` and the delivery doorbell's spawn rebind write. Unlocked, a
	// refresh racing a claim would write back the stale pointer it read.
	return ctx.store.withLock(`presence:${id}`, () => writeStanding(ctx, id, input))
}

function writeStanding(ctx: IdContext, id: string, input: RegisterStandingInput): AgentRecord {
	const existing = loadAgent(ctx.store, id)
	const ts = nowIso(ctx)
	const rec: AgentRecord = {
		id,
		handle: input.handle,
		kind: 'standing',
		pane: null,
		harness: undefined,
		cwd: process.cwd(),
		status: 'active',
		createdAt: existing?.createdAt ?? ts,
		lastSeen: ts,
	}
	// A refresh is not a reconfiguration: the bound presence, and the home unless this registration
	// names one, carry over.
	if (existing?.presence !== undefined) rec.presence = existing.presence
	const home = input.home === undefined ? existing?.home : (input.home ?? undefined)
	if (home) rec.home = home
	saveAgent(ctx.store, rec)
	return rec
}

type Checkout = { root: string; branch?: string; primaryRoot?: string }

/** The checkout `dir` (else the cwd) sits in: its root, its branch, and the repository's primary
 * checkout — the same `primaryRoot` spawn records, so a lookup by repository finds a unit in a linked
 * worktree by the repository's name rather than the worktree folder's. */
function gitWorktree(exec: Exec, dir?: string): Checkout | null {
	const git: Exec = dir === undefined ? exec : (cmd, args) => exec(cmd, cmd === 'git' ? ['-C', dir, ...args] : args)
	const root = git('git', ['rev-parse', '--show-toplevel'])
	if (!root) return null
	const branch = git('git', ['rev-parse', '--abbrev-ref', 'HEAD']) ?? undefined
	const primaryRoot = primaryRootHere(git)
	return { root, ...(branch !== undefined ? { branch } : {}), ...(primaryRoot !== undefined ? { primaryRoot } : {}) }
}

/** The id of the unit, other than `self`, whose record owns the worktree at `root`. */
function ownerOf(store: Store, root: string, self?: string): string | undefined {
	const at = resolve(root)
	return listAgents(store).find((a) => a.id !== self && a.worktree?.root && resolve(a.worktree.root) === at)?.id
}

/** `checkout` as a shared reference, naming the unit that owns it when one does. */
function asShared(store: Store, checkout: Checkout, self?: string): NonNullable<AgentRecord['sharedWorktree']> {
	const owner = ownerOf(store, checkout.root, self)
	return { ...checkout, ...(owner ? { owner } : {}) }
}

/** The checkout a `--cwd` spawn opens into, as a shared reference — spawn created none, so the unit
 * owns none, whoever does. `undefined` when `dir` is in no git checkout. */
export function sharedCheckoutAt(store: Store, exec: Exec, dir: string): AgentRecord['sharedWorktree'] {
	const checkout = gitWorktree(exec, dir)
	return checkout ? asShared(store, checkout) : undefined
}

/**
 * Which checkout a registering session owns and which it only shares. An existing owned worktree is
 * kept. Otherwise the cwd's checkout is the session's own — unless another unit's record owns it, or
 * this unit already records it as shared (a `--cwd` spawn): then it is a shared reference, and the
 * session owns none, so its close can never remove another unit's worktree or release its lease.
 */
function checkoutFor(
	store: Store,
	exec: Exec,
	id: string,
	existing: AgentRecord | undefined,
): Pick<AgentRecord, 'worktree' | 'sharedWorktree'> {
	const kept = existing?.sharedWorktree ? { sharedWorktree: existing.sharedWorktree } : {}
	if (existing?.worktree) return { worktree: keptWorktree(existing.worktree, exec), ...kept }
	const here = gitWorktree(exec)
	if (!here) return { worktree: null, ...kept }
	if (existing?.sharedWorktree || ownerOf(store, here.root, id)) {
		return { worktree: null, sharedWorktree: asShared(store, here, id) }
	}
	return { worktree: here }
}

function primaryRootHere(exec: Exec): string | undefined {
	try {
		return resolvePrimaryRoot(exec)
	} catch {
		return undefined
	}
}

/** Keep an existing record's worktree — it may carry spawn's lease — but fill in the primary root a
 * record written before register recorded one lacks, when it is still the same checkout. */
function keptWorktree(existing: AgentRecord['worktree'], exec: Exec): AgentRecord['worktree'] {
	if (!existing || existing.primaryRoot !== undefined) return existing
	const here = gitWorktree(exec)
	if (here?.root !== existing.root || here.primaryRoot === undefined) return existing
	return { ...existing, primaryRoot: here.primaryRoot }
}

/** Pick the one live record a handle names. A standing record wins over the rest — an owner report
 * must land in the durable standing inbox, not a dying session's. Otherwise two or more matches are
 * ambiguous (two same-named repos give their service endpoints the same handle), and silently taking
 * the first could deliver to the wrong one, so fail loud naming the ids, as `resolveOwnerMailbox` does. */
function pickLive(ref: string, live: AgentRecord[]): AgentRecord | undefined {
	const standing = live.find((a) => a.kind === 'standing')
	if (standing) return standing
	if (live.length > 1) {
		throw new Error(`"${ref}" names ${live.length} units — pass an id (${live.map((a) => a.id).join(', ')})`)
	}
	return live[0]
}

/** Split a handle's matches into live and exited. An exited unit's pane is gone and its inbox has
 * no reader, so a *name* must never resolve to one — a handle is reusable across units, and the
 * dead holders of it outnumber the live one over time. Standing records never exit. An explicit id
 * still resolves either way: naming a unit outright is a deliberate choice, unlike reaching for a
 * handle and silently landing on a corpse. */
function matchHandle(agents: AgentRecord[], handle: string): { live: AgentRecord[]; exited: AgentRecord[] } {
	const matched = agents.filter((a) => a.handle === handle)
	return {
		live: matched.filter((a) => a.status !== 'exited'),
		exited: matched.filter((a) => a.status === 'exited'),
	}
}

/** Fail loudly when a handle names only the dead — never fall through to a corpse. */
function unaddressable(ref: string, exited: AgentRecord[], tried: string): Error {
	if (exited.length > 0) {
		const dead = exited.map((a) => `${a.id.slice(0, 6)}${a.pane ? ` (${a.pane.id})` : ''}`).join(', ')
		return new Error(
			`"${ref}" matches only exited unit(s) — ${dead} — which have no reader. ` +
				`Address a live unit ('cyberlegion unit who'), or run 'cyberlegion unit register --standing --handle ${ref}' for a durable inbox.`,
		)
	}
	return new Error(`no agent addressable as "${ref}" (tried ${tried})`)
}

/** Resolve a handle to its standing owner record's id — never falls back to a live session agent
 * sharing that handle, so `--owner` can never be pointed at a session's inbox by mistake. */
function resolveStandingOwner(store: Store, handle: string): string {
	const match = listAgents(store).find((a) => a.handle === handle && a.kind === 'standing')
	if (!match) {
		throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`)
	}
	return match.id
}

/**
 * Resolve an `--owner` mailbox reference: a standing owner by handle, or a service endpoint by id or
 * by its handle when exactly one carries it. Never a session's own inbox.
 */
export function resolveOwnerMailbox(store: Store, ref: string): string {
	const byId = loadAgent(store, ref)
	if (byId?.kind === 'service' || byId?.kind === 'standing') return byId.id
	const agents = listAgents(store)
	if (agents.some((a) => a.handle === ref && a.kind === 'standing')) return resolveStandingOwner(store, ref)
	const services = agents.filter((a) => a.handle === ref && a.kind === 'service')
	if (services.length === 1) return (services[0] as AgentRecord).id
	if (services.length > 1) {
		throw new Error(
			`"${ref}" names ${services.length} service endpoints — pass an endpoint id (${services.map((a) => a.id).join(', ')})`,
		)
	}
	return resolveStandingOwner(store, ref)
}

/** Resolve the unit whose mailbox `mail inbox --unit` reads, by id or handle. Unlike a recipient, an
 * exited unit resolves: the caller is deciding about that unit (a sweep asking whether a dead unit left
 * unread mail), not writing to it. A live holder of the handle wins; several exited holders and no live
 * one fail rather than picking one. */
export function resolveUnitMailbox(store: Store, ref: string): AgentRecord {
	const byId = loadAgent(store, ref)
	if (byId) return byId
	const { live, exited } = matchHandle(listAgents(store), ref)
	const byHandle = pickLive(ref, live)
	if (byHandle) return byHandle
	if (exited.length > 1) {
		throw new Error(`"${ref}" names ${exited.length} exited units — pass an id (${exited.map((a) => a.id).join(', ')})`)
	}
	if (exited[0]) return exited[0]
	throw new Error(`no unit addressable as "${ref}" (tried id and handle)`)
}

/**
 * Bind the caller's own unit as a standing owner's presence — the live unit standing in for a
 * durable record that has no session of its own. Order matters: resolve the standing record first
 * (an unknown handle throws via `resolveStandingOwner` — fail-loud, never auto-mints), THEN gate on
 * spawn capability, THEN resolve the caller's own id — so an unknown handle or a caller with no
 * multiplexer never touches the pointer. Last claim wins: a plain overwrite, no merge.
 */
export function claimPresence(ctx: IdContext, handle: string): AgentRecord {
	// Resolve the handle and gate on spawn capability OUTSIDE the lock: both can throw, and a throw
	// must leave the pointer untouched — no reason to hold the lock across work that never writes.
	const standingId = resolveStandingOwner(ctx.store, handle)
	if (!loadAgent(ctx.store, standingId))
		throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`)
	// Gated on spawn capability, not on what kind of agent asks: a caller with no multiplexer has no
	// dispatch mechanism to act on what the mailbox delivers, so it cannot claim — checked BEFORE any
	// write, leaving the pointer untouched. Never introspect whether the caller is a subagent/fork.
	const probe = probeMultiplexer(ctx.exec ?? realExec, normalizeMuxEnv(ctx.env ?? process.env))
	if (probe.mux === 'none') {
		throw new Error('claiming a presence needs a multiplexer to open panes')
	}
	const selfId = resolveSelfId(ctx)
	if (!selfId) {
		throw new Error('no identity in this session — run `cyberlegion unit register` first')
	}
	// The genuine read-modify-write `store/lock.ts` flagged as the sanctioned next adopter: load the
	// standing record, mutate `.presence`, save it back, all under one lock so two concurrent claims
	// can't interleave their reads and each clobber the other's write with a stale copy. The lock
	// makes the TRANSITION atomic; it changes nothing about WHO wins — re-load fresh under the lock
	// (rather than reusing the pre-lock read above, which may already be stale by the time the lock
	// is granted) and simply overwrite `.presence`, so the last claim to acquire the lock still wins,
	// exactly as an unlocked last-write-wins did before.
	return ctx.store.withLock(`presence:${standingId}`, () => {
		const rec = loadAgent(ctx.store, standingId)
		if (!rec)
			throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`)
		rec.presence = selfId
		saveAgent(ctx.store, rec)
		return rec
	})
}

/**
 * Unbind a standing owner's presence. The unknown-handle throw (via `resolveStandingOwner`) wins
 * over this call's own tolerance: `--clear` is forgiving about *nothing being bound* (a no-op, never
 * an error), never about *the owner not existing* — a typo'd handle fails loudly instead of silently
 * reporting a clear it never performed.
 */
export function clearPresence(ctx: IdContext, handle: string): AgentRecord {
	const standingId = resolveStandingOwner(ctx.store, handle)
	if (!loadAgent(ctx.store, standingId))
		throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`)
	// Same lock name as `claimPresence` — a clear racing a claim must serialize too, or the clear
	// could land on top of a load taken before the claim's write and silently resurrect nothing while
	// discarding the claim (or vice versa): whichever of the two acquires the lock second sees the
	// OTHER's write and decides on that, not on a stale pre-lock read.
	return ctx.store.withLock(`presence:${standingId}`, () => {
		const rec = loadAgent(ctx.store, standingId)
		if (!rec)
			throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`)
		if (rec.presence !== undefined) {
			rec.presence = undefined
			saveAgent(ctx.store, rec)
		}
		return rec
	})
}

/**
 * The live-only presence rule, keyed off a standing record the caller ALREADY HOLDS — the pointer
 * records a unit id, and that unit can exit while the standing record it stands in for never does,
 * so a presence whose unit is missing or `status: exited` reads as no presence bound, exactly as if
 * none were ever claimed. Nothing here self-heals the stale pointer; it stays inert until re-claimed
 * via `claimPresence`.
 *
 * Separate from `resolvePresence` because this one is INCAPABLE of throwing: the delivery doorbell
 * must never fail a send that already landed durably, so it cannot resolve the presence through a
 * handle-resolving path that throws when the standing record races away underneath it (a concurrent
 * `unit close`/`decommission` between loading the recipient and reading its presence). It is also
 * strictly cheaper — no O(n) registry scan to re-find a record the caller is holding.
 */
export function presenceOf(store: Store, rec: AgentRecord): AgentRecord | undefined {
	if (!rec.presence) return undefined
	const presenceUnit = loadAgent(store, rec.presence)
	if (!presenceUnit || presenceUnit.status === 'exited') return undefined
	return presenceUnit
}

/**
 * Resolve a standing owner's presence by handle, live-only (`presenceOf`). The handle-keyed front
 * door for the CLI read path: it keeps the fail-loud unknown-handle throw (via `resolveStandingOwner`)
 * so `unit claim <handle> --show` on a typo'd handle errors rather than reporting a definitive `none`
 * for an owner that does not exist.
 */
export function resolvePresence(store: Store, handle: string): AgentRecord | undefined {
	const rec = loadAgent(store, resolveStandingOwner(store, handle))
	if (!rec) return undefined
	return presenceOf(store, rec)
}

/** Resolve a recipient argument (id or handle) to an agent id. A handle resolves to live units
 * only — mail addressed to an exited unit lands in an inbox nobody reads. */
export function resolveRecipient(store: Store, to: string): string {
	if (loadAgent(store, to)) return to
	const { live, exited } = matchHandle(listAgents(store), to)
	const match = pickLive(to, live)
	if (!match) throw unaddressable(to, exited, 'id and handle')
	return match.id
}

/**
 * Resolve a unit reference by id, handle, or its worktree branch (the unit↔CR join key: an
 * `AgentRecord.worktree.branch` equals the SDD `<cr-ref>` it maps to, when spawned for one). Used
 * by verbs that address "the unit working on CR X" as well as "the unit named X".
 */
export function resolveAgent(store: Store, ref: string): AgentRecord {
	const byId = loadAgent(store, ref)
	if (byId) return byId
	const agents = listAgents(store)
	const { live, exited } = matchHandle(agents, ref)
	const byHandle = pickLive(ref, live)
	if (byHandle) return byHandle
	const byBranchAll = agents.filter((a) => a.worktree?.branch === ref)
	const byBranch = byBranchAll.find((a) => a.status !== 'exited')
	if (byBranch) return byBranch
	const dead = [...exited, ...byBranchAll.filter((a) => a.status === 'exited')].filter(
		(a, i, all) => all.findIndex((b) => b.id === a.id) === i,
	)
	throw unaddressable(ref, dead, 'id, handle, and worktree branch/CR')
}

/** Pick a unit by its worktree rather than by a ref: `branch` matches `worktree.branch`, `repo` the
 * folder name of `worktree.primaryRoot`, else of `cwd`. Every given field must match. */
export interface UnitSelector {
	repo?: string
	branch?: string
}

function repoNameOf(rec: AgentRecord): string {
	return basename(rec.worktree?.primaryRoot ?? rec.cwd)
}

/**
 * Resolve the one live unit a selector matches, or throw. Never picks among several: an ambiguous
 * selector fails listing every candidate, so the caller narrows it or falls back to an id. An exited
 * unit is never a candidate — it has no session to act on.
 */
export function selectAgent(store: Store, selector: UnitSelector): AgentRecord {
	const { repo, branch } = selector
	if (repo === undefined && branch === undefined) throw new Error('a ref, --repo, or --branch is required')
	const named = [
		...(repo !== undefined ? [`--repo "${repo}"`] : []),
		...(branch !== undefined ? [`--branch "${branch}"`] : []),
	].join(' ')
	const matches = listAgents(store).filter(
		(a) =>
			a.status !== 'exited' &&
			(branch === undefined || a.worktree?.branch === branch) &&
			(repo === undefined || repoNameOf(a) === repo),
	)
	const [only] = matches
	if (!only) throw new Error(`no live unit matches ${named}`)
	if (matches.length > 1) {
		const list = matches
			.map((a) => `${a.id} (${a.handle}${a.worktree?.branch ? `, ${a.worktree.branch}` : ''}, ${repoNameOf(a)})`)
			.join(', ')
		throw new Error(`${named} matches ${matches.length} units — ${list} — address one by its id`)
	}
	return only
}

export function bumpLastSeen(ctx: IdContext, id: string): void {
	const rec = loadAgent(ctx.store, id)
	if (!rec) return
	rec.lastSeen = nowIso(ctx)
	saveAgent(ctx.store, rec)
}

/**
 * Refresh this session's own last-seen if it is registered — best-effort, never throws. In a herdr
 * pane whose calling pane herdr reported, it also heals the record's pane to the id and terminal
 * herdr gave, so a unit whose pane moved fixes its own record on its next turn (#272). It records the
 * harness conversation the caller is in, and a unit found by that conversation from a pane it does not
 * hold — a session a device shutdown and resume put in a new pane or terminal — takes this pane and is
 * active again (#284).
 */
export function touch(ctx: IdContext, opts: { conversation?: string } = {}): void {
	const { id, cur, conversation, byConversation } = resolveSelf(ctx, opts)
	if (!id) return
	bumpLastSeen(ctx, id)
	const rec = loadAgent(ctx.store, id)
	if (!rec || isSessionIndependent(rec)) return
	if (conversation && rec.conversation !== conversation) {
		rec.conversation = conversation
		saveAgent(ctx.store, rec)
	}
	if (byConversation && cur) {
		rebindToCaller(ctx, rec)
		return
	}
	recordServer(ctx, rec, cur)
	if (cur?.mux !== 'herdr' || !cur.terminal) return
	if (rec?.pane?.mux !== 'herdr') return
	if (rec.pane.terminal !== cur.terminal) {
		rec.pane = { ...rec.pane, terminal: cur.terminal }
		saveAgent(ctx.store, rec)
	}
	followMove(ctx, rec, cur.pane)
}

/** Name the server on the caller's own pane record when it names none (a record written before
 * `server` existed), so a unit that takes a turn becomes placeable by `--same-server` (#241). */
function recordServer(ctx: IdContext, rec: AgentRecord, cur: SelfPane<string> | undefined): void {
	const pane = rec.pane
	if (!pane || pane.server || !cur || pane.mux !== cur.mux || pane.id !== cur.pane) return
	const scope = muxScope(ctx.exec ?? realExec, ctx.env ?? process.env, pane.mux, pane.id)
	if (!scope.server) return
	rec.pane = { ...pane, ...scope }
	saveAgent(ctx.store, rec)
}

/** Point a unit found by its conversation at the calling pane, the way `register` would. */
function rebindToCaller(ctx: IdContext, rec: AgentRecord): void {
	const env = ctx.env ?? process.env
	const exec = ctx.exec ?? realExec
	const cur = selfPane(storablePane(env), exec)
	if (!cur) return
	const oldPane = rec.pane?.id
	rec.pane = paneLocator(cur, exec, env)
	rec.status = 'active'
	saveAgent(ctx.store, rec)
	if (oldPane && oldPane !== cur.pane && ctx.store.resolvePaneId(oldPane) === rec.id) ctx.store.removePaneIndex(oldPane)
	ctx.store.putPaneIndex(cur.pane, rec.id)
}

export const STALE_MS = 15 * 60 * 1000

/** Standing and service records have no session of their own, so nothing about a pane or a timer
 * can declare them dead. */
export function isSessionIndependent(rec: AgentRecord): boolean {
	return rec.kind === 'standing' || rec.kind === 'service'
}

/** Whether `prune`/`reconcile` may judge this record by its pane or its last-seen. A standing or
 * service record has no session to judge; a stopped unit's session was ended on purpose, so neither
 * a missing pane nor an old last-seen says anything about it — and flipping it to `exited` would make
 * its handle unaddressable, stranding the mail its id still receives. */
function isPrunable(rec: AgentRecord): boolean {
	return !isSessionIndependent(rec) && rec.status !== 'exited' && rec.status !== 'stopped'
}

/**
 * Whether a unit's session is still there, as far as its backend can tell. "Cannot rule out alive"
 * must never become grounds to replace an owner — the same fail-closed policy `store/lock.ts` takes
 * on an ambiguous holder — so a session reads as gone only on positive evidence: its multiplexer
 * answered with a pane list and the pane is not in it. A record with no pane cannot be probed, and a
 * backend the caller cannot reach (a different server, no client, a failed query) answers with
 * nothing; both read as live. `paneExists` is not used here because it collapses "unreachable" into
 * "gone". An exited record is never live.
 */
export function sessionLive(ctx: IdContext, rec: AgentRecord): boolean {
	if (rec.status === 'exited' || rec.status === 'stopped') return false
	if (!rec.pane) return true
	const exec = ctx.exec ?? realExec
	if (rec.pane.mux === 'herdr' && rec.pane.terminal) return locateTerminal(exec, rec.pane.terminal) !== 'gone'
	const panes = PANE_ADAPTERS[rec.pane.mux].listPanes(exec)
	if (panes.length === 0) return true
	const id = rec.pane.id
	return panes.some((p) => p.id === id)
}

/** The per-mux session adapters `prune` consults for pane liveness — each answers with its own
 * backend primitive so a herdr pane is never probed with a tmux query, and vice versa. */
const PANE_ADAPTERS = { tmux: tmuxMuxAdapter, herdr: herdrMuxAdapter } as const

/** Map a backend-reported agent string to a known harness — the same pane-command rules as
 * `detectHarness`; anything else is unclassifiable. */
function harnessFromAgent(agent: string | undefined, grok: boolean): HarnessDetection | undefined {
	return fromPaneCommand(agent, grok)
}

/**
 * Adopt half of reconcile-against-mux: mint a record for each live pane with a detectable harness
 * and no matching record — bind pane→id, handle from the pane's reported cwd basename (sanitized;
 * `id.slice(0, 6)` when the backend reports no cwd), status active, lastSeen now. A pane is bound —
 * and never adopted — when its pane index resolves to an existing record or any record (any status,
 * exited included) bears it; resurrecting an exited record is the in-pane session's own `register`
 * via the pane pointer, never reconcile's. tmux panes carry no harness signal, so only herdr panes
 * are adoptable today.
 */
function adopt(ctx: IdContext, panes: LivePane[]): { recs: AgentRecord[]; cursorAlias: boolean } {
	const agents = listAgents(ctx.store)
	const adopted: AgentRecord[] = []
	let cursorAlias = false
	const grok = grokExecutableResolves(ctx)
	for (const pane of panes) {
		// PANE_ADAPTERS only ever calls listPanes on the tmux/herdr adapters, so pane.mux is always one
		// of those two at runtime — narrowed explicitly since cyber-mux's LivePane.mux also spans
		// wezterm/zellij and AgentRecord.pane.mux must never widen to carry them (mux.feature).
		if (pane.mux !== 'tmux' && pane.mux !== 'herdr') continue
		// cyber-mux reports a renamed harness under its current name and keeps the name the backend
		// detected in `harnessAlias` (a herdr `cursor` pane lists as `grok` when grok is installed).
		// Classify what was detected, so the cursor alias and its deprecation notice still apply.
		const detected = harnessFromAgent(pane.harnessAlias ?? pane.harness, grok)
		if (!detected) continue
		const { harness } = detected
		const boundId = ctx.store.resolvePaneId(pane.id)
		if (boundId && loadAgent(ctx.store, boundId)) continue
		if (agents.some((a) => a.pane?.mux === pane.mux && a.pane.id === pane.id)) continue
		cursorAlias ||= detected.cursorAlias
		const id = randomId()
		const ts = nowIso(ctx)
		const rec: AgentRecord = {
			id,
			handle: pane.cwd ? sanitizePane(basename(pane.cwd)) : id.slice(0, 6),
			harness,
			cwd: pane.cwd ?? '',
			pane: { mux: pane.mux, id: pane.id },
			status: 'active',
			createdAt: ts,
			lastSeen: ts,
		}
		saveAgent(ctx.store, rec)
		ctx.store.putPaneIndex(pane.id, id)
		adopted.push(rec)
	}
	return { recs: adopted, cursorAlias }
}

/**
 * Cull dead records against the current mux's live pane set (the mux the caller is actually inside,
 * per `currentPane`) — mux-scoped: it never declares the *other* mux's records dead, since it can't
 * enumerate them. Standing records are exempt; a `pane: null` record can't be pane-culled by
 * enumeration (left to `prune`'s staleness timer). Outside any multiplexer pane there is nothing to
 * enumerate, so it culls nothing. With `adopt` set (the `who --reconcile` path — `prune` stays
 * cull-only), the same live set also feeds adoption of unbound harness-bearing panes.
 */
export function reconcile(
	ctx: IdContext,
	opts?: { adopt?: boolean; onDeprecatedCursor?: () => void; busy?: (rec: AgentRecord) => boolean },
): AgentRecord[] {
	const exec = ctx.exec ?? realExec
	const env = ctx.env ?? process.env
	const cur = storablePane(env)
	if (!cur) return []
	const panes = PANE_ADAPTERS[cur.mux].listPanes(exec)
	// The caller is itself inside a pane of this mux, so an empty live set means the query failed, not
	// that every pane died — cull nothing on it (fail toward keeping a possibly live unit).
	if (panes.length === 0) return []
	const live = new Set(panes.map((p) => p.id))
	const changed: AgentRecord[] = []
	const cache: TerminalCache = {}
	for (const rec of listAgents(ctx.store)) {
		if (!isPrunable(rec)) continue
		if (!rec.pane) continue
		if (rec.pane.mux !== cur.mux) continue
		const gone =
			rec.pane.mux === 'herdr' && rec.pane.terminal
				? terminalGone(ctx, rec, rec.pane.terminal, cache)
				: !live.has(rec.pane.id)
		if (gone && !opts?.busy?.(rec)) {
			rec.status = 'exited'
			saveAgent(ctx.store, rec)
			changed.push(rec)
		}
	}
	if (opts?.adopt) {
		const { recs, cursorAlias } = adopt(ctx, panes)
		changed.push(...recs)
		if (cursorAlias) opts.onDeprecatedCursor?.()
	}
	return changed
}

/**
 * Whether a record's pane is positively gone: its existence probe fails AND its mux answers with a
 * pane list that does not hold it. `paneExists` alone collapses "unreachable" into "gone", so a mux
 * that answers no list at all (server down, a failed query) leaves the pane undecided — never gone.
 * The list is read at most once per mux per call.
 */
function paneGone(exec: Exec, pane: NonNullable<AgentRecord['pane']>, lists: Map<string, LivePane[]>): boolean {
	const adapter = PANE_ADAPTERS[pane.mux]
	if (adapter.paneExists(exec, { id: pane.id })) return false
	let panes = lists.get(pane.mux)
	if (!panes) {
		panes = adapter.listPanes(exec)
		lists.set(pane.mux, panes)
	}
	return panes.length > 0 && !panes.some((p) => p.id === pane.id)
}

/**
 * Whether a herdr record that carries its terminal id is positively gone: herdr listed its panes and
 * that terminal is not among them. A live terminal under a new pane id is a moved pane, so the record
 * follows it instead (#272). A pane id that herdr now gives another terminal does not keep the record
 * alive, since herdr ids recur. No list at all decides nothing.
 */
function terminalGone(ctx: IdContext, rec: AgentRecord, terminal: string, cache: TerminalCache): boolean {
	const at = locateTerminal(ctx.exec ?? realExec, terminal, cache)
	if (at === 'gone') return true
	if (at) followMove(ctx, rec, at.id)
	return false
}

/**
 * Whether prune would judge this record's session gone, without changing anything: a pane-bound record
 * by its pane (a herdr record by its terminal id, so a moved pane is live), a pane-less one by the
 * staleness timer. Unlike prune, a moved herdr pane is not followed, since following writes the record.
 * Only for a record prune may judge (`isPrunable`); any other reads as not gone.
 */
export function sessionGone(ctx: IdContext, rec: AgentRecord, probe: SessionProbe = {}): boolean {
	if (!isPrunable(rec)) return false
	const exec = ctx.exec ?? realExec
	if (!rec.pane) return (ctx.now?.() ?? Date.now()) - new Date(rec.lastSeen).getTime() > STALE_MS
	if (rec.pane.mux === 'herdr' && rec.pane.terminal) {
		probe.terminals ??= {}
		return locateTerminal(exec, rec.pane.terminal, probe.terminals) === 'gone'
	}
	probe.lists ??= new Map()
	return paneGone(exec, rec.pane, probe.lists)
}

/** What `sessionGone` reads once and shares across the records of one pass. */
export interface SessionProbe {
	terminals?: TerminalCache
	lists?: Map<string, LivePane[]>
}

/** A record `prune` changed: `exited` when it was marked and kept, `deleted` when it was removed. */
export type PrunedRecord = AgentRecord & { pruned: 'exited' | 'deleted' }

/**
 * Mark agents whose session is gone as exited, then delete every exited unit with nothing left to
 * work from. Reconcile-culls against the current mux's live set first, then judges each remaining
 * record (covers the other mux and sessions outside any multiplexer pane): a pane-bound record by its
 * pane alone — a live or unprobeable pane keeps it whatever its last-seen — and a pane-less record by
 * the staleness timer, its only signal. An exited unit whose own linked worktree is still on disk is
 * kept, since `unit close` owns removing that worktree. So is an exited unit that is the last record
 * pointing at a linked worktree it shares, while that worktree is on disk and its work has not landed
 * (`options.landed`): deleting it would leave that work with nothing pointing at it. Every other
 * exited unit is deleted with `deleteExited`.
 */
export function prune(ctx: IdContext, options: PruneOptions = {}): PrunedRecord[] {
	const exec = ctx.exec ?? realExec
	const now = ctx.now?.() ?? Date.now()
	const marked: AgentRecord[] = reconcile(ctx, options.busy ? { busy: options.busy } : undefined)
	const lists = new Map<string, LivePane[]>()
	const cache: TerminalCache = {}
	for (const rec of listAgents(ctx.store)) {
		if (!isPrunable(rec)) continue
		const dead = !rec.pane
			? now - new Date(rec.lastSeen).getTime() > STALE_MS
			: rec.pane.mux === 'herdr' && rec.pane.terminal
				? terminalGone(ctx, rec, rec.pane.terminal, cache)
				: paneGone(exec, rec.pane, lists)
		if (dead && !options.busy?.(rec)) {
			rec.status = 'exited'
			saveAgent(ctx.store, rec)
			marked.push(rec)
		}
	}
	const deleted = deleteExited(ctx, options.landed ?? (() => false))
	const gone = new Set(deleted.map((r) => r.id))
	return [
		...marked.filter((r) => !gone.has(r.id)).map((r): PrunedRecord => ({ ...r, pruned: 'exited' })),
		...deleted.map((r): PrunedRecord => ({ ...r, pruned: 'deleted' })),
	]
}

/** What `prune` is told from outside its synchronous pass. */
export interface PruneOptions {
	/**
	 * Whether the work in the linked worktree at `root` has landed. Absent, no worktree counts as
	 * landed, so prune keeps every record it would otherwise orphan work by deleting. `unit prune`
	 * passes `landedWorktrees`, the worktree library's judgment, asked before the pass.
	 */
	landed?: (root: string) => boolean
	/**
	 * Whether the unit's session still reads `working` or `blocked` (`activity.ts`), whatever its pane
	 * says. Such a unit is never marked exited: a pane that looks gone is not proof that the session
	 * stopped working. Absent, no unit counts as busy. `unit prune` passes the activity it reads.
	 */
	busy?: (rec: AgentRecord) => boolean
}

/** Whether `checkout` is a linked worktree still on disk — something a record can point at. The
 * primary checkout always exists, but nothing removes it, so no record has to stay to point at it. */
export function linkedOnDisk(
	checkout: { root: string; primaryRoot?: string } | null | undefined,
): checkout is { root: string; primaryRoot?: string } {
	return checkout?.root != null && existsSync(checkout.root) && !isPrimaryCheckout(checkout.root, checkout.primaryRoot)
}

/** Whether another record in the store still points at the worktree at `root`, owned or shared. */
export function pointedAtByOther(store: Store, root: string, self: string): boolean {
	const at = resolve(root)
	return listAgents(store).some(
		(a) =>
			a.id !== self &&
			((a.worktree?.root != null && resolve(a.worktree.root) === at) ||
				(a.sharedWorktree?.root != null && resolve(a.sharedWorktree.root) === at)),
	)
}

/**
 * Whether deleting this exited record would orphan a worktree on disk. Its own linked worktree is kept
 * for `unit close` to remove. A worktree it only shares is kept while this record is the last one
 * pointing at it and its work has not landed — the owner's record is gone, so nothing else would
 * lead to that work.
 */
export function keepsWorktree(store: Store, rec: AgentRecord, landed: (root: string) => boolean): boolean {
	if (linkedOnDisk(rec.worktree)) return true
	const shared = rec.sharedWorktree
	return linkedOnDisk(shared) && !pointedAtByOther(store, shared.root, rec.id) && !landed(shared.root)
}

/** Whether a worktree root is its repository's primary checkout — the one test `unit close` and
 * `unit prune` share for "a seat on the main checkout, which nothing removes". */
export function isPrimaryCheckout(worktreeRoot: string | undefined, primaryRoot: string | undefined): boolean {
	return worktreeRoot != null && primaryRoot != null && resolve(worktreeRoot) === resolve(primaryRoot)
}

/**
 * Delete every exited unit that leaves no work on disk (`keepsWorktree`): its record, brief, mailbox, and the pane
 * pointer that still names it. Nothing revives an exited unit (`unit restart` takes only a running or
 * stopped one), so these records are read by nobody. A pane pointer is dropped only when it still
 * resolves to the deleted unit, since a multiplexer may have handed the pane id to another unit
 * since. A worktree that is gone from disk may still be registered with git, and the record is the
 * last place that names its repository, so that registration is cleared first, best-effort, as
 * `unit close` does. No pane is torn down: an exited unit's pane is already gone or belongs to
 * someone else.
 */
function deleteExited(ctx: IdContext, landed: (root: string) => boolean): AgentRecord[] {
	const deleted: AgentRecord[] = []
	for (const rec of listAgents(ctx.store)) {
		if (rec.status !== 'exited' || isSessionIndependent(rec) || keepsWorktree(ctx.store, rec, landed)) continue
		reapExited(ctx, rec)
		deleted.push(rec)
	}
	return deleted
}

/** Delete one exited unit's record, brief, mailbox, and the pane pointer that still names it. */
function reapExited(ctx: IdContext, rec: AgentRecord): void {
	const exec = ctx.exec ?? realExec
	const primaryRoot = rec.worktree?.primaryRoot
	if (primaryRoot && existsSync(primaryRoot)) exec('git', ['-C', primaryRoot, 'worktree', 'prune'])
	const pane = rec.pane?.id ?? ctx.store.findPaneByAgentId(rec.id)
	if (pane && ctx.store.resolvePaneId(pane) === rec.id) ctx.store.removePaneIndex(pane)
	ctx.store.removeAgent(rec.id)
	ctx.store.removeAgentData(rec.id)
	ctx.store.removeMailbox(rec.id)
}

/** An exited unit `releaseExitedLeases` deleted, with what happened to its lease: `released`, or
 * `lost` when the lock no longer carried its lease. */
export type ReleasedRecord = AgentRecord & { pruned: 'deleted'; lease: 'released' | 'lost' }

/**
 * Release the worktree lease of every exited unit whose leased worktree has landed, and delete the
 * unit, as `unit close` would — the worktree stays on disk for the library's next `acquire` to
 * recycle. `prune` keeps an exited unit whose own linked worktree is on disk, since only `unit close`
 * frees it; without this pass a lease held by a unit that exited without a close is never freed.
 *
 * A unit qualifies only when it is exited (never active or stopped), holds a lease on its own linked
 * worktree still on disk, no other record points at that worktree, and the work there has landed
 * (`landed`: clean, and the branch reachable from the default branch). Anything else keeps its lease.
 * The release runs before the reap, so a release that throws leaves the record for a retry. A release
 * that finds the lock no longer carries this lease still deletes the record: the worktree is clean
 * and landed, so nothing is orphaned.
 */
export async function releaseExitedLeases(
	ctx: IdContext,
	options: { landed: (root: string) => boolean; busy?: (rec: AgentRecord) => boolean },
): Promise<ReleasedRecord[]> {
	const exec = ctx.exec ?? realExec
	const released: ReleasedRecord[] = []
	for (const rec of listAgents(ctx.store)) {
		if (rec.status !== 'exited' || isSessionIndependent(rec) || options.busy?.(rec)) continue
		const own = rec.worktree
		const lease = own?.lease
		if (!lease || !linkedOnDisk(own)) continue
		if (pointedAtByOther(ctx.store, own.root, rec.id) || !options.landed(own.root)) continue
		const result = await libraryLeases.release({ worktree: own.root, ...lease }, { exec: asyncExec(exec) })
		reapExited(ctx, rec)
		released.push({ ...rec, pruned: 'deleted', lease: result.released ? 'released' : 'lost' })
	}
	return released
}
