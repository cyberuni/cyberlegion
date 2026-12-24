/**
 * Confines every temp file of a test run to one folder of that run, and removes it at the end.
 *
 * Fixtures call `mkdtempSync(join(tmpdir(), ...))` and mostly never remove what they make. This is
 * vitest's global setup, so it applies however the run starts: `pnpm test`, `vitest` run on one
 * file, and watch mode, where the folder lasts until vitest closes. It points `TMPDIR`, `TMP` and
 * `TEMP` at a fresh folder before the workers start.
 *
 * It also points the tool state homes into that folder. cynapse is a dev dependency here, so every
 * command that syncs units writes to the cynapse store, and cyber-mux records a jump in its state
 * file on every adapter focus when `TMUX_PANE` is set. The CLI the e2e suites spawn inherits both, so
 * no test touches the developer's real `~/.cynapse` or `~/.agents/cyber-mux`.
 *
 * A run killed with `SIGKILL` removes nothing. So the folder's name holds the run's PID namespace and
 * process id, and each run first removes the folders of runs that are gone.
 */

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TEMP_VARS = ['TMPDIR', 'TMP', 'TEMP']
const HOMES = { CYNAPSE_HOME: 'cynapse', CYBER_MUX_STATE_DIR: 'cyber-mux' }
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
// Kept short: a Unix socket under this folder has a low limit on its path.
const PREFIX = 'clr-'
const RUN_FOLDER = /^clr-([0-9a-z]+)-(\d+)-[A-Za-z0-9]{6}$/
const HEARTBEAT_MS = 60 * 1000
const STALE_AFTER_MS = 60 * 60 * 1000

/** Which process ids this run can see. `0` where the platform has no PID namespaces. */
export function pidNamespace(): string {
	try {
		return statSync('/proc/self/ns/pid').ino.toString(36)
	} catch {
		return '0'
	}
}

function isRunning(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== 'ESRCH'
	}
}

/**
 * Removes the run folders in `dir` whose run is gone. A run from another PID namespace (a sandbox, a
 * container sharing the temp dir) cannot be looked up, so its folder goes only once the run has
 * stopped touching it for an hour.
 */
export function removeStaleRunFolders(dir = tmpdir(), now = Date.now()): void {
	const namespace = pidNamespace()
	for (const name of readdirSync(dir)) {
		const match = RUN_FOLDER.exec(name)
		if (!match) continue
		const folder = join(dir, name)
		try {
			const gone =
				match[1] === namespace ? !isRunning(Number(match[2])) : now - statSync(folder).mtimeMs >= STALE_AFTER_MS
			if (gone) rmSync(folder, { recursive: true, force: true })
		} catch {
			// Another run removed it first, or it belongs to another user.
		}
	}
}

/**
 * Kills every process `root` started, at any depth. Rescans until none is left, because a process can
 * start another between the scan and the kill. Does nothing where there is no `ps`.
 */
export function stopDescendants(root: number): void {
	const stopped = new Set<number>()
	for (;;) {
		const ps = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
		if (ps.status !== 0) return
		const pairs = ps.stdout
			.trim()
			.split('\n')
			.map((line) => line.trim().split(/\s+/).map(Number))
		const tree = new Set([root, ...stopped])
		for (let size = 0; size !== tree.size; ) {
			size = tree.size
			for (const [pid, parent] of pairs) if (tree.has(parent) && pid !== ps.pid) tree.add(pid)
		}
		const found = [...tree].filter((pid) => pid !== root && !stopped.has(pid))
		if (found.length === 0) return
		for (const pid of found) {
			stopped.add(pid)
			try {
				process.kill(pid, 'SIGKILL')
			} catch {
				// Already gone.
			}
		}
	}
}

export default function setup(): () => void {
	removeStaleRunFolders()
	const folder = mkdtempSync(join(tmpdir(), `${PREFIX}${pidNamespace()}-${process.pid}-`))
	const previous = [...TEMP_VARS, ...Object.keys(HOMES)].map((name) => [name, process.env[name]] as const)
	for (const name of TEMP_VARS) process.env[name] = folder
	for (const [name, home] of Object.entries(HOMES)) {
		process.env[name] = join(folder, home)
		mkdirSync(join(folder, home))
	}

	// Shows runs in other PID namespaces that this one is still going.
	const heartbeat = setInterval(() => {
		const now = new Date()
		utimesSync(folder, now, now)
	}, HEARTBEAT_MS)
	heartbeat.unref()

	const remove = () => rmSync(folder, { recursive: true, force: true })
	// A signal ends vitest without its teardown, so remove the folder here too. First stop what the
	// run started: a CLI a test spawned would otherwise outlive it and write the folder again.
	const onSignal = (signal: NodeJS.Signals) => {
		stopDescendants(process.pid)
		remove()
		if (process.listenerCount(signal) === 0) process.kill(process.pid, signal)
	}
	process.on('exit', remove)
	for (const signal of SIGNALS) process.once(signal, onSignal)

	return () => {
		clearInterval(heartbeat)
		process.off('exit', remove)
		for (const signal of SIGNALS) process.off(signal, onSignal)
		for (const [name, value] of previous) {
			if (value === undefined) delete process.env[name]
			else process.env[name] = value
		}
		remove()
	}
}
