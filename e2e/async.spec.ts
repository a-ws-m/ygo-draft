import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { BASE, CARDS, signIn } from './helpers';

interface AsyncShape {
	players: number;
	packSize: number;
	picksPerPack: number;
	deckSize: number;
	poolSize: number;
}

/** Create an async draft from the 24-card e2e seed, as the context's signed-in user. */
async function createAsyncDraft(context: BrowserContext, shape: AsyncShape): Promise<string> {
	const res = await context.request.post('/api/drafts', {
		headers: { origin: BASE },
		data: {
			draft: {
				draft_method: 'asynchronous',
				pool_size: shape.poolSize,
				number_of_players: shape.players,
				pack_size: shape.packSize,
				picks_per_pack: shape.picksPerPack,
				drafted_deck_size: shape.deckSize
			},
			cubes: CARDS.slice(0, shape.poolSize).map((card, index) => ({
				card_id: card.id,
				index
			}))
		}
	});
	expect(res.status(), 'create async draft').toBe(201);
	const body = (await res.json()) as { id: string };
	return body.id;
}

async function openAsyncDraft(context: BrowserContext, id: string): Promise<Page> {
	const page = await context.newPage();
	await page.goto(`/async-draft?id=${id}`);
	await expect(page.getByText('Current Pack')).toBeVisible();
	return page;
}

/** Confirm the cards already selected in the current pack. */
async function confirmPicks(page: Page, count: number): Promise<void> {
	const confirm = page.getByRole('button', { name: /Confirm Selection/ });
	await expect(confirm).toBeEnabled();
	const responses = Array.from({ length: count }, () =>
		page.waitForResponse(
			(res) => res.request().method() === 'POST' && new URL(res.url()).pathname.endsWith('/pick')
		)
	);
	await confirm.click();
	for (const response of responses) expect((await response).status()).toBe(200);
}

/** Select `indexes` in the current pack and confirm them together. */
async function pickCards(page: Page, indexes: number[]): Promise<void> {
	for (const index of indexes) await page.getByTestId(`card-${index}`).click();
	await confirmPicks(page, indexes.length);
}

/** Click one card in the current pack and wait for the server pick to succeed. */
async function pickCard(page: Page, index: number): Promise<void> {
	await pickCards(page, [index]);
}

async function readDraft(context: BrowserContext, id: string) {
	const res = await context.request.get(`/api/drafts/${id}`, { headers: { origin: BASE } });
	expect(res.status(), 'read async draft').toBe(200);
	const body = (await res.json()) as {
		draft: { status: string; participants: string[] };
		cubes: {
			index: number;
			owner: string | null;
			picked: boolean;
			bundle_parent_index: number | null;
			is_free: boolean;
		}[];
	};
	return body;
}

test('async draft: a solo player picks through completion and reloads', async ({ browser }) => {
	const ctx = await browser.newContext();
	const userId = await signIn(ctx);
	const id = await createAsyncDraft(ctx, {
		players: 1,
		packSize: 3,
		picksPerPack: 1,
		deckSize: 8,
		poolSize: 24
	});
	const page = await openAsyncDraft(ctx, id);

	for (let pack = 0; pack < 8; pack++) {
		const index = pack * 3;
		await pickCard(page, index);
		if (pack < 7) await expect(page.getByTestId(`card-${index + 3}`)).toBeVisible();
	}

	await expect(page.getByText('Draft Completed!')).toBeVisible();
	await expect(page.getByTestId('result-sidebar')).toBeVisible();
	await expect(page.getByTestId('result-deck-0')).toBeVisible();
	await expect(page.getByTestId('result-pile-main')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('heading', { name: /Side deck/ })).toHaveCount(0);
	await page.getByTestId('result-pile-side').click();
	await expect(page.getByRole('heading', { name: /Side deck/ })).toBeVisible();
	await expect(page.getByRole('heading', { name: /Main deck/ })).toHaveCount(0);
	await page.getByTestId('result-pile-main').click();

	// Move the first main-deck card to the Side deck, then verify the count and
	// browser-local assignment survive a reload.
	const deckPanel = page.getByTestId('result-deck-0');
	await deckPanel.getByRole('button', { name: 'Side', exact: true }).first().click();
	await expect(page.getByTestId('result-pile-side')).toContainText('1');
	await page.getByTestId('result-pile-side').click();
	await expect(page.getByRole('heading', { name: /Side deck \(1\)/ })).toBeVisible();
	await page.reload();
	await expect(page.getByText('Draft Completed!')).toBeVisible();
	await expect(page.getByTestId('result-sidebar')).toBeVisible();
	await expect(page.getByTestId('result-pile-side')).toContainText('1');
	await page.getByTestId('result-pile-side').click();
	await expect(page.getByRole('heading', { name: /Side deck \(1\)/ })).toBeVisible();

	const { draft, cubes } = await readDraft(ctx, id);
	expect(draft.status).toBe('finished');
	expect(draft.participants).toEqual([userId]);
	const picked = cubes.filter((cube) => cube.picked === true);
	expect(picked).toHaveLength(8);
	expect(picked.every((cube) => cube.owner === userId)).toBe(true);
	expect(picked.map((cube) => cube.index)).toEqual([0, 3, 6, 9, 12, 15, 18, 21]);
	await ctx.close();
});

