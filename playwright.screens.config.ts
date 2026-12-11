import { defineConfig } from '@playwright/test';

/**
 * F0 baseline screenshot harness — deliberately separate from the normal suite.
 *
 * Same webServer + D1 seed as `playwright.config.ts`, but only `*.capture.ts`
 * files are collected, so `pnpm test:e2e` (12 tests) is unchanged. Run with
 * `pnpm test:screens`; PNGs land in the gitignored `e2e/__screens__/`.
 */
export default defineConfig({
	webServer: {
		command: 'VITE_E2E=1 npm run build && npm run preview',
		port: 4173,
		// Reuse a server already on 4173 locally; CI always starts fresh.
		reuseExistingServer: !process.env.CI
	},
	use: { baseURL: 'http://localhost:4173' },
	testDir: 'e2e',
	testMatch: '**/*.capture.ts',
	globalSetup: './e2e/global-setup.ts',
	// One worker: the capture drives live drafts through the single dev server.
	workers: 1,
	fullyParallel: false,
	projects: [
		{ name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
		{ name: 'mobile', use: { viewport: { width: 390, height: 844 } } }
	]
});
