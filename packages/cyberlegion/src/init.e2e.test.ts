import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { CLI_RULES, FORCE_CLOSE_RULE, MAIL_ENVIRONMENT_NOTE } from './permission.ts'

// Exercises `cyberlegion init` end-to-end over the built CLI entrypoint (bin → dist/cli.mjs), the
// same pattern cli.e2e.test.ts uses — an isolated --space hub root per test.
const BIN = fileURLToPath(new URL('../bin/cyberlegion.mjs', import.meta.url))

let space: string
// Claude Code's user config dir, isolated per test so init never reads or writes the real one.
let claudeDir: string
beforeEach(() => {
	space = join(mkdtempSync(join(tmpdir(), 'cl-e2e-init-')), 'hub')
	claudeDir = mkdtempSync(join(tmpdir(), 'cl-e2e-claude-'))
})

// Strip mux + harness-detection env so each test controls detection precisely.
const MUX_ENV_KEYS = [
	'CLAUDE_CODE_SESSION_ID', // the host harness's conversation id keys self-identity (#284)
	'TMUX',
	'TMUX_PANE',
	'HERDR_ENV',
	'HERDR_PANE_ID',
	'CYBER_MUX',
	'CYBER_MUX_PANE',
	'CYBERLEGION_MUX',
	'CYBERLEGION_MUX_PANE',
]
function pathWithoutGrok(path: string): string {
	return path
		.split(':')
		.filter((dir) => dir && !existsSync(join(dir, 'grok')))
		.join(':')
}

function baseEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const merged: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, ...env }
	for (const k of Object.keys(merged)) {
		const isHarnessKey =
			k === 'CLAUDECODE' ||
			k === 'CLAUDE_CODE_ENTRYPOINT' ||
			k.startsWith('CURSOR') ||
			k.startsWith('CODEX') ||
			k.startsWith('GROK')
		if ((MUX_ENV_KEYS.includes(k) || isHarnessKey) && !(k in env)) delete merged[k]
	}
	if (env.PATH === undefined) merged.PATH = pathWithoutGrok(merged.PATH ?? '')
	return merged
}

function legion(args: string[], env: NodeJS.ProcessEnv = {}): string {
	return execFileSync('node', [BIN, ...args, '--space', space], { encoding: 'utf8', env: baseEnv(env) })
}

function legionOut(args: string[], env: NodeJS.ProcessEnv = {}): { stdout: string; stderr: string; status: number } {
	const res = spawnSync('node', [BIN, ...args, '--space', space], { encoding: 'utf8', env: baseEnv(env) })
	return { stdout: res.stdout, stderr: res.stderr, status: res.status ?? 0 }
}

function freshProjectDir(): string {
	return mkdtempSync(join(tmpdir(), 'cl-init-'))
}

const readCfg = (dir: string, rel: string) => JSON.parse(readFileSync(join(dir, rel), 'utf8'))

const PATH_FIRST =
	'if command -v cyberlegion >/dev/null 2>&1; then cyberlegion mail hook --event SessionStart; else npx -y cyberlegion mail hook --event SessionStart; fi'

describe('init resolves the harness and leaves the hook to the plugin where it ships one', () => {
	it('auto-detects claude, writes no project hook, and reports provided by plugin', () => {
		const dir = freshProjectDir()
		const out = legion(['init', '--dir', dir], { CLAUDECODE: '1' })
		expect(existsSync(join(dir, '.claude/settings.json'))).toBe(false)
		expect(out).toContain('provided by plugin')
		expect(out).toContain('harness claude')
	})

	it('codex reports SessionStart as provided by plugin, and no PostToolUse', () => {
		const dir = freshProjectDir()
		const out = JSON.parse(legion(['init', '--agent', 'codex', '--dir', dir, '--format', 'json']))
		expect(out.hooks.map((h: { event: string; status: string }) => [h.event, h.status])).toEqual([
			['SessionStart', 'provided by plugin'],
		])
		expect(existsSync(join(dir, '.codex/hooks.json'))).toBe(false)
	})

	it('auto-detects cursor and registers the PATH-first SessionStart hook, with no PostToolUse', () => {
		const dir = freshProjectDir()
		legion(['init', '--dir', dir], { CURSOR_TRACE_ID: '1' })
		const cfg = readCfg(dir, '.cursor/hooks.json')
		expect(cfg.hooks.sessionStart[0].command).toBe(PATH_FIRST)
		expect(cfg.hooks.PostToolUse).toBeUndefined()
	})
})