test('async draft: a second player joins mid-draft and both finish independently', async ({
	browser
}) => {
	const ctxA = await browser.newContext();
	const creator = await signIn(ctxA);
	const id = await createAsyncDraft(ctxA, {
		players: 2,
		packSize: 1,
		picksPerPack: 1,
		deckSize: 8,
		poolSize: 24
	});
	const pageA = await openAsyncDraft(ctxA, id);

	// The creator may pick while the second seat is still open.
	await pickCard(pageA, 0);

	const ctxB = await browser.newContext();
	const joiner = await signIn(ctxB);
	const pageB = await ctxB.newPage();
	await pageB.goto(`/async-draft?id=${id}`);
	await expect(pageB.getByText('You are not a participant in this draft')).toBeVisible();
	await pageB.getByRole('button', { name: 'Join Draft' }).click();
	await expect(pageB.getByText('Current Pack')).toBeVisible();
	await expect(pageB.getByTestId('card-8')).toBeVisible();
	await pickCard(pageB, 8);

	for (let index = 1; index < 8; index++) await pickCard(pageA, index);
	for (let index = 9; index < 16; index++) await pickCard(pageB, index);

	await expect(pageA.getByText('Draft Completed!')).toBeVisible();
	await expect(pageB.getByText('Draft Completed!')).toBeVisible();
	await pageA.reload();
	await pageB.reload();
	await expect(pageA.getByText('Draft Completed!')).toBeVisible();
	await expect(pageB.getByText('Draft Completed!')).toBeVisible();

	const { draft } = await readDraft(ctxA, id);
	expect(draft.status).toBe('finished');
	expect([...draft.participants].sort()).toEqual([creator, joiner].sort());
	await ctxA.close();
	await ctxB.close();
});

test('async draft: multi-pick packs cap the final pack at the deck target', async ({ browser }) => {
	const ctxA = await browser.newContext();
	const creator = await signIn(ctxA);
	const id = await createAsyncDraft(ctxA, {
		players: 2,
		packSize: 3,
		picksPerPack: 3,
		deckSize: 8,
		poolSize: 24
	});
	const pageA = await openAsyncDraft(ctxA, id);

	await pickCards(pageA, [0, 1, 2]);
	await expect(pageA.getByTestId('card-3')).toBeVisible();
	await pageA.reload();
	await expect(pageA.getByTestId('card-3')).toBeVisible();

	// One card is not enough for a three-pick pack; the confirm stays disabled.
	await pageA.getByTestId('card-3').click();
	await expect(pageA.getByTestId('card-3')).toHaveClass(/border-\[var\(--primary\)\]/);
	await expect(pageA.getByTestId('card-3')).toHaveClass(/--ty:-6px/);
	const confirm = pageA.getByRole('button', { name: /Confirm Selection/ });
	await expect(confirm).toBeDisabled();
	await pageA.getByTestId('card-4').click();
	await pageA.getByTestId('card-5').click();
	await expect(confirm).toBeEnabled();
	await confirmPicks(pageA, 3);

	// Only two deck slots remain, even though the pack still holds three cards.
	await pickCards(pageA, [6, 7]);
	await expect(pageA.getByText('Draft Completed!')).toBeVisible();

	const ctxB = await browser.newContext();
	const joiner = await signIn(ctxB);
	const pageB = await ctxB.newPage();
	await pageB.goto(`/async-draft?id=${id}`);
	await expect(pageB.getByText('You are not a participant in this draft')).toBeVisible();
	await pageB.getByRole('button', { name: 'Join Draft' }).click();
	await expect(pageB.getByText('Current Pack')).toBeVisible();
	await expect(pageB.getByTestId('card-9')).toBeVisible();
	await pickCards(pageB, [9, 10, 11]);
	await pickCards(pageB, [12, 13, 14]);
	await pickCards(pageB, [15, 16]);
	await expect(pageB.getByText('Draft Completed!')).toBeVisible();

	const { draft, cubes: creatorCubes } = await readDraft(ctxA, id);
	const { cubes: joinerCubes } = await readDraft(ctxB, id);
	expect(draft.status).toBe('finished');
	expect([...draft.participants].sort()).toEqual([creator, joiner].sort());
	const ownPicks = (cubes: typeof creatorCubes, owner: string) =>
		cubes.filter(
			(cube) =>
				cube.picked === true &&
				cube.owner === owner &&
				cube.bundle_parent_index == null &&
				!cube.is_free
		);
	expect(
		ownPicks(creatorCubes, creator)
			.map((cube) => cube.index)
			.sort((a, b) => a - b)
	).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
	expect(
		ownPicks(joinerCubes, joiner)
			.map((cube) => cube.index)
			.sort((a, b) => a - b)
	).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
	expect(ownPicks(creatorCubes, joiner)).toHaveLength(0);
	expect(ownPicks(joinerCubes, creator)).toHaveLength(0);
	await ctxA.close();
	await ctxB.close();
});

