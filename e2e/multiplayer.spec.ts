/**
 * Browser-level multiplayer draft tests (P5-T).
 *
 * Two real browser contexts = two players. Every assertion is driven through the
 * UI and reads the hidden `data-testid="wire-state"` element (a canonical,
 * per-context-independent projection of the store) so convergence is checked
 * deterministically after every action.
 *
 * Runs against the existing Playwright `webServer` on 4173 (see
 * `playwright.config.ts`); D1 is seeded once by `global-setup.ts`.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createDraft, openDraft, signIn } from './helpers';

const METHODS = ['winston', 'rochester', 'grid'] as const;
type Method = (typeof METHODS)[number];

interface Session {
	ctxA: BrowserContext;
	ctxB: BrowserContext;
	aId: string;
	bId: string;
	draftId: string;
	A: Page;
	B: Page;
}

const readWire = async (page: Page): Promise<string> =>
	(await page.getByTestId('wire-state').textContent()) ?? '';
const wire = async (page: Page): Promise<any> => JSON.parse(await readWire(page));
const ownPack = async (page: Page): Promise<number[]> =>
	JSON.parse((await page.getByTestId('own-pack').textContent()) ?? '[]');

/** Poll until every context holds a non-trivial, byte-identical wire-state. */
async function expectConverged(pages: Page[], message: string) {
	await expect
		.poll(
			async () => {
				const states = await Promise.all(pages.map(readWire));
				return states[0].length > 5 && states.every((s) => s === states[0]);
			},
			{ timeout: 20_000, message }
		)
		.toBe(true);
}

/** Poll until the contexts converge AND the state has advanced past `before`. */
async function expectProgress(pages: Page[], before: string) {
	await expect
		.poll(
			async () => {
				const states = await Promise.all(pages.map(readWire));
				return states.every((s) => s === states[0]) && states[0] !== before;
			},
			{ timeout: 20_000, message: 'state advances and converges' }
		)
		.toBe(true);
}

