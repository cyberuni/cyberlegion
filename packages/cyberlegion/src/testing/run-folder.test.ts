import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import setup, { pidNamespace, removeStaleRunFolders, stopDescendants } from './run-folder.ts'

/** The id of a process that has already exited. */
function deadPid(): number {
	return spawnSync(process.execPath, ['-e', '']).pid
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch {
		return false
	}
}

describe('removeStaleRunFolders', () => {
	let dir: string

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'sweep-'))
	})
	afterEach(() => {
		rmSync(dir, { recursive: true, force: true })
	})

	function folder(name: string): string {
		const path = join(dir, name)
		mkdirSync(path)
		writeFileSync(join(path, 'left-behind'), '')
		return path
	}

	function age(path: string, ms: number): void {
		const then = new Date(Date.now() - ms)
		utimesSync(path, then, then)
	}

	it('removes the folder of a run that is gone, at once', () => {
		const killed = folder(`clr-${pidNamespace()}-${deadPid()}-abc123`)
		removeStaleRunFolders(dir)
		expect(existsSync(killed)).toBe(false)
	})

	it('keeps the folder of a run still going, however old', () => {
		const running = folder(`clr-${pidNamespace()}-${process.pid}-abc123`)
		age(running, 48 * 60 * 60 * 1000)
		removeStaleRunFolders(dir)
		expect(existsSync(running)).toBe(true)
	})

	// A process in another PID namespace looks gone from here, so only age can tell.
	it('keeps a recently used folder from another PID namespace', () => {
		const foreign = folder(`clr-other-${deadPid()}-abc123`)
		removeStaleRunFolders(dir)
		expect(existsSync(foreign)).toBe(true)
	})

	it('removes a folder from another PID namespace that is no longer in use', () => {
		const foreign = folder(`clr-other-${deadPid()}-abc123`)
		age(foreign, 2 * 60 * 60 * 1000)
		removeStaleRunFolders(dir)
		expect(existsSync(foreign)).toBe(false)
	})

	it('leaves everything it did not make', () => {
		const others = [folder('cl-primary-abc123'), folder(`clr-${deadPid()}`)]
		for (const other of others) age(other, 48 * 60 * 60 * 1000)
		removeStaleRunFolders(dir)
		expect(others.map((other) => existsSync(other))).toEqual([true, true])
	})
})

describe('stopDescendants', () => {
	// A CLI a test spawned can outlive a signalled run and write its hub again after the removal.
	it('stops the processes a process started, at any depth, and not the process itself', async () => {
		const idle = 'setInterval(() => {}, 1000)'
		const script = `
			const { spawn } = require('node:child_process')
			const child = spawn(process.execPath, ['-e', ${JSON.stringify(idle)}], { stdio: 'ignore' })
			console.log(child.pid)
			${idle}
		`
		const parent = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] })
		const grandchild = Number(await new Promise((resolve) => parent.stdout.once('data', resolve)))
		try {
			stopDescendants(parent.pid as number)
			await expect.poll(() => isAlive(grandchild)).toBe(false)
			expect(isAlive(parent.pid as number)).toBe(true)
		} finally {
			parent.kill('SIGKILL')
		}
	})
})

describe('run folder setup', () => {
	const VARS = ['TMPDIR', 'TMP', 'TEMP', 'CYNAPSE_HOME', 'CYBER_MUX_STATE_DIR']
	const current = () => VARS.map((name) => process.env[name])

	it('confines temp files and tool state to one folder, then removes it and restores the env', () => {
		const before = current()
		const teardown = setup()
		const folder = tmpdir()
		try {
			expect(process.env.TMP).toBe(folder)
			expect(process.env.TEMP).toBe(folder)
			expect(dirname(process.env.CYNAPSE_HOME as string)).toBe(folder)
			expect(dirname(process.env.CYBER_MUX_STATE_DIR as string)).toBe(folder)
		} finally {
			teardown()
		}
		expect(existsSync(folder)).toBe(false)
		expect(current()).toEqual(before)
	})

	it('runs every test inside a run folder', () => {
		expect(tmpdir()).toMatch(/clr-[0-9a-z]+-\d+-[A-Za-z0-9]{6}$/)
		expect(dirname(process.env.CYNAPSE_HOME as string)).toBe(tmpdir())
		expect(dirname(process.env.CYBER_MUX_STATE_DIR as string)).toBe(tmpdir())
	})
})
