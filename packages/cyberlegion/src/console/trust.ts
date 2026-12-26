import type { MuxAdapter, MuxTarget } from 'cyber-mux'
import type { Exec, Harness } from '../identity.ts'
import { readPrompt } from './prompt-guard.ts'

/**
 * One move in answering a trust prompt: press `keys` (or type `text` literally), then, when `until`
 * is set, wait for the screen to match it before the next move. A move whose `until` already
 * matches is skipped rather than repeated, which matters for a list that wraps: a second Down would
 * move the selection back off the trust option.
 */
interface TrustMove {
	keys?: string[]
	text?: string
	until?: RegExp
}

interface TrustPromptShape {
	/** The prompt is on screen when every phrase of any one of these sets is (whitespace-collapsed). */
	markers: string[][]
	/** The moves that accept it. */
	accept: TrustMove[]
}

/**
 * Each harness's folder-trust prompt, as it draws it, and the keys that accept it. Read from Claude
 * Code 2.1.286 and 2.1.358 (which says "repository" instead of "folder" from a worktree or a
 * subfolder), Codex 0.153.4 (and its newer "Trust this folder?" wording), and cursor-agent
 * 2026.09.26, each opened in a real tmux pane on a folder it did not trust.
 *
 * Claude Code lists "No, exit" first and focuses it, so a bare Enter quits the harness. Its accept is
 * therefore Down, a check that the screen shows its "Yes, I trust this …" option selected, and only then
 * Enter. Codex highlights its first option on `1` and confirms on Enter. cursor-agent takes `a`
 * directly.
 */
const TRUST_PROMPTS: Partial<Record<Harness, TrustPromptShape>> = {
	claude: {
		markers: [
			['Quick safety check', 'Yes, I trust this folder'],
			['Trust this folder?', 'Yes, I trust this folder'],
			['Trust this repository?', 'Yes, I trust this repository'],
		],
		accept: [{ keys: ['Down'], until: /❯\s*Yes, I trust this (?:folder|repository)/ }, { keys: ['Enter'] }],
	},
	codex: {
		markers: [
			['Do you trust the contents of this directory?', 'Yes, continue'],
			['Trust this folder?', 'Trust and continue'],
		],
		accept: [{ text: '1', until: /›\s*1\.\s*(?:Yes, continue|Trust and continue)/ }, { keys: ['Enter'] }],
	},
	cursor: {
		markers: [['Workspace Trust Required', 'Trust this workspace']],
		accept: [{ text: 'a' }],
	},
}

const collapse = (s: string): string => s.replace(/\s+/g, ' ')

/** Whether `screen` shows `harness`'s folder-trust prompt. */
export function showsTrustPrompt(harness: Harness, screen: string): boolean {
	const shape = TRUST_PROMPTS[harness]
	if (!shape) return false
	const flat = collapse(screen)
	return shape.markers.some((set) => set.every((phrase) => flat.includes(collapse(phrase))))
}

/** What the pane prints once the harness hands it back to the shell. */
export const HARNESS_EXITED = 'cyberlegion-harness-exited'

/**
 * Typed after the launch command, so a harness that exits for any reason says so on screen; a shell
 * prompt has no wording of its own to look for. The empty quotes keep the typed line from matching.
 */
export const EXIT_ECHO = "; echo cyberlegion-harness-''exited"

/** A dialog's footer, as Claude Code and Codex draw it under a list of choices. */
const DIALOG_FOOTER = /enter (?:to )?(?:confirm|continue|select)\b.*\besc (?:to )?(?:cancel|back|quit|exit)\b/i
const TRUST_QUESTION = /\btrust (?:this|the|these)\b[^?]{0,120}\?/i
const CHOICE = /^[\s│]*(?:[❯›▶>]\s*)?(?:\d\.\s*|\[\w\]\s*)?(?:yes|no|trust|quit|exit)\b/im

/** Why nothing may be typed into a new unit's pane. */
export type Block = 'exited' | 'trust' | 'unrecognized'

const exited = (screen: string): boolean => screen.includes(HARNESS_EXITED)

/**
 * A dialog no marker knows: a list of choices under a dialog footer, or under a question about trust.
 * Read by shape rather than wording, so the next rewording is still not typed into.
 */
function showsUnknownDialog(harness: Harness, screen: string): boolean {
	// An empty input box is a harness waiting for its turn, whatever text is around it.
	if (readPrompt(screen, harness).kind === 'empty') return false
	if (screen.split('\n').some((row) => DIALOG_FOOTER.test(row))) return true
	return TRUST_QUESTION.test(collapse(screen)) && CHOICE.test(screen)
}

/** Whether `screen` is one the first message must not be typed into. */
export function blockedScreen(harness: Harness, screen: string): Block | undefined {
	// The exit first: a harness that quit leaves its dialog on screen above the shell prompt.
	if (exited(screen)) return 'exited'
	if (showsTrustPrompt(harness, screen)) return 'trust'
	return showsUnknownDialog(harness, screen) ? 'unrecognized' : undefined
}

/** What a person is told about a blocked pane. */
export function blockedMessage(block: Block, at: Pick<TrustInput, 'harness' | 'folder' | 'pane'>): string {
	const { harness, folder, pane } = at
	if (block === 'exited') {
		return (
			`${harness} in pane ${pane} exited back to the shell in ${folder}, so spawn sent no first message. ` +
			'A person must read the pane for why, fix that, then remove this unit and spawn again.'
		)
	}
	const what = block === 'trust' ? 'its folder-trust prompt' : 'a dialog spawn does not recognize'
	return (
		`${harness} in pane ${pane} is showing ${what} in ${folder}, so spawn sent no first message. ` +
		'The unit is registered and its brief written; a person must answer it in that pane, then nudge the unit to its brief.'
	)
}