/** Create a fresh 2-player draft and connect both browser contexts to it. */
async function setupDraft(browser: Browser, method: Method, showAllDecks = true): Promise<Session> {
	const ctxA = await browser.newContext();
	const ctxB = await browser.newContext();
	const aId = await signIn(ctxA);
	const draftId = await createDraft(ctxA, method, 2, showAllDecks);
	const bId = await signIn(ctxB);
	const A = await openDraft(ctxA, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('1/2');
	const B = await openDraft(ctxB, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('2/2');
	await expect(B.getByTestId('presence-count')).toContainText('2/2');
	return { ctxA, ctxB, aId, bId, draftId, A, B };
}

/** Creator starts the draft; both contexts observe the started state. */
async function startDraft(s: Session) {
	await expect(s.A.getByTestId('draft-ready')).toHaveText('ready');
	await s.A.getByTestId('start-draft').click();
	await expect.poll(async () => (await wire(s.A)).draftStarted, { timeout: 15_000 }).toBe(true);
	await expectConverged([s.A, s.B], 'started');
}

const pageFor = (s: Session, uid: string) => (uid === s.aId ? s.A : s.B);

/** Perform exactly one state-changing pick through the UI for the acting player. */
async function doAction(s: Session, method: Method, w: any) {
	if (method === 'winston') {
		await pageFor(s, w.participants[w.currentPlayer]).getByTestId('winston-accept').click();
		return;
	}
	if (method === 'grid') {
		const actor = pageFor(s, w.participants[w.currentPlayer]);
		const row = w.grid.findIndex((r: unknown[]) => r.some(Boolean));
		await actor.getByTestId(`grid-row-${row}`).click();
		await actor.getByTestId('grid-confirm').click();
		return;
	}
	// rochester: ask each seat's own page for its current pack; the public wire
	// state deliberately contains no packs.
	for (let i = 0; i < w.participants.length; i++) {
		if (w.selectedPlayers.includes(i)) continue;
		const actor = pageFor(s, w.participants[i]);
		const pack = await ownPack(actor);
		if (pack.length === 0) continue;
		await actor.getByTestId(`card-${pack[0]}`).click();
		await actor.getByTestId('card-confirm').click();
		return;
	}
	throw new Error('rochester: no pick available');
}

/** Drive the draft to completion, asserting convergence after every action. */
async function finishDraft(s: Session, method: Method) {
	const pages = [s.A, s.B];
	let guard = 0;
	while (guard++ < 60) {
		const w = await wire(s.A);
		if (w.allFinished) break;
		const before = await readWire(s.A);
		await doAction(s, method, w);
		await expectProgress(pages, before);
	}
	expect(guard, 'draft terminated within bound').toBeLessThan(60);
	for (const p of pages) {
		expect((await wire(p)).allFinished, 'both contexts reached finished').toBe(true);
	}
}

/** Play to the results screen of a draft that opted into showing every deck. */
async function playToCompletion(s: Session, method: Method) {
	await finishDraft(s, method);
	// Results screen: one deck at a time, switched from the sidebar.
	await expect(s.A.getByTestId('results')).toBeVisible();
	await expect(s.A.getByTestId('draft-status')).toContainText('Draft finished');
	await expect(s.A.getByTestId('result-deck-0')).toBeVisible();
	await expect(s.A.locator('[data-testid^="result-deck-"]')).toHaveCount(1);
	await expect(s.A.getByTestId('result-sidebar')).toBeVisible();
	// Deck group: one pile at a time, switched from the sidebar.
	await expect(s.A.getByTestId('result-pile-main')).toBeVisible();
	await s.A.getByTestId('result-pile-extra').click();
	await expect(s.A.getByText(/Extra deck \(/)).toBeVisible();
	await s.A.getByTestId('result-pile-main').click();
	await s.A.getByTestId('result-player-1').click();
	await expect(s.A.getByTestId('result-deck-1')).toBeVisible();
	await expect(s.A.locator('[data-testid^="result-deck-"]')).toHaveCount(1);
	// Any visible deck can be curated locally, so the Deck group follows the deck.
	await expect(s.A.getByTestId('result-pile-main')).toBeVisible();
}

const dispose = async (s: Session) => {
	await s.ctxA.close();
	await s.ctxB.close();
};

// ── Full draft: converge after every action, both reach finished ────────────

for (const method of METHODS) {
	test(`full ${method} draft: 2 clients converge after every action`, async ({ browser }) => {
		const s = await setupDraft(browser, method);
		await startDraft(s);
		const resizer = s.A.locator('[data-pane-resizer]');
		const panes = s.A.locator('[data-pane]');
		const viewport = s.A.viewportSize()!;
		await expect(resizer).toBeVisible();
		const left = (await panes.nth(0).boundingBox())!;
		const right = (await panes.nth(1).boundingBox())!;
		const ratio = left.width / (left.width + right.width);
		expect(ratio).toBeGreaterThan(0.72);
		expect(ratio).toBeLessThan(0.78);
		expect(Math.abs(left.y - right.y)).toBeLessThan(2);

		// At 1024px the deck toolbar must not clip, even at the minimum deck width;
		// below the stacking breakpoint the panes stack.
		await s.A.setViewportSize({ width: 1024, height: 900 });
		await expect(resizer).toBeVisible();
		await resizer.focus();
		await s.A.keyboard.press('Home');
		await s.A.keyboard.press('End');
		await expect
			.poll(() => panes.nth(1).evaluate((el) => el.scrollWidth - el.clientWidth))
			.toBeLessThanOrEqual(1);
		await s.A.keyboard.press('Home');

		await s.A.setViewportSize({ width: 390, height: 900 });
		await expect(resizer).toBeHidden();
		const mobileLeft = (await panes.nth(0).boundingBox())!;
		const mobileRight = (await panes.nth(1).boundingBox())!;
		expect(Math.abs(mobileLeft.x - mobileRight.x)).toBeLessThan(2);
		expect(mobileRight.y).toBeGreaterThan(mobileLeft.y + mobileLeft.height);
		await s.A.setViewportSize(viewport);
		await playToCompletion(s, method);
		await dispose(s);
	});
}

// ── Reconnect: a dropped client resyncs and the draft finishes ──────────────

for (const method of METHODS) {
	test(`reconnect mid-draft resyncs and finishes: ${method}`, async ({ browser }) => {
		const s = await setupDraft(browser, method);
		await startDraft(s);

		// Advance far enough to be genuinely mid-draft (grid finishes in 2 actions).
		for (let i = 0; i < (method === 'grid' ? 1 : 2); i++) {
			const w = await wire(s.A);
			if (w.allFinished) break;
			const before = await readWire(s.A);
			await doAction(s, method, w);
			await expectProgress([s.A, s.B], before);
		}

		const snapshot = await readWire(s.A);
		await s.B.close();
		// Post-start the badge is membership (D1 participants), not watchers: a
		// dropped socket must not change it.
		await expect(s.A.getByTestId('presence-count')).toContainText('2/2 players');

		// Reopen the same user's seat in the same context; it must resync exactly.
		const B2 = await openDraft(s.ctxB, s.draftId);
		await expect
			.poll(async () => (await readWire(B2)) === snapshot, {
				timeout: 15_000,
				message: 'reconnected client resynced to the exact live state'
			})
			.toBe(true);
		await expectConverged([s.A, B2], 'after reconnect');
		s.B = B2;
		await expect(s.A.getByTestId('presence-count')).toContainText('2/2 players');

		await playToCompletion(s, method);
		await dispose(s);
	});
}

// ── Race: simultaneous identical attempts → exactly one wins ────────────────

for (const method of METHODS) {
	test(`race: two clients send the same action at once: ${method}`, async ({ browser }) => {
		const s = await setupDraft(browser, method);
		await startDraft(s);

		const w = await wire(s.A);
		// The acting user is whoever holds the current turn (order is not fixed).
		const actingId = w.participants[w.currentPlayer];
		const actingCtx = actingId === s.aId ? s.ctxA : s.ctxB;
		const actingPage = actingId === s.aId ? s.A : s.B;

		// A second context for the SAME acting user: two tabs both able to act.
		const ctxA2 = await browser.newContext();
		await ctxA2.addCookies(await actingCtx.cookies());
		const A2 = await openDraft(ctxA2, s.draftId);
		await expectConverged([s.A, s.B, A2], 'pre-race');

		const rejections: string[] = [];
		for (const p of [actingPage, A2])
			p.on('console', (m) => {
				if (m.type() === 'error') rejections.push(m.text());
			});

		const ownCards = method === 'rochester' ? await ownPack(actingPage) : [];
		const action =
			method === 'winston'
				? { action: 'pick' }
				: method === 'grid'
					? {
							action: 'grid-select',
							selectionType: 'row',
							index: w.grid.findIndex((r: unknown[]) => r.some(Boolean))
						}
					: { action: 'pick', cardIndex: ownCards[0] };

		const before = await readWire(s.A);
		await Promise.all([
			actingPage.evaluate((a) => (window as any).__draftTest.send(a), action),
			A2.evaluate((a) => (window as any).__draftTest.send(a), action)
		]);

		// One action applied; both states converge (no divergence).
		await expectProgress([s.A, s.B, A2], before);
		// The DO rejected the other attempt on its socket only.
		await expect
			.poll(
				() =>
					rejections.filter((e) => /Not your turn|already selected|Draft is finished/.test(e))
						.length,
				{ timeout: 5000, message: 'exactly one attempt rejected' }
			)
			.toBe(1);

		await ctxA2.close();
		await dispose(s);
	});
}

// ── Results: the "everyone's decks" option is off unless the draft opted in ──

test('results: only your own deck unless the draft opted in', async ({ browser }) => {
	const s = await setupDraft(browser, 'winston', false);
	await startDraft(s);
	await finishDraft(s, 'winston');

	// Off by default, so each viewer sees only their own deck.
	await expect(s.A.getByTestId('results')).toBeVisible();
	await expect(s.A.getByTestId('result-deck-0')).toBeVisible();
	await expect(s.B.getByTestId('result-deck-1')).toBeVisible();
	await expect(s.A.locator('[data-testid^="result-player-"]')).toHaveCount(0);
	await expect(s.B.locator('[data-testid^="result-player-"]')).toHaveCount(0);
	await dispose(s);
});

// ── Presence / capacity ─────────────────────────────────────────────────────
test('waiting room: ready only at full roster; third user refused', async ({ browser }) => {
	const ctxA = await browser.newContext();
	const ctxB = await browser.newContext();
	const ctxC = await browser.newContext();

	await signIn(ctxA);
	const draftId = await createDraft(ctxA, 'winston');

	const A = await openDraft(ctxA, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('1/2');
	await expect(A.getByTestId('draft-ready')).toHaveText('waiting');

	await signIn(ctxB);
	const B = await openDraft(ctxB, draftId);
	await expect(A.getByTestId('presence-count')).toContainText('2/2');
	await expect(B.getByTestId('presence-count')).toContainText('2/2');
	await expect(A.getByTestId('draft-ready')).toHaveText('ready');

	// A third distinct user is refused: the waiting room is full.
	await signIn(ctxC);
	const C = await openDraft(ctxC, draftId);
	await expect(C.getByText('Draft room is full')).toBeVisible();
	await expect(A.getByTestId('presence-count')).toContainText('2/2');
	await expect(B.getByTestId('presence-count')).toContainText('2/2');

	// The lobby lists players by name and marks the viewer's own seat.
	// Exact match: the public footer copy also contains "your".
	await expect(A.getByText('You', { exact: true })).toBeVisible();

	// Start-anyway: a 3-player draft may start early with only the 2 present.
	const ctxCreator = await browser.newContext();
	const ctxGuest = await browser.newContext();
	await signIn(ctxCreator);
	const earlyId = await createDraft(ctxCreator, 'winston', 3);
	const P = await openDraft(ctxCreator, earlyId);
	await expect(P.getByTestId('presence-count')).toContainText('1/3');
	await expect(P.getByTestId('start-anyway')).toHaveCount(0); // one player cannot start

	await signIn(ctxGuest);
	const G = await openDraft(ctxGuest, earlyId);
	await expect(P.getByTestId('presence-count')).toContainText('2/3');
	await expect(P.getByTestId('start-anyway')).toContainText('2/3');

	await P.getByTestId('start-anyway').click();
	await P.getByTestId('start-anyway-confirm').click();
	await expect.poll(async () => (await wire(P)).draftStarted, { timeout: 15_000 }).toBe(true);
	await expectConverged([P, G], 'started early with 2 of 3');

	await ctxCreator.close();
	await ctxGuest.close();

	await ctxA.close();
	await ctxB.close();
	await ctxC.close();
});

// ── Reconnect UX: indicator on a forced drop ────────────────────────────────

test('reconnecting indicator appears on a forced drop and clears on reconnect', async ({
	browser
}) => {
	const s = await setupDraft(browser, 'winston');
	await startDraft(s);

	await s.B.evaluate(() => (window as any).__draftTest.drop());
	await expect(s.B.getByTestId('reconnecting')).toBeVisible();

	// The client retries and recovers to a converged state.
	await expectConverged([s.A, s.B], 'recovered after drop');
	await expect(s.B.getByTestId('reconnecting')).toBeHidden();

	await dispose(s);
});
