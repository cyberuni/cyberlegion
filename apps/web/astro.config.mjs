import starlight from '@astrojs/starlight'
import { defineConfig } from 'astro/config'
import { previewBase } from './scripts/preview-base.mjs'

export default defineConfig({
	site: 'https://cyberuni.github.io',
	// A PR preview builds under its own base, passed in SITE_BASE. The main deploy sets none.
	base: process.env.SITE_BASE ?? '/cyberlegion',
	integrations: [
		starlight({
			title: 'cyberlegion',
			social: [
				{
					icon: 'github',
					label: 'GitHub',
					href: 'https://github.com/cyberuni/cyberlegion',
				},
			],
			sidebar: [
				{
					label: 'Getting Started',
					items: [
						{ label: 'Introduction', link: '/getting-started/introduction/' },
						{ label: 'Installation', link: '/getting-started/installation/' },
					],
				},
				{
					label: 'Skills',
					items: [
						{ label: 'Overview', link: '/skills/' },
						{ label: 'legate', link: '/skills/legate/' },
						{ label: 'init-cyberlegion', link: '/skills/init-cyberlegion/' },
						{ label: 'manage-inbox', link: '/skills/manage-inbox/' },
					],
				},
				{
					label: 'CLI Reference',
					items: [
						{ label: 'Overview', link: '/cli/' },
						{ label: 'unit', link: '/cli/unit/' },
						{ label: 'project', link: '/cli/project/' },
						{ label: 'service', link: '/cli/service/' },
						{ label: 'mail', link: '/cli/mail/' },
						{ label: 'agent', link: '/cli/agent/' },
						{ label: 'mux', link: '/cli/mux/' },
						{ label: 'attach', link: '/cli/attach/' },
						{ label: 'init', link: '/cli/init/' },
						{ label: 'admin', link: '/cli/admin/' },
					],
				},
				{
					label: 'Concepts',
					items: [
						{ label: 'The Spine', link: '/concepts/spine/' },
						{ label: 'Architecture', link: '/concepts/architecture/' },
						{ label: 'Mail Model', link: '/concepts/mail-model/' },
					],
				},
				{
					label: 'Reference',
					items: [{ label: 'Glossary', link: '/reference/glossary/' }],
				},
			],
			editLink: {
				baseUrl: 'https://github.com/cyberuni/cyberlegion/edit/main/apps/web/',
			},
		}),
		previewBase(),
	],
})
