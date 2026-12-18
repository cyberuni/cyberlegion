import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { activityOf, readActivity } from './activity.ts'
import type { AgentRecord, Exec } from './identity.ts'

let claudeDir: string
beforeEach(() => {
	claudeDir = mkdtempSync(join(tmpdir(), 'cl-activity-'))
	mkdirSync(join(claudeDir, 'sessions'))
})

/** The start time /proc gives this test process — what Claude Code records as `procStart`. */
function ownProcStart(): string {
	const stat = readFileSync('/proc/self/stat', 'utf8')
	return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] as string
}

/** A pid no process has: far above any pid_max. */
const DEAD_PID = 2_147_483_000

function claudeSession(file: string, body: Record<string, unknown>): void {
	writeFileSync(join(claudeDir, 'sessions', `${file}.json`), JSON.stringify(body))
}

function liveClaude(conversation: string, status: string, extra: Record<string, unknown> = {}): void {
	claudeSession(String(process.pid), {
		pid: process.pid,
		procStart: ownProcStart(),
		sessionId: conversation,
		status,
		statusUpdatedAt: 1,
		...extra,
	})
}

function rec(over: Partial<AgentRecord> = {}): AgentRecord {
	return {
		id: 'u1',
		handle: 'u1',
		harness: 'claude',
		cwd: '/w',
		pane: null,
		status: 'active',
		createdAt: '2026-01-01T00:00:00.000Z',
		lastSeen: '2026-01-01T00:00:00.000Z',
		...over,
	}
}

/** An exec whose `herdr pane list` answers with these panes, and every other command fails. */
function herdr(panes: Record<string, unknown>[] | null): Exec {
	return (cmd, args) =>
		cmd === 'herdr' && args[0] === 'pane' && args[1] === 'list' && panes ? JSON.stringify({ result: { panes } }) : null
}

const env = () => ({ CLAUDE_CONFIG_DIR: claudeDir })

describe('spec:cyberlegion/unit/runtime — activity', () => {
	it("show reports the activity a live claude session records for the unit's conversation", () => {
		const units = [
			rec({ id: 'busy', conversation: 'c-busy' }),
			rec({ id: 'waiting', conversation: 'c-wait' }),
			rec({ id: 'idle', conversation: 'c-idle' }),
		]
		claudeSession('a', { pid: process.pid, procStart: ownProcStart(), sessionId: 'c-busy', status: 'busy' })
		claudeSession('b', { pid: process.pid, procStart: ownProcStart(), sessionId: 'c-wait', status: 'waiting' })
		claudeSession('c', { pid: process.pid, procStart: ownProcStart(), sessionId: 'c-idle', status: 'idle' })
		const read = readActivity({ env: env(), exec: herdr(null) }, units)
		expect(units.map((u) => activityOf(u, read))).toEqual(['working', 'blocked', 'idle'])
	})

	it('show ignores a claude session file whose process is not the one that wrote it', () => {
		claudeSession('dead', { pid: DEAD_PID, sessionId: 'c1', status: 'busy' })
		claudeSession('reused', { pid: process.pid, procStart: '1', sessionId: 'c2', status: 'busy' })
		const units = [rec({ id: 'a', conversation: 'c1' }), rec({ id: 'b', conversation: 'c2' })]
		const read = readActivity({ env: env(), exec: herdr(null) }, units)
		expect(units.map((u) => activityOf(u, read))).toEqual(['unknown', 'unknown'])
	})

	it("show reports herdr's agent status for the unit's terminal, following a moved pane", () => {
		const unit = rec({ harness: 'codex', pane: { mux: 'herdr', id: 'w1:p1', terminal: 't1' } })
		const exec = herdr([{ pane_id: 'w1:p7', terminal_id: 't1', agent_status: 'working' }])
		expect(activityOf(unit, readActivity({ env: env(), exec }, [unit]))).toBe('working')
	})

	it("show reports herdr's agent status by pane id when the record has no terminal id", () => {
		const unit = rec({ harness: 'cursor', pane: { mux: 'herdr', id: 'w1:p1' } })
		const exec = herdr([{ pane_id: 'w1:p1', terminal_id: 't9', agent_status: 'done' }])
		expect(activityOf(unit, readActivity({ env: env(), exec }, [unit]))).toBe('done')
	})

	it("show prefers the claude session's own status over the multiplexer's", () => {
		liveClaude('c1', 'waiting')
		const unit = rec({ conversation: 'c1', pane: { mux: 'herdr', id: 'w1:p1', terminal: 't1' } })
		const exec = herdr([{ pane_id: 'w1:p1', terminal_id: 't1', agent_status: 'idle' }])
		expect(activityOf(unit, readActivity({ env: env(), exec }, [unit]))).toBe('blocked')
	})

	it('show reports unknown activity when no source reports the unit', () => {
		const tmuxUnit = rec({ id: 't', harness: 'codex', pane: { mux: 'tmux', id: '%3' } })
		const noPane = rec({ id: 'n', harness: 'grok' })
		const unlisted = rec({ id: 'h', pane: { mux: 'herdr', id: 'w1:p1', terminal: 't1' } })
		const unclassified = rec({ id: 'x', pane: { mux: 'herdr', id: 'w1:p2', terminal: 't2' } })
		const exec: Exec = (cmd, args) => {
			if (cmd === 'herdr')
				return JSON.stringify({
					result: { panes: [{ pane_id: 'w1:p2', terminal_id: 't2', agent_status: 'sleeping' }] },
				})
			if (cmd === 'tmux' && args.includes('list-panes')) return '%3'
			return null
		}
		const units = [tmuxUnit, noPane, unlisted, unclassified]
		const read = readActivity({ env: env(), exec }, units)
		expect(units.map((u) => activityOf(u, read))).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
	})

	it('activity reads no multiplexer when no listed unit has a pane on it', () => {
		const calls: string[] = []
		const exec: Exec = (cmd) => {
			calls.push(cmd)
			return null
		}
		readActivity({ env: env(), exec }, [rec()])
		expect(calls).toEqual([])
	})
})
