// Keeps a PR preview's links inside the preview.
//
// repobuddy's pnpm-pages-preview workflow builds with SITE_BASE=<main base>pr-preview/pr-<n>/. Astro applies
// `base` to its own assets, but not to links written in content, frontmatter or `redirects`. This rewrites
// those in the built pages. Without SITE_BASE it does nothing, so the main build is unchanged.
//
// A link is moved into the preview only when the built site holds its target, so a link to another site on
// the same host (another repository's Pages site) stays as written. List it after the other integrations.
import { existsSync, statSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const TAG = /<(a|area|img|source|link|meta)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g

/** @returns {import('astro').AstroIntegration} */
export function previewBase() {
	const base = process.env.SITE_BASE
	let origin = ''
	return {
		name: 'preview-base',
		hooks: {
			'astro:config:done': ({ config }) => {
				origin = config.site ? new URL(config.site).origin : ''
			},
			'astro:build:done': async ({ dir }) => {
				if (!base) return
				const root = fileURLToPath(dir)
				const main = base.replace(/pr-preview\/pr-\d+\/$/, '')
				const built = (rest) => {
					const file = join(root, decodeURIComponent(rest.split(/[?#]/)[0]))
					if (!existsSync(file)) return false
					return statSync(file).isFile() || existsSync(join(file, 'index.html'))
				}
				const move = (url, tag) => {
					const ownUrl = origin !== '' && url.startsWith(`${origin}/`)
					const path = ownUrl ? url.slice(origin.length) : url
					if (!path.startsWith('/') || path.startsWith('//')) return url
					const prefix = ownUrl ? origin : ''
					if (path.startsWith(base)) {
						// Starlight prefixes `base` to a sidebar link, even one that names another site.
						const rest = path.slice(base.length)
						return tag === 'a' && !built(rest) ? prefix + main + rest : url
					}
					// A link to the base itself may be written without its trailing slash.
					const whole = main !== '/' && path === main.slice(0, -1)
					if (!whole && !path.startsWith(main)) return url
					const rest = whole ? '' : path.slice(main.length)
					return built(rest) ? prefix + base + rest : url
				}
				const rewrite = (tag, name) => {
					if (name === 'meta')
						return tag.replace(/(\bcontent="\d+;\s*url=)([^"]*)/i, (_, head, url) => head + move(url, name))
					// Only the canonical link; Astro already applies `base` to stylesheets and icons.
					if (name === 'link' && !/\brel="canonical"/.test(tag)) return tag
					return tag.replace(/(\s(?:href|src)=")([^"]*)/g, (_, head, url) => head + move(url, name))
				}
				for (const entry of await readdir(root, { recursive: true })) {
					if (!entry.endsWith('.html')) continue
					const file = join(root, entry)
					const html = await readFile(file, 'utf8')
					const next = html.replace(TAG, rewrite)
					if (next !== html) await writeFile(file, next)
				}
			},
		},
	}
}
