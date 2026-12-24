import { cardImageUrl } from '#lib/card-image.ts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { WireCard, WireState } from '../../../worker/draft-engine.ts';
import { customId } from './commands.ts';
import type { CardMeta } from './data.ts';
import {
	cardIdsWithBundles,
	renderAnnouncement,
	renderLfgPost,
	renderResults,
	renderRochesterPack,
	renderTurn,
	renderWinstonPile,
	webUrlFor,
	type DraftSummary,
	type RenderCtx
} from './render.ts';
import {
	ComponentType,
	type DiscordActionRow,
	type DiscordMediaGallery,
	type DiscordTextDisplay,
	type InteractionCallbackData
} from './types.ts';

// Deterministic host so the deep link embedded in every payload is stable.
const HOST = 'https://draft.test';
const DRAFT_ID = '11111111-1111-1111-1111-111111111111';

beforeEach(() => {
	process.env.BETTER_AUTH_URL = HOST;
});

const card = (id: number): WireCard => ({ id, index: id });

/** `Map<id, CardMeta>` for the given ids; `over` supplies per-card metadata. */
function metaMap(
	ids: number[],
	over: (id: number) => Partial<CardMeta> = () => ({})
): Map<number, CardMeta> {
	return new Map(ids.map((id) => [id, { name: `Card ${id}`, type: '', desc: '', ...over(id) }]));
}

function state(over: Partial<WireState> = {}): WireState {
	return {
		draftId: DRAFT_ID,
		draftMethod: 'winston',
		participants: ['u1', 'u2'],
		numberOfPlayers: 2,
		numberOfPiles: 3,
		packSize: 2,
		draftedDeckSize: 5,
		showAllDecks: true,
		started: true,
		finished: false,
		currentPlayer: 0,
		deck: [],
		piles: [],
		currentPileIndex: 0,
		lastAcceptedPile: null,
		rounds: [],
		currentRound: 0,
		currentPackIndex: { 0: 0 },
		selectedPlayers: [],
		grid: [],
		completedPlayers: [],
		draftedDecks: [],
		bundles: {},
		freeCards: [],
		picksMade: [0, 0],
		roundPicks: 0,
		skipNext: [false, false],
		skippingPlayers: [],
		...over
	};
}

function ctx(over: Partial<RenderCtx> = {}): RenderCtx {
	return {
		cardMeta: new Map(),
		mentions: ['<@1>', '<@2>'],
		currentMention: '<@1>',
		draftId: DRAFT_ID,
		webUrl: webUrlFor(DRAFT_ID, 'winston'),
		...over
	};
}

function summary(over: Partial<DraftSummary> = {}): DraftSummary {
	return { method: 'winston', players: 2, poolSize: 600, piles: 3, ...over };
}

const actionRows = (data: InteractionCallbackData): DiscordActionRow[] =>
	(data.components ?? []).filter((c): c is DiscordActionRow => c.type === ComponentType.ACTION_ROW);

const textDisplays = (data: InteractionCallbackData): DiscordTextDisplay[] =>
	(data.components ?? []).filter(
		(c): c is DiscordTextDisplay => c.type === ComponentType.TEXT_DISPLAY
	);

const galleries = (data: InteractionCallbackData): DiscordMediaGallery[] =>
	(data.components ?? []).filter(
		(c): c is DiscordMediaGallery => c.type === ComponentType.MEDIA_GALLERY
	);

const customIds = (data: InteractionCallbackData): string[] =>
	actionRows(data).flatMap((row) =>
		row.components.map((component) => ('custom_id' in component ? component.custom_id : undefined))
	) as string[];

const labels = (data: InteractionCallbackData): (string | undefined)[] =>
	actionRows(data).flatMap((row) =>
		row.components.map((component) => ('label' in component ? component.label : undefined))
	);

/**
 * Every room renderer must respect Discord's legacy-shape limits and carry the deep
 * link. `webUrl` is omitted for the private DM (which carries no link). For a
 * components v2 message the link lives in a Text Display, not `content`.
 */
