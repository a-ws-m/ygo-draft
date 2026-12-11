import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// F6 regression guard, folded into the landing smoke test so the suite stays at
// 12 tests. The prerendered landing must carry real head + body (the layout used
// to gate `children` on auth, so index.html shipped as a spinner), and an unknown
// path must be a real 404 — not the SPA soft-200 that served the landing everywhere.
test('home page: complete prerendered landing, unknown paths 404', async ({ page, request }) => {
	await page.goto('/');
	await expect(page.locator('h1')).toBeVisible();

	const html = readFileSync('.svelte-kit/cloudflare/index.html', 'utf8');
	expect(html, 'built index.html has a <title>').toContain('<title');
	expect(html, 'built index.html has the hero H1').toContain('Welcome to YGO Draft');

	const res = await request.get('/definitely-not-a-real-path');
	expect(res.status(), 'unknown path returns 404').toBe(404);
});
