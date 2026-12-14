import { describe, expect, it } from 'vitest';
import { buildDraftPayload } from './draftCreator.ts';

/** One cube entry: `quantity` copies of a card with the given `apiData.type`. */
const card = (id: number, type = 'Effect Monster', quantity = 1) => ({
	id,
	quantity,
	apiData: { type }
});

/** `n` distinct main-deck cards. */
const mainDeck = (n: number) => Array.from({ length: n }, (_, i) => card(i + 1));

const asc = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('buildDraftPayload', () => {
	it('expands by quantity and indexes the pool uniquely as 0..n-1', () => {
		const { draft, cubes } = buildDraftPayload([card(1, 'Effect Monster', 2), card(2)], {
			draftMethod: 'winston',
			poolSize: 3,
			numberOfPlayers: 2
		});

		expect(cubes).toHaveLength(3);
		expect(draft.pool_size).toBe(3);
		expect(cubes.map((c) => c.index).sort((a, b) => a - b)).toEqual(asc(3));
		expect(cubes.filter((c) => c.card_id === 1)).toHaveLength(2);
	});

	it('limits cubes to pool_size and keeps one index per cube', () => {
		const { draft, cubes } = buildDraftPayload(mainDeck(8), {
			draftMethod: 'winston',
			poolSize: 5,
			numberOfPlayers: 2
		});

		expect(cubes).toHaveLength(5);
		expect(draft.pool_size).toBe(5);
		expect(new Set(cubes.map((c) => c.index)).size).toBe(5);
	});

	it('sorts extra-deck-typed cards after main-deck ones when extraDeckAtEnd', () => {
		const extraIds = new Set([2, 4, 6]);
		const cube = [
			card(1, 'Effect Monster'),
			card(2, 'Fusion Monster'),
			card(3, 'Normal Monster'),
			card(4, 'Synchro Monster'),
			card(5, 'Effect Monster'),
			card(6, 'Link Monster')
		];

		const { cubes } = buildDraftPayload(cube, {
			draftMethod: 'rochester',
			poolSize: 6,
			numberOfPlayers: 2,
			packSize: 3,
			extraDeckAtEnd: true
		});

		const isExtra = (c: { card_id: number }) => extraIds.has(c.card_id);
		const firstExtra = cubes.findIndex(isExtra);
		expect(firstExtra).toBeGreaterThan(-1);
		// Everything from the first extra-deck card on is extra-deck.
		for (let i = firstExtra; i < cubes.length; i++) expect(isExtra(cubes[i])).toBe(true);
		expect(cubes.map((c) => c.index).sort((a, b) => a - b)).toEqual(asc(6));
	});

	it('keeps async (no overlap) indexes a contiguous 0-based range', () => {
		const players = 3;
		const packSize = 10;
		const picksPerPack = 1;
		const deckSize = 10;
		const perPlayer = packSize * Math.ceil(deckSize / picksPerPack); // 100
		const total = players * perPlayer;

		const { draft, cubes } = buildDraftPayload(mainDeck(total), {
			draftMethod: 'asynchronous',
			poolSize: total,
			numberOfPlayers: players,
			packSize,
			picksPerPack,
			draftedDeckSize: deckSize
		});

		expect(cubes).toHaveLength(total);
		expect(draft.pool_size).toBe(total);
		expect(cubes.map((c) => c.index).sort((a, b) => a - b)).toEqual(asc(total));
	});

	it('repeats one pool per player for async overlap at the pick-route stride', () => {
		const players = 3;
		const packSize = 10;
		const picksPerPack = 1;
		const deckSize = 10;
		const totalPacks = Math.ceil(deckSize / picksPerPack); // 10
		const stride = packSize * totalPacks; // 100: participant p owns [p*stride, (p+1)*stride)

		const { draft, cubes } = buildDraftPayload(mainDeck(stride), {
			draftMethod: 'asynchronous',
			poolSize: stride * players,
			numberOfPlayers: players,
			packSize,
			picksPerPack,
			draftedDeckSize: deckSize,
			allowOverlap: true
		});

		expect(cubes).toHaveLength(stride * players);
		expect(draft.pool_size).toBe(stride * players);
		const indexes = new Set(cubes.map((c) => c.index));
		expect(indexes.size).toBe(stride * players);
		for (let p = 0; p < players; p++)
			for (let i = 0; i < stride; i++) expect(indexes.has(p * stride + i)).toBe(true);
	});

	it('carries custom_rarity through to the cube wire shape', () => {
		const { cubes } = buildDraftPayload([{ ...card(1), custom_rarity: 'Ultra Rare' }], {
			draftMethod: 'winston',
			poolSize: 1,
			numberOfPlayers: 2
		});
		expect(cubes[0].custom_rarity).toBe('Ultra Rare');
	});
});