function checkLimits(data: InteractionCallbackData, webUrl?: string): void {
	if (webUrl) {
		const hay = [data.content ?? '', ...textDisplays(data).map((t) => t.content)].join('\n');
		expect(hay).toContain(webUrl);
	}
	expect((data.content ?? '').length).toBeLessThanOrEqual(2000);
	const embeds = data.embeds ?? [];
	expect(embeds.length).toBeLessThanOrEqual(10);
	for (const embed of embeds) {
		expect((embed.description ?? '').length).toBeLessThanOrEqual(4096);
		for (const field of embed.fields ?? []) {
			expect(field.name.length).toBeLessThanOrEqual(256);
			expect((field.value ?? '').length).toBeLessThanOrEqual(1024);
		}
	}
	// A components v2 message caps at 40 top-level components; galleries at 10 items.
	expect((data.components ?? []).length).toBeLessThanOrEqual(40);
	for (const gallery of galleries(data)) expect(gallery.items.length).toBeLessThanOrEqual(10);
	const rows = actionRows(data);
	expect(rows.length).toBeLessThanOrEqual(5);
	let buttons = 0;
	for (const row of rows) {
		expect(row.components.length).toBeLessThanOrEqual(5);
		for (const component of row.components) {
			buttons += 1;
			if ('label' in component && component.label)
				expect(component.label.length).toBeLessThanOrEqual(80);
		}
	}
	expect(buttons).toBeLessThanOrEqual(25);
}

describe('renderAnnouncement', () => {
	it('renders the cube heading, setup line, deep link, seats and buttons', () => {
		const webUrl = webUrlFor(DRAFT_ID, 'winston');
		const data = renderAnnouncement(DRAFT_ID, webUrl, summary({ cubeName: 'Goat Format Cube' }), {
			joined: 1,
			total: 2
		});
		checkLimits(data, webUrl);
		expect(data.content).toBe(
			`**Goat Format Cube — Winston draft**\n2 players · 600 cards · 3 piles\nPlay on the web: ${webUrl}\n**1/2 seats filled.**`
		);
		expect(customIds(data)).toEqual([customId.join(DRAFT_ID), customId.start(DRAFT_ID)]);
		expect(labels(data)).toEqual(['Join in Discord', 'Start']);
		expect(actionRows(data)[0].components[1].disabled).toBe(true);
	});

	it('falls back to the creator label, then to a bare method heading', () => {
		const webUrl = webUrlFor(DRAFT_ID, 'winston');
		expect(
			renderAnnouncement(DRAFT_ID, webUrl, summary({ name: 'Friday Night' }), {
				joined: 1,
				total: 2
			}).content
		).toBe(
			`**Friday Night — Winston draft**\n2 players · 600 cards · 3 piles\nPlay on the web: ${webUrl}\n**1/2 seats filled.**`
		);
		expect(
			renderAnnouncement(DRAFT_ID, webUrl, summary({ poolSize: null, piles: null }), {
				joined: 1,
				total: 2
			}).content
		).toBe(`**Winston draft**\n2 players\nPlay on the web: ${webUrl}\n**1/2 seats filled.**`);
	});

	it('drops the Start button once the draft has started', () => {
		const webUrl = webUrlFor(DRAFT_ID, 'winston');
		const data = renderAnnouncement(DRAFT_ID, webUrl, summary(), { joined: 2, total: 2 }, true);
		checkLimits(data, webUrl);
		expect(customIds(data)).toEqual([customId.join(DRAFT_ID)]);
	});

	it('rochester: adds the round depths, discards and pool the cube must supply', () => {
		const webUrl = webUrlFor(DRAFT_ID, 'rochester');
		const data = renderAnnouncement(
			DRAFT_ID,
			webUrl,
			summary({
				method: 'rochester',
				players: 4,
				packSize: 15,
				deckSize: 40,
				poolSize: 180,
				piles: null
			}),
			{ joined: 1, total: 4 }
		);
		checkLimits(data, webUrl);
		expect(data.content).toBe(
			`**Rochester draft**\n4 players · 180 cards · 15-card packs · deck 40\n` +
				`Rochester: 14/13/13 picks, 1/2/2 discards, 180 cards needed\n` +
				`Play on the web: ${webUrl}\n**1/4 seats filled.**`
		);
	});
});

describe('renderLfgPost', () => {
	it('renders the heading + setup line + link with one Join button', () => {
		const data = renderLfgPost(DRAFT_ID, HOST, summary({ cubeName: 'Goat Format Cube' }));
		checkLimits(data, HOST);
		expect(data.content).toBe(
			`**Goat Format Cube — Winston draft**\n2 players · 600 cards · 3 piles\nPlay on the web: ${HOST}`
		);
		expect(customIds(data)).toEqual([customId.join(DRAFT_ID)]);
		expect(labels(data)).toEqual(['Join in Discord']);
	});
});

