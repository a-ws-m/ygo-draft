/**
 * F0 baseline capture: every screen reachable with the existing e2e helpers,
 * each in light + dark, at a desktop (1440×900) and a mobile (390×844) viewport.
 *
 * Runs under `playwright.screens.config.ts` (`pnpm test:screens`) — never the
 * normal suite: the `.capture.ts` suffix is not matched by `playwright.config.ts`,
 * so `pnpm test:e2e` stays at its 12 tests. Writes PNGs to the gitignored
 * `e2e/__screens__/`.
 *
 * Theming mirrors the app: `ThemeChanger` toggles the `.dark` class on
 * `document.documentElement` (the F1 tokens key off it) and persists the choice
 * in `localStorage.storedUseDark`. We set both the same way, so the capture
 * needs no app-side hook (and no reliance on CSS class names for waits — waits
 * use the app's `data-testid` contract).
 */
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BASE, CARDS, createDraft, openDraft, signIn, signUpPermanent } from './helpers';

const PERSIST_TO = process.env.WRANGLER_PERSIST_TO;
const persistArgs = PERSIST_TO ? ['--persist-to', PERSIST_TO] : [];

const DIR = path.resolve('e2e/__screens__');
mkdirSync(DIR, { recursive: true });

// Per-load stamp: keeps the published cube's name (and its author's email) unique
// across runs, so a leftover row in local D1 never collides on a re-run.
const RUN = Date.now().toString(36);

/**
 * Delete a screens-provisioned public cube + its permanent author from local D1.
 *
 * Deleting is chosen over naming the cube under the `E2E Browser%` prefix: that
 * prefix is cleaned only by `cubes.spec.ts`'s own `beforeAll`, so a screens cube
 * left before that suite's first publish would make its fixture publish a 409
 * (the duplicate check hashes card content globally, and the fixture is the same
 * card set). This is self-contained — the capture removes exactly what it made.
 * Children first: SQLite only honours the FK cascades with `foreign_keys=ON`.
 */
function deleteScreensCube(name: string, email: string) {
	const sql = [
		`delete from cube_upvotes where cube_id in (select id from public_cubes where name = '${name}')`,
		`delete from cube_favourites where cube_id in (select id from public_cubes where name = '${name}')`,
		`delete from cube_launches where cube_id in (select id from public_cubes where name = '${name}')`,
		`delete from public_cubes where name = '${name}'`,
		`delete from account where user_id in (select id from user where email = '${email}')`,
		`delete from session where user_id in (select id from user where email = '${email}')`,
		`delete from user where email = '${email}'`
	].join(';\n');
	const file = path.join(tmpdir(), `ygo-screens-cleanup-${process.pid}.sql`);
	writeFileSync(file, sql);
	const r = spawnSync(
		'pnpm',
		['exec', 'wrangler', 'd1', 'execute', 'ygo-draft', '--local', '--file', file, ...persistArgs],
		{ stdio: 'inherit' }
	);
	if (r.status !== 0) throw new Error(`screens cube cleanup failed (${r.status})`);
}

const fileFor = (screen: string, dark: boolean, testInfo: TestInfo) =>
	path.join(
		DIR,
		`${screen}-${dark ? 'dark' : 'light'}${testInfo.project.name === 'mobile' ? '-mobile' : ''}.png`
	);

/** Apply the app's theme mechanism (`.dark` class + persisted flag). */
async function setTheme(page: Page, dark: boolean) {
	await page.evaluate((d) => {
		try {
			localStorage.setItem('storedUseDark', String(d));
		} catch {
			// storage can be unavailable in rare contexts; the class alone suffices
		}
		document.documentElement.classList.toggle('dark', d);
	}, dark);
	// Wait two frames so the class-driven CSS has definitely applied.
	await page.evaluate(
		() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
	);
}

/** Screenshot `page` (or the `el` locator) once per theme. */
async function capture(page: Page, screen: string, testInfo: TestInfo, el?: Locator) {
	for (const dark of [false, true]) {
		await setTheme(page, dark);
		if (el) await el.screenshot({ path: fileFor(screen, dark, testInfo), animations: 'disabled' });
		else
			await page.screenshot({
				path: fileFor(screen, dark, testInfo),
				animations: 'disabled',
				fullPage: true
			});
	}
}

const text = (page: Page, id: string) => page.getByTestId(id).textContent();
const wire = async (page: Page) => JSON.parse((await text(page, 'wire-state')) ?? '{}');