describe('init for cursor when the grok executable does not resolve', () => {
	it('init for cursor registers a PATH-first SessionStart hook', () => {
		const dir = freshProjectDir()
		const res = legionOut(['init', '--agent', 'cursor', '--dir', dir])
		expect(res.status).toBe(0)
		expect(res.stdout).toContain('harness cursor')
		expect(res.stderr).not.toMatch(/deprecated/)
		expect(readCfg(dir, '.cursor/hooks.json').hooks.sessionStart).toEqual([{ command: PATH_FIRST }])
	})
})

describe('init installs into the directory named by --dir', () => {
	it('writes into the target directory, not the current one', () => {
		const target = freshProjectDir()
		legion(['init', '--agent', 'cursor', '--dir', target])
		expect(existsSync(join(target, '.cursor/hooks.json'))).toBe(true)
	})
})

describe('an explicit --agent overrides detection', () => {
	it('registers into cursor config even though env would detect claude', () => {
		const dir = freshProjectDir()
		legion(['init', '--agent', 'cursor', '--dir', dir], { CLAUDECODE: '1' })
		expect(existsSync(join(dir, '.cursor/hooks.json'))).toBe(true)
		expect(existsSync(join(dir, '.claude/settings.json'))).toBe(false)
	})
})

describe('an unrecognized --agent is rejected', () => {
	it('throws naming the allowed values', () => {
		const dir = freshProjectDir()
		const res = legionOut(['init', '--agent', 'grok', '--dir', dir])
		expect(res.status).not.toBe(0)
		expect(res.stderr).toMatch(/claude.*cursor.*codex/i)
	})
})

describe('an undetectable harness with no --agent throws rather than guessing', () => {
	it('throws asking for --agent and writes no harness config', () => {
		const dir = freshProjectDir()
		const res = legionOut(['init', '--dir', dir])
		expect(res.status).not.toBe(0)
		expect(res.stderr).toMatch(/--agent/)
		expect(existsSync(join(dir, '.claude'))).toBe(false)
		expect(existsSync(join(dir, '.cursor'))).toBe(false)
		expect(existsSync(join(dir, '.codex'))).toBe(false)
	})
})

describe('init points at owner binding when none is bound', () => {
	it('emits a bind-owner next-step when no standing owner exists', () => {
		const dir = freshProjectDir()
		const res = legionOut(['init', '--agent', 'claude', '--dir', dir])
		expect(res.status).toBe(0)
		expect(res.stderr).toMatch(/unit register --standing/)
		expect(res.stderr).toMatch(/attach/)
	})
})

describe('init emits no bind-owner next-step when a standing owner already exists', () => {
	it('does not advise binding when a standing owner is already present', () => {
		legion(['unit', 'register', '--standing', '--handle', 'legate'])
		const dir = freshProjectDir()
		const res = legionOut(['init', '--agent', 'claude', '--dir', dir])
		expect(res.status).toBe(0)
		expect(res.stderr).not.toMatch(/unit register --standing/)
		expect(res.stderr).not.toMatch(/attach/)
	})
})

describe('init never mints an owner or binds a pane itself', () => {
	it('leaves the registry and main pane untouched after a successful run', () => {
		const dir = freshProjectDir()
		legion(['init', '--agent', 'claude', '--dir', dir])
		const standing = JSON.parse(legion(['unit', 'register', '--standing', '--format', 'json'])) as unknown[]
		expect(standing).toHaveLength(0)
		expect(legion(['attach', '--show'])).toContain('mainPane: none')
	})
})

describe('re-running init does not duplicate the hook entry', () => {
	it('reports already present on the second run', () => {
		const dir = freshProjectDir()
		legion(['init', '--agent', 'cursor', '--dir', dir])
		const second = legion(['init', '--agent', 'cursor', '--dir', dir])
		expect(second).toContain('already present')
		expect(readCfg(dir, '.cursor/hooks.json').hooks.sessionStart).toHaveLength(1)
	})
})

