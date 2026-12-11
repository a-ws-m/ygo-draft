import { defineConfig } from '@playwright/test';

export default defineConfig({
	webServer: {
		command: 'VITE_E2E=1 npm run build && npm run preview',
		port: 4173,
		// Reuse a server already on 4173 locally instead of hard-failing on a port
		// clash; CI always starts fresh (and must not reuse stale code).
		reuseExistingServer: !process.env.CI
	},
	use: { baseURL: 'http://localhost:4173' },
	testDir: 'e2e',
	globalSetup: './e2e/global-setup.ts'
});