/** Present as 2/2 and ready, then start — mirrors e2e/multiplayer.spec.ts. */
async function startWinston(A: Page, B: Page) {
	await expect(A.getByTestId('draft-ready')).toHaveText('ready');
	await A.getByTestId('start-draft').click();
	await expect.poll(async () => (await wire(A)).draftStarted, { timeout: 15_000 }).toBe(true);
	// The turn holder isn't fixed, so wait until either page shows the picker.
	await expect
		.poll(
			async () =>
				(await A.getByTestId('winston-accept').count()) +
				(await B.getByTestId('winston-accept').count()),
			{ timeout: 15_000 }
		)
		.toBeGreaterThan(0);
}

/** Whichever page currently owns the turn. */
async function pickerPage(A: Page, B: Page, aId: string): Promise<Page> {
	const w = await wire(A);
	return w.participants[w.currentPlayer] === aId ? A : B;
}

/** Drive a 2-player winston micro-draft to its results screen. */
async function playWinston(A: Page, B: Page, aId: string) {
	for (let guard = 0; guard < 60; guard++) {
		if ((await wire(A)).allFinished) break;
		const before = await text(A, 'wire-state');
		const actor = await pickerPage(A, B, aId);
		await actor.getByTestId('winston-accept').click();
		await expect.poll(async () => text(A, 'wire-state'), { timeout: 15_000 }).not.toBe(before);
	}
	await expect(A.getByTestId('results')).toBeVisible();
}

// ── landing / home + login prompt (pre-auth) ────────────────────────────────

test('landing + login prompt (pre-auth)', async ({ browser }, testInfo) => {
	const ctx = await browser.newContext();
	const page = await ctx.newPage();
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Welcome to YGO Draft' })).toBeVisible();
	await capture(page, 'landing', testInfo);

	// Auth is required only for the action: the create-draft action opens the
	// sign-in prompt in a modal (so the first paint carries no captcha).
	await page.getByRole('button', { name: 'Start Draft' }).click();
	await expect(page.getByRole('heading', { name: 'Login to Start Drafting' })).toBeVisible();

	// The LoginPrompt card = the innermost `div` that contains its heading.
	const prompt = page
		.locator('div')
		.filter({ has: page.getByRole('heading', { name: 'Login to Start Drafting' }) })
		.last();
	await capture(page, 'login', testInfo, prompt);
	await ctx.close();
});

// ── create-draft form (cube creator), with a small uploaded cube ────────────

test('create-draft form (uploaded cube)', async ({ browser }, testInfo) => {
	const ctx = await browser.newContext();
	await signIn(ctx);
	const page = await ctx.newPage();
	await page.goto('/');
	const start = page.getByRole('button', { name: 'Start Draft' });
	await expect(start).toBeDisabled(); // nothing uploaded yet

	const csv = CARDS.map((c) => `${c.id},${c.name},Normal Monster,1`).join('\n');
	await page.locator('#cube-file').setInputFiles({
		name: 'e2e-cube.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from(csv)
	});
	// 24 single-copy cards: rochester pool = deck_size × players, so 12 × 2 = 24.
	await page.locator('#drafted-deck-size').fill('12');
	await page.locator('#pack-size').fill('3');
	await expect(start).toBeEnabled();
	await capture(page, 'create-draft', testInfo);
	await ctx.close();
});

// ── draft lobby / waiting room (2 contexts present, pre-start) ─────────────