describe('setup line', () => {
	/** The setup line is the middle line of an LFG post (heading / setup / link). */
	const line = (s: DraftSummary): string =>
		renderLfgPost(DRAFT_ID, HOST, s).content?.split('\n')[1] ?? '';

	it('includes only the fields present, per method', () => {
		expect(line(summary({ method: 'grid', piles: 3, poolSize: 200 }))).toBe(
			'2 players · 200 cards · 3×3 grid'
		);
		expect(
			line(
				summary({
					method: 'rochester',
					packSize: 15,
					deckSize: 40,
					poolSize: 300,
					piles: null
				})
			)
		).toBe('2 players · 300 cards · 15-card packs · deck 40');
		expect(
			line(
				summary({ method: 'asynchronous', packSize: 20, deckSize: 5, poolSize: 100, piles: null })
			)
		).toBe('2 players · 100 cards · 20-card packs · deck 5');
		// Absent optional fields drop out of the line entirely.
		expect(line(summary({ poolSize: null, piles: null }))).toBe('2 players');
		expect(line(summary({ method: 'grid', poolSize: null, piles: null }))).toBe('2 players');
	});

	it('pluralises a single player, card and pile', () => {
		expect(line(summary({ players: 1, poolSize: 1, piles: 1 }))).toBe('1 player · 1 card · 1 pile');
	});
});

describe('renderTurn', () => {
	it('winston: the public message names the player and pile, with NO pile contents', () => {
		const piles = [[card(10)], [card(11), card(12)], []];
		const rc = ctx({
			cardMeta: metaMap([10, 11, 12], (id) => ({ desc: `secret text ${id}` }))
		});
		const data = renderTurn(
			state({ piles, currentPileIndex: 1, deck: [card(9)], lastAcceptedPile: 0 }),
			rc
		);
		checkLimits(data, rc.webUrl);

		expect(data.content).toBe(`Waiting for <@1> to take pile 2…\n${rc.webUrl}`);
		expect(data.embeds ?? []).toHaveLength(0);

		// The secrecy invariant that leaked before: no card name, description or image.
		const json = JSON.stringify(data);
		expect(json).not.toContain('Card 10');
		expect(json).not.toContain('Card 11');
		expect(json).not.toContain('Card 12');
		expect(json).not.toContain('secret text');

		// The Accept/Decline buttons stay in the room, targeting the current pile.
		expect(customIds(data).filter((id) => id.startsWith('dw:pick:'))).toHaveLength(1);
		expect(customIds(data)).toEqual([
			customId.winstonPick(1, DRAFT_ID),
			customId.winstonDecline(1, DRAFT_ID)
		]);
		expect(labels(data)).toEqual(['Accept', 'Decline']);
	});

	it('winston: a lone Accept when the pile cannot be declined', () => {
		const rc = ctx();
		const data = renderTurn(state({ piles: [[card(10)], []], currentPileIndex: 0, deck: [] }), rc);
		checkLimits(data, rc.webUrl);
		expect(customIds(data)).toEqual([customId.winstonPick(0, DRAFT_ID)]);
	});

	it('grid: one Take per row and per column', () => {
		const grid = Array.from({ length: 3 }, (_, r) =>
			Array.from({ length: 3 }, (_, c) => card(r * 3 + c))
		);
		const rc = ctx();
		const data = renderTurn(state({ draftMethod: 'grid', grid }), rc);
		checkLimits(data, rc.webUrl);
		expect(customIds(data)).toEqual([
			customId.gridSelect('row', 0, DRAFT_ID),
			customId.gridSelect('row', 1, DRAFT_ID),
			customId.gridSelect('row', 2, DRAFT_ID),
			customId.gridSelect('col', 0, DRAFT_ID),
			customId.gridSelect('col', 1, DRAFT_ID),
			customId.gridSelect('col', 2, DRAFT_ID)
		]);
	});

	it('grid: a ≤3-column board renders a Col/Row matrix that lines up', () => {
		const grid = Array.from({ length: 3 }, (_, r) =>
			Array.from({ length: 3 }, (_, c) => card(r * 3 + c))
		);
		const rc = ctx({
			cardMeta: metaMap(
				grid.flat().map((c) => c.id),
				(id) => ({ name: `Name ${id}` })
			)
		});
		const data = renderTurn(state({ draftMethod: 'grid', grid }), rc);
		checkLimits(data, rc.webUrl);
		const rows = (data.content ?? '')
			.split('```')[1]
			.split('\n')
			.filter((l) => l.length);
		expect(rows).toHaveLength(4); // header + 3 rows
		// Header labels are exactly the Col button labels.
		expect(rows[0].trim().replace(/ +/g, ' ')).toBe('Col 1 Col 2 Col 3');
		for (let r = 0; r < 3; r++) expect(rows[r + 1]).toMatch(new RegExp(`^Row ${r + 1} `));
		// Each cell starts at the same monospace column in every row.
		for (let c = 0; c < 3; c++) {
			const starts = [1, 2, 3].map((r) => rows[r].indexOf(`Name ${(r - 1) * 3 + c}`));
			expect(new Set(starts).size).toBe(1);
		}
	});

	it('grid: a 5x5 board wraps to the row-grouped form, inside the content cap', () => {
		const grid = Array.from({ length: 5 }, (_, r) =>
			Array.from({ length: 5 }, (_, c) => card(500 + r * 5 + c))
		);
		const rc = ctx({
			cardMeta: metaMap(
				grid.flat().map((c) => c.id),
				() => ({ name: 'W'.repeat(30) })
			)
		});
		const data = renderTurn(state({ draftMethod: 'grid', grid }), rc);
		checkLimits(data, rc.webUrl);
		expect((data.content ?? '').length).toBeLessThanOrEqual(2000);
		const rows = (data.content ?? '')
			.split('```')[1]
			.split('\n')
			.filter((l) => l.length);
		expect(rows).toHaveLength(5);
		for (let r = 0; r < 5; r++) expect(rows[r]).toMatch(new RegExp(`^Row ${r + 1}: `));
		expect(data.content ?? '').not.toContain('Col 1'); // no matrix header at this width
	});

	it('rochester: mentions every participant and offers the pack opener', () => {
		const rc = ctx();
		const data = renderTurn(state({ draftMethod: 'rochester', currentRound: 1 }), rc);
		checkLimits(data, rc.webUrl);
		expect(data.content).toContain('<@1> <@2>');
		expect(customIds(data)).toEqual([customId.rochesterOpen(DRAFT_ID)]);
	});

	it('async: a neutral web-only message, not a winston turn with dead buttons', () => {
		const rc = ctx();
		const data = renderTurn(state({ draftMethod: 'asynchronous', piles: [[card(10)], []] }), rc);
		checkLimits(data, rc.webUrl);
		expect(data.content).toBe(`This draft is played on the web: ${rc.webUrl}`);
		expect(data.components ?? []).toHaveLength(0);
	});
});