export interface TrustInput {
	harness: Harness
	/** The folder the harness was opened in, named in a report. */
	folder: string
	/** The unit's pane, named in a report so a person can find the prompt. */
	pane: string
	/** `accept` answers the prompt; `ask` leaves it for a person. */
	policy: 'accept' | 'ask'
}

export interface TrustOptions {
	/** Time between screen reads. */
	pollMs?: number
	/** How long to watch for the harness to show a prompt or settle without one. */
	timeoutMs?: number
	/** Equal reads in a row that count as settled. */
	stableReads?: number
	/** Blank reads in a row, from the first, after which the screen is taken as unreadable. */
	blankReads?: number
	/** Wait after the prompt appears before the first key: Claude Code ignores keys pressed right after
	 * its dialog opens. */
	keyDelayMs?: number
	/** Reads allowed for each move to take effect, and for the prompt to clear at the end. */
	attempts?: number
	sleep?: (ms: number) => Promise<void>
}

export type TrustOutcome =
	/** The harness settled on a screen with no trust prompt. */
	| { state: 'none' }
	/** The screen never settled within the timeout; there is no evidence of a prompt either way. */
	| { state: 'unsettled' }
	/** The prompt was on screen and the accept keys cleared it. */
	| { state: 'accepted' }
	/** The prompt is on screen and spawn left it for a person. */
	| { state: 'needs-human'; message: string }
	/** The accept keys were sent and the prompt is still on screen. */
	| { state: 'stuck'; message: string }
	/** The harness handed the pane back to the shell. */
	| { state: 'exited'; message: string }
	/** A dialog with no known accept keys is on screen. */
	| { state: 'unrecognized'; message: string }

type TrustAdapter = Pick<MuxAdapter, 'read' | 'sendKeys' | 'sendText'>

/**
 * Watch a freshly-opened pane until its harness either shows its folder-trust prompt or settles on a
 * screen without one, and answer the prompt by `input.policy`.
 *
 * "Settled" means the screen has changed from its first read (the shell, still showing the launch
 * line while the harness loads) and then read the same `stableReads` times in a row. A harness that
 * never draws within the timeout, or a screen that stays blank for `blankReads` reads, is
 * `unsettled`: no evidence of a prompt, so the caller rings as it would have before. Only the screen is read; no harness config file is consulted, so what counts is
 * what the harness itself decided to show.
 */
export async function answerTrustPrompt(
	adapter: TrustAdapter,
	exec: Exec,
	target: MuxTarget,
	input: TrustInput,
	opts: TrustOptions = {},
): Promise<TrustOutcome> {
	const pollMs = opts.pollMs ?? 500
	const timeoutMs = opts.timeoutMs ?? 20_000
	const stableReads = opts.stableReads ?? 3
	const blankReads = opts.blankReads ?? 6
	const keyDelayMs = opts.keyDelayMs ?? 1_000
	const attempts = opts.attempts ?? 5
	const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
	const read = (): string => {
		try {
			return adapter.read(exec, target).text ?? ''
		} catch {
			return ''
		}
	}
	const shown = (screen: string): boolean => showsTrustPrompt(input.harness, screen)

	const blocked = (state: 'exited' | 'unrecognized'): TrustOutcome => ({ state, message: blockedMessage(state, input) })
	const unknown = (screen: string): boolean => blockedScreen(input.harness, screen) === 'unrecognized'

	const first = read()
	if (exited(first)) return blocked('exited')
	let seen = shown(first)
	let previous = first
	let changed = false
	let same = 1
	for (let waited = 0; !seen && waited < timeoutMs; waited += pollMs) {
		await sleep(pollMs)
		const screen = read()
		if (exited(screen)) return blocked('exited')
		if (shown(screen)) {
			seen = true
			break
		}
		if (screen !== first) changed = true
		same = screen === previous ? same + 1 : 1
		previous = screen
		if (same >= stableReads && unknown(screen)) return blocked('unrecognized')
		if (changed && same >= stableReads) return { state: 'none' }
		// A pane draws its shell at once, so a screen still blank by now is one the backend cannot show.
		if (!changed && first.trim() === '' && same >= blankReads) return { state: 'unsettled' }
	}
	if (!seen) return unknown(previous) ? blocked('unrecognized') : { state: 'unsettled' }

	const where = `${input.harness} in pane ${input.pane} is asking whether to trust ${input.folder}`
	if (input.policy === 'ask') {
		return {
			state: 'needs-human',
			message:
				`${where}. unit spawn does not trust a folder it did not create, so a person must answer that prompt. ` +
				'The unit is registered and its brief written; once the prompt is answered, nudge the unit to its brief.',
		}
	}

	const shape = TRUST_PROMPTS[input.harness]
	if (!shape) return { state: 'unsettled' }

	await sleep(keyDelayMs)
	for (const move of shape.accept) {
		let done = move.until ? move.until.test(read()) : false
		for (let attempt = 0; !done && attempt < attempts; attempt++) {
			if (move.keys) adapter.sendKeys(exec, target, move.keys)
			if (move.text) adapter.sendText(exec, target, move.text)
			await sleep(pollMs)
			done = move.until ? move.until.test(read()) : true
		}
		if (!done) return exited(read()) ? blocked('exited') : stuck(where)
	}
	for (let attempt = 0; attempt < attempts; attempt++) {
		const screen = read()
		if (exited(screen)) return blocked('exited')
		if (!shown(screen)) return { state: 'accepted' }
		await sleep(pollMs)
	}
	return stuck(where)
}

function stuck(where: string): TrustOutcome {
	return {
		state: 'stuck',
		message: `${where}, and the prompt is still showing after spawn sent the keys that accept it. A person must answer it.`,
	}
}
