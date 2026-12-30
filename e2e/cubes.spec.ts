/**
 * Browser-level tests for the public cube library (F5-3/5-6/5-7).
 *
 * The server half of the cube library is covered by `scripts/cubes-e2e.mjs`
 * (HTTP only); these specs drive the real UI: publish through the editor,
 * browse `/cubes`, open a detail page, hit the duplicate warning, and confirm
 * the auth gates (publish/upvote verified-only, favourites session-only).
 *
 * Runs against the Playwright `webServer` on 4173; D1 is seeded once by
 * `global-setup.ts` with the `CARDS` from `./helpers`. The fixture CSV only
 * references those seeded ids, so the upload never reaches YGOProDeck. Every
 * context also aborts non-localhost requests (card images live on the public
 * R2 domain), so the suite stays off the network.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BASE, CARDS, signIn, signUpPermanent } from './helpers';

const PERSIST_TO = process.env.WRANGLER_PERSIST_TO;
const persistArgs = PERSIST_TO ? ['--persist-to', PERSIST_TO] : [];

const RUN = Date.now().toString(36);
const FIXTURE = path.resolve('e2e/fixtures/e2e-cube.csv');
/** The fixture's card list as the publish API expects it (order is not hashed). */
const FIXTURE_CARDS = CARDS.map((c, index) => ({ card_id: c.id, index }));

test.beforeAll(() => {
	// Publish duplicates are detected by a global content hash, so a cube left
	// behind by an earlier run would make the first publish a duplicate. Clear
	// this suite's own cubes (children first: FK cascade is not guaranteed).
	const sql = [
		`delete from cube_upvotes where cube_id in (select id from public_cubes where name like 'E2E Browser%')`,
		`delete from cube_favourites where cube_id in (select id from public_cubes where name like 'E2E Browser%')`,
		`delete from cube_launches where cube_id in (select id from public_cubes where name like 'E2E Browser%')`,
		`delete from public_cubes where name like 'E2E Browser%'`
	].join(';\n');
	const file = path.join(tmpdir(), `ygo-cubes-browser-cleanup-${process.pid}.sql`);
	writeFileSync(file, sql);
	const r = spawnSync(
		'pnpm',
		['exec', 'wrangler', 'd1', 'execute', 'ygo-draft', '--local', '--file', file, ...persistArgs],
		{ stdio: 'inherit' }
	);
	if (r.status !== 0) throw new Error(`cube cleanup failed (${r.status})`);
});

/** Abort every non-localhost request (card images) so no test touches the network. */
async function guardNetwork(context: BrowserContext) {
	await context.route('**/*', (route) => {
		const url = new URL(route.request().url());
		if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return route.continue();
		return route.abort();
	});
}

/** Upload the CSV into the landing page's draft form, then publish it as a new cube. */
async function publishViaEditor(page: Page, name: string) {
	await page.goto('/');
	await expect(page.getByTestId('nav-my')).toBeVisible(); // hydrated + session loaded
	await page.locator('#cube-file').setInputFiles(FIXTURE);
	await expect(page.getByTestId('cube-publish')).toBeVisible({ timeout: 20_000 });
	await page.getByTestId('cube-publish').click();
	await expect(page.getByTestId('cube-form')).toBeVisible();
	await page.getByTestId('cube-form-name').fill(name);
	await page.getByTestId('cube-form-submit').click();
}

/** Publish a cube through the API (setup for tests focused on another surface). */
async function publishCubeViaApi(
	context: BrowserContext,
	name: string,
	cards: { card_id: number; index: number }[]
): Promise<string> {
	const res = await context.request.post('/api/cubes', {
		headers: { origin: BASE },
		data: { name, visibility: 'public', cards }
	});
	expect(res.status(), 'api publish').toBe(201);
	return ((await res.json()) as { id: string }).id;
}

// ── Publish → browse → detail ───────────────────────────────────────────────

test('publish a cube in the editor, then find it on /cubes and open its detail', async ({
	browser
}) => {
	const ctx = await browser.newContext();
	await guardNetwork(ctx);
	await signUpPermanent(ctx, `browse-${RUN}@e2e.test`, 'password1234');
	const page = await ctx.newPage();

	await publishViaEditor(page, 'E2E Browser Cube');
	// `onSaved` unmounts the form once the publish request succeeds.
	await expect(page.getByTestId('cube-form')).toHaveCount(0);

	await page.goto('/cubes');
	const card = page.getByTestId('cube-card').filter({ hasText: 'E2E Browser Cube' });
	await expect(card).toBeVisible();
	const href = await card.getByTestId('cube-link').getAttribute('href');
	expect(new URL(href!, page.url()).pathname, 'the card links to the cube detail').toMatch(
		/^\/cubes\/[^/]+$/
	);

	await page.goto(href!);
	await expect(page.getByTestId('cube-name')).toHaveText('E2E Browser Cube');
	await ctx.close();
});

// ── Duplicate warning → publish anyway ──────────────────────────────────────