describe('renderWinstonPile (the private DM)', () => {
	it('one embed per pile card, each with the card image and text', () => {
		const rc = ctx({
			cardMeta: metaMap([11, 12], (id) => ({
				name: `Blue-Eyes ${id}`,
				type: 'Normal Monster',
				desc: `effect of ${id}`
			}))
		});
		const data = renderWinstonPile(
			state({
				piles: [[card(10)], [card(11), card(12)], []],
				currentPileIndex: 1,
				deck: [card(9)]
			}),
			rc
		);
		checkLimits(data); // a DM carries no deep link

		expect(data.content).toBe('Your pile 2 — 2 cards.');
		expect(data.embeds).toHaveLength(2);
		expect(data.embeds?.map((e) => e.image?.url)).toEqual([
			cardImageUrl(11, true),
			cardImageUrl(12, true)
		]);
		const text = (data.embeds ?? []).map((e) => e.description ?? '').join('\n');
		for (const part of ['Blue-Eyes 11', 'Blue-Eyes 12', 'effect of 11', 'effect of 12'])
			expect(text).toContain(part);
		expect(text).not.toContain('Card 10'); // only the current pile

		expect(customIds(data)).toEqual([
			customId.winstonPick(1, DRAFT_ID),
			customId.winstonDecline(1, DRAFT_ID)
		]);
		expect(labels(data)).toEqual(['Accept', 'Decline']);
	});

	it('an empty current pile renders no embed', () => {
		const rc = ctx();
		const data = renderWinstonPile(
			state({ piles: [[], [card(11)]], currentPileIndex: 0, deck: [card(9)] }),
			rc
		);
		checkLimits(data);
		expect(data.content).toBe('Your pile 1 — 0 cards.');
		expect(data.embeds).toEqual([]);
	});
});