describe('init removes a project hook an earlier init wrote where the plugin ships the hook', () => {
	it('drops the earlier claude entry, keeps an unrelated hook, and reports removed project hook', () => {
		const dir = freshProjectDir()
		mkdirSync(join(dir, '.claude'))
		writeFileSync(
			join(dir, '.claude/settings.json'),
			JSON.stringify({
				hooks: {
					SessionStart: [
						{ hooks: [{ type: 'command', command: 'npx cyberlegion@0.2.0 mail hook --event SessionStart' }] },
						{ hooks: [{ type: 'command', command: 'echo unrelated' }] },
					],
				},
			}),
		)
		const out = legion(['init', '--agent', 'claude', '--dir', dir])
		expect(out).toContain('removed project hook')
		expect(readCfg(dir, '.claude/settings.json').hooks.SessionStart).toEqual([
			{ hooks: [{ type: 'command', command: 'echo unrelated' }] },
		])
	})
})

describe('init --allow-cli adds the cyberlegion permission rule to Claude Code user settings', () => {
	const userSettings = () => join(claudeDir, 'settings.json')

	it('merges the cyberlegion rules into the existing allow list and reports them added', () => {
		writeFileSync(userSettings(), JSON.stringify({ permissions: { allow: ['Bash(git *)'] }, model: 'opus' }))
		const out = JSON.parse(
			legion(['init', '--agent', 'claude', '--dir', freshProjectDir(), '--allow-cli', '--format', 'json']),
		)
		expect(out.permissionRule).toBe('added')
		expect(JSON.parse(readFileSync(userSettings(), 'utf8'))).toEqual({
			permissions: { allow: ['Bash(git *)', ...CLI_RULES] },
			model: 'opus',
		})
	})

	it('is idempotent: a second run reports present and adds no duplicate', () => {
		legion(['init', '--agent', 'claude', '--dir', freshProjectDir(), '--allow-cli'])
		const out = legion(['init', '--agent', 'claude', '--dir', freshProjectDir(), '--allow-cli'])
		expect(out).toContain('permission rule present')
		expect(JSON.parse(readFileSync(userSettings(), 'utf8')).permissions.allow).toEqual(CLI_RULES)
	})

	it('without --allow-cli writes nothing and advises the flag when the rule is missing', () => {
		const res = legionOut(['init', '--agent', 'claude', '--dir', freshProjectDir()])
		expect(res.status).toBe(0)
		expect(res.stdout).toContain('permission rule missing')
		expect(res.stderr).toMatch(/init --allow-cli/)
		expect(existsSync(userSettings())).toBe(false)
	})

	it('refuses to rewrite a malformed settings file and leaves it untouched', () => {
		writeFileSync(userSettings(), '{ not json')
		const res = legionOut(['init', '--agent', 'claude', '--dir', freshProjectDir(), '--allow-cli'])
		expect(res.status).not.toBe(0)
		expect(res.stderr).toMatch(/settings/)
		expect(readFileSync(userSettings(), 'utf8')).toBe('{ not json')
	})

	it('is rejected for a harness other than claude', () => {
		const res = legionOut(['init', '--agent', 'cursor', '--dir', freshProjectDir(), '--allow-cli'])
		expect(res.status).not.toBe(0)
		expect(res.stderr).toMatch(/--allow-cli/)
		expect(existsSync(userSettings())).toBe(false)
	})
})

describe('init --allow-force-close and --mark-mail-local write Claude Code auto-mode entries', () => {
	const userSettings = () => join(claudeDir, 'settings.json')
	const settings = () => JSON.parse(readFileSync(userSettings(), 'utf8'))

	it('reports both auto-mode entries as missing and writes nothing without the flags', () => {
		const out = JSON.parse(legion(['init', '--agent', 'claude', '--dir', freshProjectDir(), '--format', 'json']))
		expect(out.forceCloseRule).toBe('missing')
		expect(out.mailEnvironment).toBe('missing')
		expect(existsSync(userSettings())).toBe(false)
	})

	it('--allow-force-close adds the rule to autoMode.allow after $defaults, keeping the file indentation', () => {
		writeFileSync(userSettings(), `${JSON.stringify({ model: 'opus' }, null, '\t')}\n`)
		const out = JSON.parse(
			legion(['init', '--agent', 'claude', '--dir', freshProjectDir(), '--allow-force-close', '--format', 'json']),
		)
		expect(out.forceCloseRule).toBe('added')
		expect(out.mailEnvironment).toBe('missing')
		expect(readFileSync(userSettings(), 'utf8')).toBe(
			`${JSON.stringify({ model: 'opus', autoMode: { allow: ['$defaults', FORCE_CLOSE_RULE] } }, null, '\t')}\n`,
		)
	})

	it('--mark-mail-local adds the note to autoMode.environment, and a rerun is a no-op', () => {
		legion(['init', '--agent', 'claude', '--dir', freshProjectDir(), '--mark-mail-local'])
		const out = legion(['init', '--agent', 'claude', '--dir', freshProjectDir(), '--mark-mail-local'])
		expect(out).toContain('mail environment present')
		expect(settings().autoMode.environment).toEqual(['$defaults', MAIL_ENVIRONMENT_NOTE])
	})

	it('refuses a malformed autoMode before touching any hook', () => {
		const content = JSON.stringify({ autoMode: { allow: 'x' } })
		writeFileSync(userSettings(), content)
		const dir = freshProjectDir()
		const res = legionOut(['init', '--agent', 'claude', '--dir', dir, '--allow-force-close'])
		expect(res.status).not.toBe(0)
		expect(res.stderr).toMatch(/autoMode\.allow/)
		expect(readFileSync(userSettings(), 'utf8')).toBe(content)
	})

	it.each(['--allow-force-close', '--mark-mail-local'])('%s is rejected for a harness other than claude', (flag) => {
		const res = legionOut(['init', '--agent', 'cursor', '--dir', freshProjectDir(), flag])
		expect(res.status).not.toBe(0)
		expect(res.stderr).toContain(flag)
		expect(existsSync(userSettings())).toBe(false)
	})
})