test('async draft: a new context with the same session resumes mid-draft', async ({ browser }) => {
	const first = await browser.newContext();
	const userId = await signIn(first);
	const id = await createAsyncDraft(first, {
		players: 1,
		packSize: 3,
		picksPerPack: 1,
		deckSize: 8,
		poolSize: 24
	});
	const firstPage = await openAsyncDraft(first, id);
	await pickCard(firstPage, 0);
	await pickCard(firstPage, 3);
	await pickCard(firstPage, 6);
	const storage = await first.storageState();
	await first.close();

	const resumed = await browser.newContext({ storageState: storage });
	const page = await resumed.newPage();
	await page.goto(`/async-draft?id=${id}`);
	await expect(page.getByText('Current Pack')).toBeVisible();
	await expect(page.getByTestId('card-9')).toBeVisible();

	for (const index of [9, 12, 15, 18, 21]) await pickCard(page, index);
	await expect(page.getByText('Draft Completed!')).toBeVisible();

	const { draft, cubes } = await readDraft(resumed, id);
	expect(draft.status).toBe('finished');
	expect(draft.participants).toEqual([userId]);
	const picked = cubes.filter(
		(cube) => cube.picked === true && cube.bundle_parent_index == null && !cube.is_free
	);
	expect(picked.map((cube) => cube.index)).toEqual([0, 3, 6, 9, 12, 15, 18, 21]);
	expect(picked.every((cube) => cube.owner === userId)).toBe(true);
	await resumed.close();
});

test('async draft: selector/deck split is draggable, persistent and stacks on mobile', async ({
	browser
}) => {
	const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
	await signIn(ctx);
	const id = await createAsyncDraft(ctx, {
		players: 1,
		packSize: 3,
		picksPerPack: 1,
		deckSize: 8,
		poolSize: 24
	});
	const page = await openAsyncDraft(ctx, id);
	const handle = page.locator('[data-pane-resizer]');
	const panes = page.locator('[data-pane]');
	await expect(handle).toBeVisible();

	const box = async (n: number) => (await panes.nth(n).boundingBox())!;
	const ratio = async () => {
		const left = await box(0);
		const right = await box(1);
		return left.width / (left.width + right.width);
	};
	const savedLeft = () =>
		page.evaluate(() => {
			const raw = localStorage.getItem('paneforge:async-draft-split-v2');
			if (!raw) return null;
			const state = JSON.parse(raw) as Record<string, { layout?: number[] }>;
			return Object.values(state)[0]?.layout?.[0] ?? null;
		});

	expect(await ratio()).toBeGreaterThan(0.72);
	expect(await ratio()).toBeLessThan(0.78);

	const initial = await box(0);
	const h = (await handle.boundingBox())!;
	await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
	await page.mouse.down();
	// The deck pane's 25% minimum caps the selector at 75%, so shrink it instead.
	await page.mouse.move(h.x + h.width / 2 - 120, h.y + h.height / 2, { steps: 6 });
	await page.mouse.up();
	// PaneForge debounces localStorage by 100ms; poll instead of sleeping.
	await expect.poll(savedLeft).toBeLessThan(70);
	const dragged = await box(0);
	expect(dragged.width).toBeLessThan(initial.width - 50);
	await page.reload();
	await handle.waitFor({ state: 'visible' });
	expect(Math.abs((await box(0)).width - dragged.width)).toBeLessThan(12);

	await handle.focus();
	const beforeKey = (await savedLeft())!;
	await page.keyboard.press('ArrowLeft');
	await expect.poll(savedLeft).toBeLessThan(beforeKey - 1);
	await page.keyboard.press('Home');
	await expect.poll(ratio).toBeLessThan(0.53);
	await page.keyboard.press('End');
	await expect.poll(ratio).toBeGreaterThan(0.72);
	expect(await ratio()).toBeLessThan(0.78);

	// At 1024px and the 25% deck limit, the deck toolbar must not clip.
	await page.setViewportSize({ width: 1024, height: 900 });
	await page.reload();
	await handle.waitFor({ state: 'visible' });
	const deckOverflow = await panes.nth(1).evaluate((el) => el.scrollWidth - el.clientWidth);
	expect(deckOverflow).toBeLessThanOrEqual(1);

	await page.setViewportSize({ width: 390, height: 900 });
	await page.reload();
	await expect(page.getByText('Current Pack')).toBeVisible();
	await expect(handle).toBeHidden();
	const mobileLeft = await box(0);
	const mobileRight = await box(1);
	expect(Math.abs(mobileLeft.x - mobileRight.x)).toBeLessThan(2);
	expect(mobileRight.y).toBeGreaterThan(mobileLeft.y + mobileLeft.height);
	await ctx.close();
});