describe('renderRochesterPack', () => {
	it('one pick button per card', () => {
		const pack = [card(20), card(21)];
		const rc = ctx({ cardMeta: metaMap([20, 21]) });
		const [data] = renderRochesterPack(pack, rc);
		checkLimits(data, rc.webUrl);
		expect(customIds(data)).toEqual([
			customId.rochesterPick(20, DRAFT_ID),
			customId.rochesterPick(21, DRAFT_ID)
		]);
	});

	it('lists the pack in button order as an aligned, truncated code block', () => {
		const pack = [card(20), card(21), card(22)];
		const rc = ctx({
			cardMeta: metaMap([20, 21, 22], (id) => ({
				name: id === 20 ? 'Blue-Eyes White Dragon' : `Card ${id}`
			}))
		});
		const [data] = renderRochesterPack(pack, rc);
		checkLimits(data, rc.webUrl);
		// Names are truncated to the fixed width and padded, so the two columns
		// line up under the two-button rows.
		expect(data.content).toBe(
			`Your pack has 3 cards — pick one.\n${rc.webUrl}\n` +
				'```\n 1 Blue-Eyes Whi…    2 Card 21\n 3 Card 22\n```'
		);
	});

	it('keeps a 25-card pack block inside the content cap, numbered 1..25', () => {
		const pack = Array.from({ length: 25 }, (_, i) => card(300 + i));
		const rc = ctx({
			cardMeta: metaMap(
				pack.map((c) => c.id),
				() => ({ name: 'W'.repeat(30) })
			)
		});
		const [data] = renderRochesterPack(pack, rc);
		checkLimits(data, rc.webUrl);
		// A >10 pack is components v2: the block lives in the first Text Display.
		const header = textDisplays(data)[0].content;
		const rows = header
			.split('```')[1]
			.split('\n')
			.filter((l) => l.length);
		expect(rows).toHaveLength(13); // 25 cards → 13 two-column rows
		expect(rows[0]).toMatch(/^ 1 \S/);
		expect(rows[12]).toMatch(/^25 \S/);
		// Every row's two name cells start at the same monospace columns.
		const cols = rows.slice(0, 12).map((l) => [l.indexOf('W'), l.lastIndexOf('W') + 1]);
		expect(cols.every(([a, b]) => a === cols[0][0] && b === cols[0][1])).toBe(true);
	});

	it('a >10 pack splits into a v2 art message and a v2 text message', () => {
		const pack = Array.from({ length: 15 }, (_, i) => card(200 + i));
		const rc = ctx({ cardMeta: metaMap(pack.map((c) => c.id)) });
		const messages = renderRochesterPack(pack, rc);
		checkLimits(messages[0], rc.webUrl);
		for (const m of messages.slice(1)) checkLimits(m);
		expect(messages.length).toBe(2); // 15 cards → 1 art message + 1 text message

		const art = messages[0];
		expect(art.flags).toBe(32768); // IS_COMPONENTS_V2
		expect(art.embeds).toBeUndefined();
		expect(art.content).toBeUndefined();
		// 15 cards → 2 galleries of ≤10, each item naming the card.
		const g = galleries(art);
		expect(g).toHaveLength(2);
		expect(g.flatMap((x) => x.items)).toHaveLength(15);
		expect(g[0].items[0].media.url).toBe(cardImageUrl(200, true));
		expect(g[0].items[0].description).toBe('Card 200');
		expect(customIds(art)).toHaveLength(15);

		// The full card text is its own message, with no galleries.
		const text = messages[1];
		expect(text.flags).toBe(32768);
		expect(textDisplays(text).length).toBeGreaterThan(0);
		expect(galleries(text)).toHaveLength(0);
	});
});