// spec: init/init.feature — init with the grok harness. `baseEnv` strips every PATH directory that
// holds a `grok`; `withGrok` puts a stub one back for the scenarios whose Given says it resolves.
function withGrok(): NodeJS.ProcessEnv {
	const bin = mkdtempSync(join(tmpdir(), 'cl-e2e-grok-'))
	writeFileSync(join(bin, 'grok'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
	return { PATH: `${bin}:${process.env.PATH ?? ''}` }
}

describe('spec:cyberlegion/init — grok replaces the cursor harness', () => {
	it('init auto-detects a cursor session as grok and says cursor is deprecated when the grok executable resolves', () => {
		const dir = freshProjectDir()
		const res = legionOut(['init', '--dir', dir], { ...withGrok(), CURSOR_TRACE_ID: '1' })
		expect(res.status).toBe(0)
		expect(res.stdout).toContain('harness grok')
		expect(res.stderr).toMatch(/cursor is deprecated/)
		expect(existsSync(join(dir, '.cursor/hooks.json'))).toBe(false)
	})

	it('an unknown --agent is rejected and the allowed names include grok when the grok executable resolves', () => {
		const res = legionOut(['init', '--agent', 'gemini', '--dir', freshProjectDir()], withGrok())
		expect(res.status).not.toBe(0)
		expect(res.stderr).toMatch(/claude \| cursor \| grok \| codex/)
	})

	it('init --agent grok leaves the surfacing hook to the plugin when the grok executable resolves', () => {
		const dir = freshProjectDir()
		const res = legionOut(['init', '--agent', 'grok', '--dir', dir], withGrok())
		expect(res.status).toBe(0)
		expect(existsSync(join(dir, '.grok/hooks.json'))).toBe(false)
		expect(existsSync(join(dir, '.cursor/hooks.json'))).toBe(false)
		expect(res.stdout).toContain('provided by plugin')
		expect(res.stdout).toContain('harness grok')
		expect(res.stderr).not.toMatch(/deprecated/)
	})

	it('init --agent cursor removes an earlier cursor project hook when the grok executable resolves', () => {
		const dir = freshProjectDir()
		mkdirSync(join(dir, '.cursor'))
		writeFileSync(
			join(dir, '.cursor/hooks.json'),
			JSON.stringify({
				version: 1,
				hooks: { sessionStart: [{ command: 'npx cyberlegion mail hook --event SessionStart' }] },
			}),
		)
		const res = legionOut(['init', '--agent', 'cursor', '--dir', dir], withGrok())
		expect(res.status).toBe(0)
		expect(readCfg(dir, '.cursor/hooks.json').hooks.sessionStart ?? []).toEqual([])
		expect(res.stdout).toContain('removed project hook')
		expect(res.stdout).toContain('harness grok')
		expect(res.stderr).toMatch(/cursor is deprecated/)
	})

	it('init --agent cursor resolves to grok and says cursor is deprecated when the grok executable resolves', () => {
		const dir = freshProjectDir()
		const res = legionOut(['init', '--agent', 'cursor', '--dir', dir], withGrok())
		expect(res.status).toBe(0)
		expect(existsSync(join(dir, '.cursor/hooks.json'))).toBe(false)
		expect(res.stdout).toContain('provided by plugin')
		expect(res.stdout).toContain('harness grok')
		expect(res.stderr).toMatch(/cursor is deprecated/)
	})
})

// spec: init/init.feature — the cursor hook scenarios whose Given is that the grok executable does not
// resolve on PATH (`baseEnv` strips it unless a test opts in). Each drives the real `init --agent cursor`.
describe('spec:cyberlegion/init — the cursor hook when the grok executable does not resolve', () => {
	const hookOf = (dir: string): string => readCfg(dir, '.cursor/hooks.json').hooks.sessionStart[0].command
	const pinned = (pin: string) => PATH_FIRST.replace('npx -y cyberlegion', `npx -y cyberlegion@${pin}`)
	const writeHooks = (dir: string, sessionStart: unknown[]) => {
		mkdirSync(join(dir, '.cursor'), { recursive: true })
		writeFileSync(join(dir, '.cursor/hooks.json'), JSON.stringify({ version: 1, hooks: { sessionStart } }))
	}

	it('a failing PATH run of the cursor hook does not also run the npx fallback', () => {
		const dir = freshProjectDir()
		legion(['init', '--agent', 'cursor', '--dir', dir])
		const bin = mkdtempSync(join(tmpdir(), 'cl-e2e-bin-'))
		const marker = join(bin, 'npx-ran')
		for (const [name, body] of [
			['cyberlegion', 'exit 3'],
			['npx', `touch '${marker}'`],
		]) {
			writeFileSync(join(bin, name as string), `#!/bin/sh\n${body}\n`)
			chmodSync(join(bin, name as string), 0o755)
		}
		const res = spawnSync('/bin/sh', ['-c', hookOf(dir)], { env: { PATH: `${bin}:/usr/bin:/bin` } })
		expect(res.status).toBe(3)
		expect(existsSync(marker)).toBe(false)
	})

	it('init registers no PostToolUse hook for cursor, which has no such event', () => {
		const dir = freshProjectDir()
		legion(['init', '--agent', 'cursor', '--dir', dir])
		expect(readCfg(dir, '.cursor/hooks.json').hooks.PostToolUse).toBeUndefined()
	})

	it('init --pin pins only the npx fallback of the cursor hook', () => {
		const dir = freshProjectDir()
		legion(['init', '--agent', 'cursor', '--pin', '0.2.0', '--dir', dir])
		const command = hookOf(dir)
		expect(command).toBe(pinned('0.2.0'))
		expect(command).toContain('then cyberlegion mail hook --event SessionStart;')
	})

	it('init without --pin leaves the cursor fallback unpinned', () => {
		const dir = freshProjectDir()
		legion(['init', '--agent', 'cursor', '--dir', dir])
		expect(hookOf(dir)).toContain('npx -y cyberlegion mail hook --event SessionStart')
		expect(hookOf(dir)).not.toContain('@')
	})

	it.each([
		[
			're-running init over an older cursor hook generation rewrites it in place',
			'npx cyberlegion@0.1.0 mail hook --event SessionStart',
		],
		[
			're-running init over a legacy bare cursor entry rewrites it in place',
			'cyberlegion mail hook --event SessionStart',
		],
	])('%s', (_title, older) => {
		const dir = freshProjectDir()
		writeHooks(dir, [{ command: older }])
		legion(['init', '--agent', 'cursor', '--dir', dir])
		expect(readCfg(dir, '.cursor/hooks.json').hooks.sessionStart).toEqual([{ command: PATH_FIRST }])
	})

	it('re-running init with a different --pin re-pins the cursor hook in place', () => {
		const dir = freshProjectDir()
		legion(['init', '--agent', 'cursor', '--pin', '0.1.0', '--dir', dir])
		legion(['init', '--agent', 'cursor', '--pin', '0.2.0', '--dir', dir])
		expect(readCfg(dir, '.cursor/hooks.json').hooks.sessionStart).toEqual([{ command: pinned('0.2.0') }])
	})

	it("init leaves a cursor hook that is not cyberlegion's untouched", () => {
		const dir = freshProjectDir()
		writeHooks(dir, [{ command: 'echo other' }])
		legion(['init', '--agent', 'cursor', '--dir', dir])
		expect(readCfg(dir, '.cursor/hooks.json').hooks.sessionStart).toEqual([
			{ command: 'echo other' },
			{ command: PATH_FIRST },
		])
	})
})
