import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		include: ['src/**/*.test.ts'],
		// Git calls made by tests, and by the processes they start, ignore the machine's git config.
		setupFiles: ['@repobuddy/vitest/setup/git'],
		// One temp folder per run, holding the tests' temp files and the cynapse and cyber-mux homes.
		globalSetup: ['src/testing/run-folder.ts'],
	},
})