describe('renderResults', () => {
	it('lists decks and offers the .ydk download and deck code', () => {
		const decks = [[card(30), card(31)], [card(32)]];
		const rc = ctx({ cardMeta: metaMap([30, 31, 32]) });
		const data = renderResults(state({ finished: true, draftedDecks: decks }), rc);
		checkLimits(data, rc.webUrl);
		expect(customIds(data)).toEqual([customId.ydk(DRAFT_ID), customId.deckCode(DRAFT_ID)]);
		expect(labels(data)).toEqual(['Download my deck (.ydk)', 'Copy deck code']);
	});

	it('withholds every deck’s contents when showAllDecks is false', () => {
		const decks = [[card(30), card(31)], [card(32)]];
		const rc = ctx({ cardMeta: metaMap([30, 31, 32]) });
		const data = renderResults(
			state({ finished: true, draftedDecks: decks, showAllDecks: false }),
			rc
		);
		checkLimits(data, rc.webUrl);
		const json = JSON.stringify(data);
		expect(json).not.toContain('Card 30');
		expect(json).not.toContain('Card 31');
		expect(json).not.toContain('Card 32');
		expect(data.embeds?.every((e) => e.description === 'Deck hidden — use the .ydk button.')).toBe(
			true
		);
	});
});

describe('card descriptions', () => {
	it('winston: the DM shows the current pile card’s full tooltip text', () => {
		const rc = ctx({
			cardMeta: metaMap([40], () => ({
				name: 'Blue-Eyes White Dragon',
				type: 'Normal Monster',
				desc: 'This legendary dragon is a powerful engine of destruction.',
				atk: 3000,
				def: 2500,
				level: 8,
				attribute: 'LIGHT',
				race: 'Dragon',
				archetype: 'Blue-Eyes',
				rarity: 'UR'
			}))
		});
		const data = renderWinstonPile(
			state({ piles: [[card(40)]], currentPileIndex: 0, deck: [card(9)] }),
			rc
		);
		checkLimits(data);
		const text = data.embeds?.[0].description ?? '';
		for (const part of [
			'Blue-Eyes White Dragon',
			'Normal Monster',
			'ATK 3000',
			'DEF 2500',
			'LVL 8',
			'LIGHT',
			'Dragon',
			'Blue-Eyes',
			'UR',
			'This legendary dragon'
		])
			expect(text).toContain(part);
	});

	it('rochester: every card of a 15-card pack carries its text', () => {
		const pack = Array.from({ length: 15 }, (_, i) => card(200 + i));
		const rc = ctx({
			cardMeta: metaMap(
				pack.map((c) => c.id),
				(id) => ({ desc: `effect of ${id}` })
			)
		});
		const messages = renderRochesterPack(pack, rc);
		checkLimits(messages[0], rc.webUrl);
		for (const m of messages.slice(1)) checkLimits(m);
		const text = messages
			.flatMap((m) => textDisplays(m))
			.map((t) => t.content)
			.join('\n');
		for (const c of pack) {
			expect(text).toContain(`Card ${c.id}`);
			expect(text).toContain(`effect of ${c.id}`);
		}
	});

	it('stays within the caps for a 25-card pack of 700-char effects', () => {
		const long = 'x'.repeat(700);
		const pack = Array.from({ length: 25 }, (_, i) => card(300 + i));
		const rc = ctx({
			cardMeta: metaMap(
				pack.map((c) => c.id),
				() => ({ desc: long })
			)
		});
		const messages = renderRochesterPack(pack, rc);
		checkLimits(messages[0], rc.webUrl);
		for (const m of messages.slice(1)) checkLimits(m);
		const text = messages
			.flatMap((m) => textDisplays(m))
			.map((t) => t.content)
			.join('\n');
		for (const c of pack) expect(text).toContain(`Card ${c.id}`);

		// A realistic pile (1–3 cards) also stays inside one embed's description cap.
		const pile = Array.from({ length: 3 }, (_, i) => card(400 + i));
		const pileCtx = ctx({
			cardMeta: metaMap(
				pile.map((c) => c.id),
				() => ({ desc: long })
			)
		});
		checkLimits(
			renderWinstonPile(state({ piles: [pile], currentPileIndex: 0, deck: [card(9)] }), pileCtx)
		);
	});

	it('an empty desc renders the name cleanly, with no dangling separator', () => {
		const rc = ctx({ cardMeta: metaMap([50]) });
		const data = renderWinstonPile(
			state({ piles: [[card(50)]], currentPileIndex: 0, deck: [card(9)] }),
			rc
		);
		expect(data.embeds?.[0].description).toBe('**Card 50**');

		const typed = ctx({ cardMeta: metaMap([51], () => ({ type: 'Normal Monster' })) });
		const other = renderWinstonPile(
			state({ piles: [[card(51)]], currentPileIndex: 0, deck: [card(9)] }),
			typed
		);
		expect(other.embeds?.[0].description).toBe('**Card 51** — Normal Monster');
	});
});

