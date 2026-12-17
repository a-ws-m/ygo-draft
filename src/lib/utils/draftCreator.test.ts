import { describe, expect, it } from 'vitest';
import { rochesterPlan } from './rochester.ts';
import { buildDraftPayload } from './draftCreator.ts';

/** One cube entry: `quantity` copies of a card with the given `apiData.type`. */
const card = (id: number, type = 'Effect Monster', quantity = 1) => ({
	id,
	quantity,
	apiData: { type }
});

/** `n` distinct main-deck cards. */
const mainDeck = (n: number) => Array.from({ length: n }, (_, i) => card(i + 1));

/** One cube row with an archetype; `quantity` copies of `id`. */
const archetypeCard = (id: number, archetype: string, quantity = 1, type = 'Effect Monster') => ({
	id,
	quantity,
	apiData: { type, archetype }
});

/** Deterministic seeded RNG for the collation tests. */
function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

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

	it('fills the rochester plan’s N×R full packs with the fixed rarity counts', () => {
		// N=2, K=4, T=10 -> 3 rounds, poolRequired = 2*4*3 = 24 cards = 6 full packs.
		const players = 2;
		const packSize = 4;
		const plan = rochesterPlan(players, packSize, 10);
		const packs = players * plan.rounds; // 6
		const distribution = {
			commonPerPack: 2,
			rarePerPack: 1,
			superRarePerPack: 1,
			ultraRarePerPack: 0
		};
		const cube = [
			...Array.from({ length: packs * 2 }, (_, i) => ({
				...card(i + 1),
				custom_rarity: 'Common'
			})),
			...Array.from({ length: packs }, (_, i) => ({
				...card(packs * 2 + i + 1),
				custom_rarity: 'Rare'
			})),
			...Array.from({ length: packs }, (_, i) => ({
				...card(packs * 3 + i + 1),
				custom_rarity: 'Super Rare'
			}))
		];

		const { draft, cubes } = buildDraftPayload(cube, {
			draftMethod: 'rochester',
			poolSize: plan.poolRequired,
			packSize,
			draftedDeckSize: 10,
			numberOfPlayers: players,
			rarityDistribution: distribution
		});

		expect(draft.pool_size).toBe(plan.poolRequired);
		expect(cubes).toHaveLength(plan.poolRequired);
		expect(cubes.map((c) => c.index).sort((a, b) => a - b)).toEqual(asc(plan.poolRequired));
		expect(new Set(cubes.map((c) => c.index)).size).toBe(plan.poolRequired);

		const rarity = new Map(cube.map((c) => [c.id, c.custom_rarity]));
		for (let p = 0; p < packs; p++) {
			const pack = cubes.slice(p * packSize, (p + 1) * packSize);
			const count = (r: string) => pack.filter((c) => rarity.get(c.card_id) === r).length;
			expect(count('Common')).toBe(distribution.commonPerPack);
			expect(count('Rare')).toBe(distribution.rarePerPack);
			expect(count('Super Rare')).toBe(distribution.superRarePerPack);
		}
	});

	it('collates by archetype: exactly pool_size, ids and custom_rarity preserved, extra deck last', () => {
		// alpha: 8 copies over 2 distinct; beta: 6 over 2; three filler, one of them Fusion.
		const cube = [
			{ ...archetypeCard(101, 'alpha', 4), custom_rarity: 'Ultra Rare' },
			archetypeCard(102, 'alpha', 4),
			archetypeCard(103, 'beta', 3),
			archetypeCard(104, 'beta', 3),
			card(105),
			card(106),
			card(107, 'Fusion Monster')
		];
		const opts = {
			draftMethod: 'rochester',
			poolSize: 17,
			numberOfPlayers: 2,
			packSize: 8,
			extraDeckAtEnd: true,
			archetypeCollation: 'standard' as const,
			random: mulberry32(9)
		};

		const { draft, cubes } = buildDraftPayload(cube, opts);

		expect(draft.pool_size).toBe(17);
		expect(cubes).toHaveLength(17);
		expect(cubes.map((c) => c.index).sort((a, b) => a - b)).toEqual(asc(17));
		expect(new Set(cubes.map((c) => c.index)).size).toBe(17);

		const counts = new Map<number, number>();
		for (const entry of cubes) counts.set(entry.card_id, (counts.get(entry.card_id) ?? 0) + 1);
		expect(counts).toEqual(
			new Map([
				[101, 4],
				[102, 4],
				[103, 3],
				[104, 3],
				[105, 1],
				[106, 1],
				[107, 1]
			])
		);
		expect(
			cubes.filter((c) => c.card_id === 101).every((c) => c.custom_rarity === 'Ultra Rare')
		).toBe(true);
		expect(cubes[cubes.length - 1].card_id).toBe(107); // extra deck moved last
		expect(cubes.slice(0, -1).some((c) => c.card_id === 107)).toBe(false);

		// Same seed, same pool.
		const second = buildDraftPayload(cube, { ...opts, random: mulberry32(9) });
		expect(second.cubes.map((c) => c.card_id)).toEqual(cubes.map((c) => c.card_id));
	});

	it('prefers archetype collation over a rarity distribution when both are given', () => {
		// Rarity-rate shaping with no rarity data on the cards would throw; archetype wins.
		const cube = [card(1, 'Effect Monster', 4), card(2, 'Effect Monster', 4), card(3), card(4)];
		const { cubes } = buildDraftPayload(cube, {
			draftMethod: 'rochester',
			poolSize: 10,
			numberOfPlayers: 2,
			packSize: 5,
			rarityDistribution: {
				commonPerPack: 0,
				rarePerPack: 0,
				superRarePerPack: 0,
				ultraRarePerPack: 0,
				useRarityRates: true,
				commonRate: 100,
				rareRate: 0,
				superRareRate: 0,
				ultraRareRate: 0
			},
			archetypeCollation: 'light',
			random: mulberry32(1)
		});
		expect(cubes).toHaveLength(10);
	});

	it('appends one attached set per parent copy and one global free set', () => {
		const { draft, cubes } = buildDraftPayload(
			[
				{ id: 1, quantity: 2, apiData: { type: 'Effect Monster' }, index: 0 },
				{
					id: 2,
					quantity: 1,
					apiData: { type: 'Effect Monster' },
					index: 1,
					bundle_parent_index: 0
				},
				{
					id: 3,
					quantity: 1,
					apiData: { type: 'Effect Monster' },
					index: 2,
					is_free: true
				}
			],
			{ draftMethod: 'winston', poolSize: 2, numberOfPlayers: 2 }
		);

		const pool = cubes.filter((card) => card.bundle_parent_index == null && !card.is_free);
		const attached = cubes.filter((card) => card.bundle_parent_index != null);
		const free = cubes.filter((card) => card.is_free);
		expect(pool).toHaveLength(2);
		expect(pool.every((card) => card.card_id === 1)).toBe(true);
		expect(attached).toHaveLength(2);
		expect(new Set(attached.map((card) => card.bundle_parent_index)).size).toBe(2);
		for (const child of attached)
			expect(pool.some((parent) => parent.index === child.bundle_parent_index)).toBe(true);
		expect(free).toHaveLength(1);
		expect(draft.pool_size).toBe(2);
	});

	it('remaps overlap parents per player pool, not by card id', () => {
		const { cubes } = buildDraftPayload(
			[
				{ id: 1, quantity: 1, apiData: { type: 'Effect Monster' }, index: 0 },
				{
					id: 2,
					quantity: 1,
					apiData: { type: 'Effect Monster' },
					index: 1,
					bundle_parent_index: 0
				},
				{
					id: 3,
					quantity: 1,
					apiData: { type: 'Effect Monster' },
					index: 2,
					is_free: true
				}
			],
			{
				draftMethod: 'asynchronous',
				poolSize: 2,
				numberOfPlayers: 2,
				packSize: 1,
				picksPerPack: 1,
				allowOverlap: true
			}
		);

		const parents = cubes.filter(
			(card) => card.card_id === 1 && card.bundle_parent_index == null && !card.is_free
		);
		const attached = cubes.filter((card) => card.bundle_parent_index != null);
		expect(parents).toHaveLength(2);
		expect(attached).toHaveLength(2);
		expect(new Set(attached.map((card) => card.bundle_parent_index)).size).toBe(2);
		for (const child of attached)
			expect(parents.some((parent) => parent.index === child.bundle_parent_index)).toBe(true);
		expect(cubes.filter((card) => card.is_free)).toHaveLength(1);
	});

	it('passes the Rochester sit-out option into the draft row', () => {
		const { draft } = buildDraftPayload([card(1)], {
			draftMethod: 'rochester',
			poolSize: 1,
			numberOfPlayers: 2,
			bundleSkipTurn: true
		});
		expect(draft.bundle_skip_turn).toBe(true);
	});
});
