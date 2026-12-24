import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		include: ['src/**/*.test.ts'],
		// One temp folder per run, holding the tests' temp files and the cynapse and cyber-mux homes.
		globalSetup: ['src/testing/run-folder.ts'],
	},
})