describe('component limits at the extremes', () => {
	it('a >10 pack caps buttons at 25/5 rows, inside the v2 component cap', () => {
		// Rochester packs are the widest button contributor — the winston pile lives
		// in the DM, and a >10 pack is components v2 (galleries + text + buttons).
		const pack = Array.from({ length: 30 }, (_, i) => card(100 + i));
		const rc = ctx();
		const messages = renderRochesterPack(pack, rc);
		checkLimits(messages[0], rc.webUrl);
		for (const m of messages.slice(1)) checkLimits(m);
		const art = messages[0];
		const rows = actionRows(art);
		expect(rows.length).toBe(5);
		expect(rows.flatMap((r) => r.components).length).toBe(25);
		expect((art.components ?? []).length).toBeLessThanOrEqual(40);
		expect(galleries(art)).toHaveLength(3); // 30 cards → 3 galleries of ≤10
	});

	it('a 30x30 grid still fits within the row cap', () => {
		const grid = Array.from({ length: 30 }, (_, r) =>
			Array.from({ length: 30 }, (_, c) => card(r * 30 + c))
		);
		const rc = ctx();
		const data = renderTurn(state({ draftMethod: 'grid', grid }), rc);
		checkLimits(data, rc.webUrl);
		expect((data.components ?? []).length).toBe(5);
		expect(data.embeds).toHaveLength(10);
		// The map block is truncated to the budget, marked with a trailing …
		const rows = (data.content ?? '')
			.split('```')[1]
			.split('\n')
			.filter((l) => l.length);
		expect(rows.at(-1)).toBe('…');
		expect((data.content ?? '').length).toBeLessThanOrEqual(2000);
	});
});

describe('bundle previews', () => {
	const parent = card(10);
	const children = [{ id: 11, index: 100 }, { id: 11, index: 101 }, card(12)];
	const bundles = { 10: children };
	const rc = ctx({ cardMeta: metaMap([10, 11, 12]), bundles, bundleSkipTurn: true });

	it('loads only visible parent and child ids, deduplicated', () => {
		expect(cardIdsWithBundles([parent, card(20)], { ...bundles, 30: [card(99)] })).toEqual([
			10, 11, 12, 20
		]);
	});

	it('shows duplicate attached copies and penalty before Rochester picks', () => {
		const [message] = renderRochesterPack([parent], rc);
		expect(message.embeds?.[0].description).toContain(
			'Bundle (+3 cards) — costs your next pick: Card 11, Card 11, Card 12'
		);
		expect(labels(message)).toEqual(['Bundle (skip next): Card 10']);
		expect(customIds(message)).toEqual([customId.rochesterPick(10, DRAFT_ID)]);
		checkLimits(message, rc.webUrl);
	});

	it('shows bundle contents on the large-pack gallery and pick button', () => {
		const pack = [parent, ...Array.from({ length: 10 }, (_, i) => card(200 + i))];
		const [art, ...details] = renderRochesterPack(pack, rc);
		expect(galleries(art)[0].items[0].description).toContain(
			'costs your next pick: Card 11, Card 11, Card 12'
		);
		expect(labels(art)[0]).toBe('Bundle (skip next): Card 10');
		expect(details.map((x) => JSON.stringify(x)).join('')).toContain('Card 11, Card 11, Card 12');
		checkLimits(art, rc.webUrl);
	});

	it('shows private Winston bundles and public grid bundles without a Rochester penalty', () => {
		const context = ctx({ cardMeta: rc.cardMeta });
		const w = state({ piles: [[parent]], bundles });
		const room = renderTurn(w, context);
		expect(JSON.stringify(room)).not.toContain('Card 11');
		const dm = renderWinstonPile(w, context);
		expect(dm.embeds?.[0].description).toContain('Card 11, Card 11, Card 12');
		expect(dm.embeds?.[0].description).not.toContain('costs your next pick');
		const grid = renderTurn(state({ draftMethod: 'grid', grid: [[parent]], bundles }), context);
		expect(grid.embeds?.[0].fields?.[0].value).toContain('Card 11, Card 11, Card 12');
		expect(grid.embeds?.[0].fields?.[0].value).not.toContain('costs your next pick');
	});
});
