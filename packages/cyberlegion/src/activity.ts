import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { tmuxMuxAdapter } from 'cyber-mux'
import { type AgentRecord, type Exec, herdrPanes, realExec } from './identity.ts'
import { probeProcess } from './store/process-liveness.ts'

/**
 * What a unit's session is doing now. `working`: mid-turn. `idle`: waiting for its next prompt.
 * `blocked`: waiting on a person, such as a permission prompt. `done`: finished a turn nobody has
 * looked at yet (herdr's word). `unknown`: no source reports the session, so nothing is claimed —
 * never read as `idle`.
 */
export type Activity = 'working' | 'idle' | 'blocked' | 'done' | 'unknown'

const ACTIVITIES: ReadonlySet<string> = new Set(['working', 'idle', 'blocked', 'done', 'unknown'])

/** Claude Code's own `status` word for a session, as an activity. */
const CLAUDE_STATUS: Readonly<Record<string, Activity>> = { busy: 'working', waiting: 'blocked', idle: 'idle' }

/**
 * Every activity source, read once for a set of units. Built by `readActivity`; `activityOf` answers
 * one unit from it without reading anything.
 */
export interface ActivityRead {
	/** Live Claude Code sessions' activity, by conversation (Claude's session id). */
	claude: ReadonlyMap<string, Activity>
	/** herdr's agent status, by terminal id and by pane id. */
	herdrTerminals: ReadonlyMap<string, Activity>
	herdrPanes: ReadonlyMap<string, Activity>
	/** A feed-carrying multiplexer's agent status, by `<mux>:<pane id>`. */
	panes: ReadonlyMap<string, Activity>
}

export interface ActivityContext {
	env?: NodeJS.ProcessEnv
	exec?: Exec
}

/**
 * Read every activity source the given units can be answered from:
 *
 * - **Claude Code's session files** (`$CLAUDE_CONFIG_DIR/sessions/<pid>.json`, else
 *   `~/.claude/sessions`): its own `status` (`busy`, `waiting`, `idle`), matched to a unit by the
 *   conversation the unit records. Needs no multiplexer. A file counts only while its process is
 *   the one that wrote it: same pid namespace, the pid alive, and the process start time the file
 *   records equal to the pid's own, since files outlive their sessions and pids are reused.
 * - **herdr's per-pane agent status** (`herdr pane list`), which herdr keeps for every harness it
 *   integrates with, Codex and Cursor included. Matched by the unit's terminal id, so a moved pane
 *   still answers, else by pane id.
 * - **A multiplexer feed through cyber-mux** (`LivePane.agentStatus`), for any other multiplexer a
 *   unit's pane is on. tmux has no feed, so a tmux pane reports nothing.
 *
 * A multiplexer is asked only when one of the units has a pane on it.
 */
export function readActivity(ctx: ActivityContext, units: readonly AgentRecord[]): ActivityRead {
	const exec = ctx.exec ?? realExec
	const env = ctx.env ?? process.env
	const muxes = new Set(units.map((u) => u.pane?.mux).filter((m) => m !== undefined))
	const herdrTerminals = new Map<string, Activity>()
	const herdrByPane = new Map<string, Activity>()
	if (muxes.has('herdr')) {
		for (const p of herdrPanes(exec)) {
			const activity = asActivity(p.agentStatus)
			if (!activity) continue
			herdrTerminals.set(p.terminal, activity)
			herdrByPane.set(p.pane, activity)
		}
	}
	const panes = new Map<string, Activity>()
	if (muxes.has('tmux')) {
		for (const p of tmuxMuxAdapter.listPanes(exec)) {
			const activity = asActivity(p.agentStatus)
			if (activity) panes.set(`tmux:${p.id}`, activity)
		}
	}
	return { claude: claudeSessions(env), herdrTerminals, herdrPanes: herdrByPane, panes }
}

/**
 * One unit's activity. The harness's own word comes first: a Claude Code session file for the unit's
 * conversation. Then the multiplexer's feed for the unit's pane. `unknown` when neither reports it.
 */
export function activityOf(unit: AgentRecord, read: ActivityRead): Activity {
	const own = unit.conversation ? read.claude.get(unit.conversation) : undefined
	if (own) return own
	const pane = unit.pane
	if (!pane) return 'unknown'
	if (pane.mux === 'herdr') {
		return (pane.terminal ? read.herdrTerminals.get(pane.terminal) : read.herdrPanes.get(pane.id)) ?? 'unknown'
	}
	return read.panes.get(`${pane.mux}:${pane.id}`) ?? 'unknown'
}

function asActivity(value: string | undefined): Activity | undefined {
	return value && ACTIVITIES.has(value) ? (value as Activity) : undefined
}

/** The live Claude Code sessions' activity by conversation; the newest status wins a tie. */
function claudeSessions(env: NodeJS.ProcessEnv): Map<string, Activity> {
	const dir = join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude'), 'sessions')
	let files: string[]
	try {
		files = readdirSync(dir).filter((f) => f.endsWith('.json'))
	} catch {
		return new Map()
	}
	const ns = ownPidNamespace()
	const newest = new Map<string, { activity: Activity; at: number }>()
	for (const file of files) {
		const s = readJson(join(dir, file))
		if (!s || typeof s.sessionId !== 'string' || typeof s.pid !== 'number' || typeof s.status !== 'string') continue
		if (ns && typeof s.pidDomain === 'string' && !s.pidDomain.endsWith(ns)) continue
		if (!sameProcess(s.pid, s.procStart)) continue
		const activity = CLAUDE_STATUS[s.status] ?? 'unknown'
		const at = typeof s.statusUpdatedAt === 'number' ? s.statusUpdatedAt : 0
		const seen = newest.get(s.sessionId)
		if (!seen || at > seen.at) newest.set(s.sessionId, { activity, at })
	}
	return new Map([...newest].map(([id, { activity }]) => [id, activity]))
}

function readJson(path: string): Record<string, unknown> | undefined {
	try {
		const value = JSON.parse(readFileSync(path, 'utf8'))
		return value && typeof value === 'object' ? value : undefined
	} catch {
		return undefined
	}
}

/** This process's pid namespace (`pid:[<inode>]`), the scope a recorded pid means anything in.
 * Undefined where /proc does not say. */
function ownPidNamespace(): string | undefined {
	try {
		return readlinkSync('/proc/self/ns/pid')
	} catch {
		return undefined
	}
}

/**
 * Whether `pid` is still the process that recorded `procStart`: alive (or unsignalable, which is not
 * proof of death), and, where /proc gives the start time, started when the file says.
 */
function sameProcess(pid: number, procStart: unknown): boolean {
	if (probeProcess(pid) === 'dead') return false
	if (typeof procStart !== 'string' && typeof procStart !== 'number') return true
	let stat: string
	try {
		stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
	} catch {
		return true
	}
	// Field 22 (starttime); the fields after the parenthesized command name start at field 3.
	return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] === String(procStart)
}
