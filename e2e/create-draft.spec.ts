import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { BASE, CARDS, signIn } from './helpers';

interface CreatedDraft {
	draft: {
		status: string;
		draft_method: string;
		pool_size: number;
		number_of_players: number;
		number_of_piles: number | null;
		pack_size: number | null;
		picks_per_pack: number | null;
		drafted_deck_size: number | null;
		participants: string[] | null;
	};
	cubes: {
		index: number;
		card_id: number;
		bundle_parent_index: number | null;
		is_free: boolean;
	}[];
}

const METHODS = ['winston', 'rochester', 'grid', 'asynchronous'] as const;
type Method = (typeof METHODS)[number];

async function fillForm(page: Page, method: Method) {
	// 3×3 Grid needs 27 cards at deck 9 (9 initial + 3 rounds × 3 × 2 players);
	// the 24-card minimum fixtures do not satisfy the form's computed grid pool.
	const cards = method === 'grid' ? [...CARDS, CARDS[0], CARDS[1], CARDS[2]] : CARDS;
	const csv = cards.map((card) => `${card.id},${card.name},Normal Monster,1`).join('\n');
	await page.locator('#draft-method').selectOption(method);
	await page.locator('#cube-file').setInputFiles({
		name: `e2e-${method}.csv`,
		mimeType: 'text/csv',
		buffer: Buffer.from(csv)
	});

	if (method === 'winston') {
		await page.locator('#number-of-piles').fill('3');
		await page.locator('#pool-size').fill('24');
	} else if (method === 'rochester') {
		await page.locator('#pack-size').fill('4');
		await page.locator('#drafted-deck-size').fill('10');
	} else if (method === 'grid') {
		await page.locator('#grid-size').fill('3');
		await page.locator('#drafted-deck-size').fill('9');
	} else {
		await page.locator('#number-of-players').fill('1');
		await page.locator('#pack-size').fill('3');
		await page.locator('#picks-per-pack').fill('1');
		await page.locator('#drafted-deck-size').fill('8');
	}
}

async function readDraft(context: BrowserContext, id: string): Promise<CreatedDraft> {
	const res = await context.request.get(`/api/drafts/${id}`, { headers: { origin: BASE } });
	expect(res.status(), 'read created draft').toBe(200);
	const body = (await res.json()) as CreatedDraft;
	return body;
}

for (const method of METHODS) {
	test(`create form submits a ${method} draft`, async ({ browser }) => {
		const context = await browser.newContext();
		const userId = await signIn(context);
		const page = await context.newPage();
		await page.goto('/');
		// The landing page is prerendered; `nav-my` appears once the client auth
		// store has hydrated, so the form's reactive fields are live.
		await expect(page.getByTestId('nav-my')).toBeVisible();
		await fillForm(page, method);

		const start = page.getByRole('button', { name: 'Start Draft' });
		await expect(start).toBeEnabled();
		await start.click();
		await expect(page).toHaveURL(method === 'asynchronous' ? /\/async-draft\?id=/ : /\/draft\?id=/);
		const id = new URL(page.url()).searchParams.get('id');
		expect(id, 'form navigated with a draft id').toBeTruthy();

		const { draft, cubes } = await readDraft(context, id!);
		const expectedPool = method === 'grid' ? 27 : 24;
		expect(draft.draft_method).toBe(method);
		expect(draft.pool_size).toBe(expectedPool);
		expect(draft.participants).toEqual([userId]);
		const pool = cubes.filter((cube) => cube.bundle_parent_index == null && !cube.is_free);
		expect(pool).toHaveLength(expectedPool);
		expect(pool.map((cube) => cube.index).sort((a, b) => a - b)).toEqual(
			Array.from({ length: expectedPool }, (_, i) => i)
		);

		if (method === 'asynchronous') {
			expect(draft.number_of_players).toBe(1);
			expect(draft.status).toBe('active');
			expect(draft.pack_size).toBe(3);
			expect(draft.picks_per_pack).toBe(1);
			expect(draft.drafted_deck_size).toBe(8);
		} else if (method === 'rochester') {
			expect(draft.number_of_players).toBe(2);
			expect(draft.status).toBe('waiting');
			expect(draft.pack_size).toBe(4);
			expect(draft.drafted_deck_size).toBe(10);
		} else if (method === 'grid') {
			expect(draft.number_of_players).toBe(2);
			expect(draft.status).toBe('waiting');
			expect(draft.number_of_piles).toBe(3);
			expect(draft.drafted_deck_size).toBe(9);
		} else {
			expect(draft.number_of_players).toBe(2);
			expect(draft.status).toBe('waiting');
			expect(draft.number_of_piles).toBe(3);
		}

		await context.close();
	});
}