test('draft lobby (2 players, pre-start)', async ({ browser }, testInfo) => {
	const ctxA = await browser.newContext();
	const ctxB = await browser.newContext();
	await signIn(ctxA);
	const draftId = await createDraft(ctxA, 'winston');
	const A = await openDraft(ctxA, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('1/2');
	await signIn(ctxB);
	const B = await openDraft(ctxB, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('2/2');
	await expect(B.getByTestId('presence-count')).toContainText('2/2');
	await expect(A.getByTestId('draft-ready')).toHaveText('ready');
	await capture(A, 'draft-lobby', testInfo);
	await ctxA.close();
	await ctxB.close();
});

// ── in-draft card selection (started 2-player winston micro-draft) ─────────

test('in-draft card selection (winston)', async ({ browser }, testInfo) => {
	const ctxA = await browser.newContext();
	const ctxB = await browser.newContext();
	const aId = await signIn(ctxA);
	const draftId = await createDraft(ctxA, 'winston');
	const A = await openDraft(ctxA, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('1/2');
	await signIn(ctxB);
	const B = await openDraft(ctxB, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('2/2');
	await startWinston(A, B);

	// Capture the page that actually holds the turn (order is not fixed).
	const picker = await pickerPage(A, B, aId);
	await expect(picker.getByTestId('winston-accept')).toBeVisible();
	await capture(picker, 'draft-selection', testInfo);
	await ctxA.close();
	await ctxB.close();
});

// ── results screen (draft played to completion) ────────────────────────────

test('results screen (played to completion)', async ({ browser }, testInfo) => {
	const ctxA = await browser.newContext();
	const ctxB = await browser.newContext();
	const aId = await signIn(ctxA);
	const draftId = await createDraft(ctxA, 'winston');
	const A = await openDraft(ctxA, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('1/2');
	await signIn(ctxB);
	const B = await openDraft(ctxB, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('2/2');
	await startWinston(A, B);
	await playWinston(A, B, aId);
	await capture(A, 'results', testInfo);
	await ctxA.close();
	await ctxB.close();
});

// ── async draft ────────────────────────────────────────────────────────────

test('async draft', async ({ browser }, testInfo) => {
	const ctx = await browser.newContext();
	await signIn(ctx);
	// 1 player, 24 cards, packs of 3, 1 pick each, target deck 8 → pool covers the slices.
	const res = await ctx.request.post('/api/drafts', {
		headers: { origin: BASE },
		data: {
			draft: {
				draft_method: 'asynchronous',
				pool_size: 24,
				number_of_players: 1,
				pack_size: 3,
				picks_per_pack: 1,
				drafted_deck_size: 8
			},
			cubes: CARDS.slice(0, 24).map((c, index) => ({ card_id: c.id, index }))
		}
	});
	expect(res.status(), 'create async draft').toBe(201);
	const { id } = (await res.json()) as { id: string };

	const page = await ctx.newPage();
	await page.goto(`/async-draft?id=${id}`);
	await expect(page.getByText('Current Pack')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Join Draft' })).toHaveCount(0);
	await capture(page, 'async-draft', testInfo);
	await ctx.close();
});

// ── cube builder (import a list; no verified account needed) ────────────────

test('cube builder (imported cube)', async ({ browser }, testInfo) => {
	const ctx = await browser.newContext();
	await signIn(ctx);
	const page = await ctx.newPage();
	await page.goto('/builder');
	// `nav-my` renders only after the client session has hydrated (auth is
	// initialised in onMount) — the same gate cubes.spec.ts uses before driving
	// the editor, so the file `change` never fires before its handler is bound.
	await expect(page.getByTestId('nav-my')).toBeVisible();

	// Same tiny fixture the create-draft capture uploads: 24 seeded ids, so card
	// bodies hydrate from local D1 and nothing reaches YGOProDeck.
	const csv = CARDS.map((c) => `${c.id},${c.name},Normal Monster,1`).join('\n');
	await page.getByTestId('builder-import-file').setInputFiles({
		name: 'e2e-cube.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from(csv)
	});
	await expect(page.getByTestId('builder-card').first()).toBeVisible({ timeout: 20_000 });
	await capture(page, 'cube-builder', testInfo);
	await ctx.close();
});

// ── account page /my (default tab) ─────────────────────────────────────────

test('account page (default tab)', async ({ browser }, testInfo) => {
	const ctx = await browser.newContext();
	await signIn(ctx);
	const page = await ctx.newPage();
	await page.goto('/my');
	await expect(page.getByTestId('profile-editor')).toBeVisible();
	await capture(page, 'account', testInfo);
	await ctx.close();
});

// ── cube detail page (a freshly published cube) ────────────────────────────

test('cube detail (published cube)', async ({ browser }, testInfo) => {
	const ctx = await browser.newContext();
	// Publishing needs a verified account (`canPublish`), so this signs up a
	// permanent one and flips its verified flag in local D1 — the exact setup
	// e2e/cubes.spec.ts uses. The suffix keeps the email/name unique per project.
	const suffix = `${RUN}-${testInfo.project.name}`;
	const name = `E2E Screens Cube ${suffix}`;
	const email = `screens-detail-${suffix}@e2e.test`;

	try {
		await signUpPermanent(ctx, email, 'password1234');

		// Publish through the API. Duplicate detection hashes the card set
		// globally, so a same-set re-run is allowed explicitly.
		const res = await ctx.request.post('/api/cubes', {
			headers: { origin: BASE },
			data: {
				name,
				visibility: 'public',
				allowDuplicate: true,
				cards: CARDS.map((c, index) => ({ card_id: c.id, index }))
			}
		});
		expect(res.status(), 'publish cube').toBe(201);
		const { id } = (await res.json()) as { id: string };

		const page = await ctx.newPage();
		await page.goto(`/cubes/${id}`);
		await expect(page.getByTestId('cube-name')).toBeVisible();
		await capture(page, 'cube-detail', testInfo);
	} finally {
		// Always remove the cube + author: a leftover cube of this content would
		// otherwise fail cubes.spec.ts's first publish with a 409.
		deleteScreensCube(name, email);
		await ctx.close();
	}
});
