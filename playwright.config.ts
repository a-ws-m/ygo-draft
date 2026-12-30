import { defineConfig } from '@playwright/test';

// The integration gate already built once and runs one Worker on 4173; Playwright
// must attach to it instead of building/serving a second copy.
const externalServer = process.env.E2E_EXTERNAL_SERVER === '1';
const baseURL = process.env.BASE_URL ?? 'http://localhost:4173';

export default defineConfig({
	...(externalServer
		? {}
		: {
				webServer: {
					command: 'VITE_E2E=1 npm run build && npm run preview',
					port: 4173,
					// Reuse a server already on 4173 locally instead of hard-failing on
					// a port clash; CI always starts fresh (and must not reuse stale code).
					reuseExistingServer: !process.env.CI
				}
			}),
	use: { baseURL },
	testDir: 'e2e',
	globalSetup: './e2e/global-setup.ts'
});