test('an identical cube warns with a link, then "publish anyway" succeeds', async ({ browser }) => {
	const ctx = await browser.newContext();
	await guardNetwork(ctx);
	await signUpPermanent(ctx, `dup-${RUN}@e2e.test`, 'password1234');
	const page = await ctx.newPage();

	// Guarantee an identical cube exists (test 1 may already have published one).
	const res = await ctx.request.post('/api/cubes', {
		headers: { origin: BASE },
		data: { name: 'E2E Browser Duplicate Base', visibility: 'public', cards: FIXTURE_CARDS }
	});
	const status = res.status();
	expect([201, 409], 'setup publish is new or already a duplicate').toContain(status);
	const existing =
		status === 201
			? { id: ((await res.json()) as { id: string }).id, name: 'E2E Browser Duplicate Base' }
			: ((await res.json()) as { existingCube: { id: string; name: string } }).existingCube;

	await publishViaEditor(page, 'E2E Browser Duplicate UI');
	await expect(page.getByTestId('cube-duplicate-warning')).toBeVisible();
	const link = page.getByTestId('cube-duplicate-link');
	await expect(link).toHaveAttribute('href', `/cubes/${existing.id}`);
	await expect(link).toHaveText(existing.name);

	await page.getByTestId('cube-publish-anyway').click();
	await expect(page.getByTestId('cube-form')).toHaveCount(0);
	await ctx.close();
});

// ── Auth gating ─────────────────────────────────────────────────────────────

test('anonymous sessions may favourite; visitors without a session get the explanatory state', async ({
	browser
}) => {
	const verified = await browser.newContext();
	await guardNetwork(verified);
	await signUpPermanent(verified, `gate-${RUN}@e2e.test`, 'password1234');
	const gateId = await publishCubeViaApi(verified, 'E2E Browser Gate', [
		{ card_id: CARDS[0].id, index: 0 },
		{ card_id: CARDS[1].id, index: 1 }
	]);
	await verified.close();

	const anon = await browser.newContext();
	await guardNetwork(anon);
	await signIn(anon);
	const page = await anon.newPage();

	const publishPosts: string[] = [];
	page.on('request', (r) => {
		if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/cubes')
			publishPosts.push(r.url());
	});

	// Browse: an anonymous session sees the favourites-only switch (a private
	// bookmark needs only a session); the publish hint still shows (verified-only).
	await page.goto('/cubes');
	await expect(
		page.getByText(
			'Publishing and upvoting need an account with a verified email; saving favourites only needs a session.'
		)
	).toBeVisible();
	await expect(page.getByTestId('cubes-favourites')).toBeVisible();

	// Landing page: with a cube loaded, the publish action explains instead of offering the form.
	await page.goto('/');
	await expect(page.getByTestId('nav-my')).toBeVisible();
	await page.locator('#cube-file').setInputFiles(FIXTURE);
	await expect(
		page.getByText("Sign in to publish this cube — you'll need a verified email.")
	).toBeVisible();
	await expect(page.getByTestId('cube-publish')).toHaveCount(0);

	// Detail: the favourite star acts for the anonymous session; upvote stays gated.
	await page.goto(`/cubes/${gateId}`);
	await expect(page.getByTestId('cube-upvote')).toHaveText(
		"Sign in to upvote — you'll need a verified email."
	);
	const favourite = page.getByTestId('cube-favourite');
	await expect(favourite).toHaveAttribute('aria-pressed', 'false');
	await favourite.click();
	await expect(favourite).toHaveAttribute('aria-pressed', 'true');

	expect(publishPosts, 'the gated UI never fires a publish request').toHaveLength(0);
	await anon.close();

	// No session at all: the favourite control explains instead of acting.
	const guest = await browser.newContext();
	await guardNetwork(guest);
	const guestPage = await guest.newPage();
	await guestPage.goto('/cubes');
	await expect(guestPage.getByTestId('cubes-favourites')).toHaveCount(0);
	await guestPage.goto(`/cubes/${gateId}`);
	await expect(guestPage.getByTestId('cube-favourite')).toHaveText('Sign in to save favourites.');
	await guest.close();
});

// ── Detail interactions ─────────────────────────────────────────────────────

test('a verified user upvotes, favourites, and launches a draft from the detail page', async ({
	browser
}) => {
	const ctx = await browser.newContext();
	await guardNetwork(ctx);
	await signUpPermanent(ctx, `detail-${RUN}@e2e.test`, 'password1234');
	const id = await publishCubeViaApi(ctx, 'E2E Browser Detail', [
		{ card_id: CARDS[2].id, index: 0 },
		{ card_id: CARDS[3].id, index: 1 },
		{ card_id: CARDS[4].id, index: 2 }
	]);
	const page = await ctx.newPage();
	await page.goto(`/cubes/${id}`);

	// The verified controls render as buttons, not the "Sign in to …" spans.
	const upvote = page.getByTestId('cube-upvote');
	await expect(upvote).toHaveAttribute('aria-pressed', 'false');
	await expect(page.getByTestId('cube-upvotes')).toHaveText('0 upvotes');
	await upvote.click();
	await expect(page.getByTestId('cube-upvotes')).toHaveText('1 upvotes');
	await expect(upvote).toHaveAttribute('aria-pressed', 'true');

	const favourite = page.getByTestId('cube-favourite');
	await expect(favourite).toHaveAttribute('aria-pressed', 'false');
	await favourite.click();
	await expect(favourite).toHaveAttribute('aria-pressed', 'true');

	await page.getByTestId('cube-draft-cta').click();
	await expect(page).toHaveURL(new RegExp(`\\?cube=${id}$`));
	await expect(page.getByTestId('cube-source-notice')).toContainText('E2E Browser Detail');
	await ctx.close();
});
