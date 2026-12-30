import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	draft: null as Record<string, unknown> | null,
	cubes: [] as Record<string, unknown>[]
}));

vi.mock('#lib/api/index.ts', () => ({
	getDraft: async () => ({ draft: h.draft, cubes: h.cubes })
}));

vi.mock('#lib/services/cardService.ts', async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		fetchCardData: async (ids: number[]) => ({
			cards: ids.map((id) => ({
				id,
				name: `Card ${id}`,
				type: 'Normal Monster',
				api_data: {
					type: 'Normal Monster',
					desc: '',
					atk: 1000,
					def: 1000,
					level: 4,
					race: 'Warrior',
					attribute: 'LIGHT',
					archetype: null,
					misc_info: [{ md_rarity: 'Common' }]
				}
			})),
			error: null
		})
	};
});

import { loadAsyncDraft } from './asyncDraftManager.ts';

const draft = (over: Record<string, unknown> = {}) => ({
	id: 'draft-1',
	created_at: 0,
	created_by: 'u1',
	participants: ['u1', 'u2'],
	status: 'active',
	draft_method: 'asynchronous',
	pool_size: 24,
	number_of_players: 2,
	number_of_piles: null,
	pack_size: 3,
	drafted_deck_size: 8,
	picks_per_pack: 2,
	show_all_decks: false,
	bundle_skip_turn: false,
	name: null,
	source_cube_id: null,
	...over
});

const cube = (index: number, over: Record<string, unknown> = {}) => ({
	id: index + 1,
	draft_id: 'draft-1',
	card_id: index + 1,
	index,
	owner: null,
	picked: false,
	custom_rarity: null,
	bundle_parent_index: null,
	is_free: false,
	...over
});

const table = () => Array.from({ length: 24 }, (_, index) => cube(index));
const indexes = (cards: { card_index: number }[]) => cards.map((card) => card.card_index);

describe('loadAsyncDraft', () => {
	it('opens the first pack with the full per-pack pick count', async () => {
		h.draft = draft();
		h.cubes = table();
		const state = await loadAsyncDraft('draft-1', 'u1');
		expect(indexes(state.currentPack)).toEqual([0, 1, 2]);
		expect(state.currentPackNumber).toBe(1);
		expect(state.totalPacks).toBe(4);
		expect(state.picksRemainingInPack).toBe(2);
		expect(state.poolPickCount).toBe(0);
		expect(state.completed).toBe(false);
	});

	it('advances to the next pack only after both picks are made', async () => {
		h.draft = draft();
		h.cubes = table();
		h.cubes[0] = cube(0, { picked: true, owner: 'u1' });
		h.cubes[1] = cube(1, { picked: true, owner: 'u1' });
		const state = await loadAsyncDraft('draft-1', 'u1');
		expect(indexes(state.currentPack)).toEqual([3, 4, 5]);
		expect(state.currentPackNumber).toBe(2);
		expect(state.picksRemainingInPack).toBe(2);
		expect(state.poolPickCount).toBe(2);
	});

	it('starts participant 1 at their own slice', async () => {
		h.draft = draft();
		h.cubes = table();
		const state = await loadAsyncDraft('draft-1', 'u2');
		expect(indexes(state.currentPack)).toEqual([12, 13, 14]);
		expect(state.currentPackNumber).toBe(1);
	});

	it('shows attached and free rows without advancing the pack counter', async () => {
		h.draft = draft();
		h.cubes = [
			...table(),
			cube(24, { is_free: true, card_id: 900 }),
			cube(25, { bundle_parent_index: 0, card_id: 901, picked: true, owner: 'u1' })
		];
		h.cubes[0] = cube(0, { picked: true, owner: 'u1' });
		h.cubes[1] = cube(1, { picked: true, owner: 'u1' });
		const state = await loadAsyncDraft('draft-1', 'u1');
		expect(indexes(state.currentPack)).toEqual([3, 4, 5]);
		expect(state.poolPickCount).toBe(2);
		expect(state.pickedCards.some((card) => card.card_index === 24 && card.is_free)).toBe(true);
		expect(state.pickedCards.find((card) => card.card_index === 0)?.bundle?.[0]?.card_index).toBe(
			25
		);
	});

	it('marks a player complete after the target number of pool picks', async () => {
		h.draft = draft();
		h.cubes = table();
		for (let index = 0; index < 8; index++)
			h.cubes[index] = cube(index, { picked: true, owner: 'u1' });
		const state = await loadAsyncDraft('draft-1', 'u1');
		expect(state.poolPickCount).toBe(8);
		expect(state.completed).toBe(true);
		expect(state.currentPackNumber).toBe(5);
	});
});

const SHAPES = [
	{ players: 1, packSize: 2, picksPerPack: 1, deckSize: 8 },
	{ players: 2, packSize: 3, picksPerPack: 2, deckSize: 8 },
	{ players: 3, packSize: 3, picksPerPack: 1, deckSize: 8 },
	{ players: 2, packSize: 4, picksPerPack: 2, deckSize: 12 }
];

for (const shape of SHAPES) {
	describe(`async state: ${shape.players} players, pack ${shape.packSize}, ${shape.picksPerPack} picks`, () => {
		const setup = () => {
			const totalPacks = Math.ceil(shape.deckSize / shape.picksPerPack);
			const slice = shape.packSize * totalPacks;
			const poolSize = shape.players * slice;
			const participants = Array.from({ length: shape.players }, (_, i) => `u${i}`);
			h.draft = draft({
				participants,
				pool_size: poolSize,
				number_of_players: shape.players,
				pack_size: shape.packSize,
				picks_per_pack: shape.picksPerPack,
				drafted_deck_size: shape.deckSize
			});
			h.cubes = Array.from({ length: poolSize }, (_, index) => cube(index));
			return { totalPacks, slice, participants };
		};

		it('derives pack boundaries for every seat', async () => {
			const { totalPacks, slice, participants } = setup();
			for (const [participant, userId] of participants.entries()) {
				const state = await loadAsyncDraft('draft-1', userId);
				expect(state.totalPacks).toBe(totalPacks);
				expect(state.currentPackNumber).toBe(1);
				expect(state.picksRemainingInPack).toBe(shape.picksPerPack);
				expect(indexes(state.currentPack)).toEqual(
					Array.from({ length: shape.packSize }, (_, i) => participant * slice + i)
				);
			}
		});

		it('advances after one pack and completes at the target', async () => {
			const { totalPacks } = setup();
			for (let index = 0; index < shape.picksPerPack; index++)
				h.cubes[index] = cube(index, { picked: true, owner: 'u0' });
			let state = await loadAsyncDraft('draft-1', 'u0');
			expect(state.currentPackNumber).toBe(2);
			expect(state.picksRemainingInPack).toBe(shape.picksPerPack);
			expect(indexes(state.currentPack)).toEqual(
				Array.from({ length: shape.packSize }, (_, i) => shape.packSize + i)
			);

			for (let index = 0; index < shape.deckSize; index++)
				h.cubes[index] = cube(index, { picked: true, owner: 'u0' });
			state = await loadAsyncDraft('draft-1', 'u0');
			expect(state.poolPickCount).toBe(shape.deckSize);
			expect(state.completed).toBe(true);
			expect(state.currentPackNumber).toBe(totalPacks + 1);
		});

		it('reloads identically and ignores free/attached rows', async () => {
			const { slice } = setup();
			h.cubes[0] = cube(0, { picked: true, owner: 'u0' });
			const base = await loadAsyncDraft('draft-1', 'u0');
			h.cubes.push(cube(slice, { card_id: 100000, is_free: true }));
			h.cubes.push(
				cube(slice + 1, {
					card_id: 100001,
					bundle_parent_index: 0,
					picked: true,
					owner: 'u0'
				})
			);
			const withExtras = await loadAsyncDraft('draft-1', 'u0');
			expect(indexes(withExtras.currentPack)).toEqual(indexes(base.currentPack));
			expect(withExtras.currentPackNumber).toBe(base.currentPackNumber);
			expect(withExtras.poolPickCount).toBe(base.poolPickCount);
			expect(withExtras.pickedCards.some((card) => card.card_index === slice && card.is_free)).toBe(
				true
			);
			expect(
				withExtras.pickedCards.find((card) => card.card_index === 0)?.bundle?.[0]?.card_index
			).toBe(slice + 1);

			const reload = await loadAsyncDraft('draft-1', 'u0');
			expect(JSON.stringify(reload)).toBe(JSON.stringify(withExtras));
		});
	});
}

describe('short final pack', () => {
	it('asks for only the remaining deck slots instead of a full picks-per-pack', async () => {
		h.draft = draft({
			participants: ['u1'],
			pool_size: 24,
			number_of_players: 1,
			pack_size: 3,
			picks_per_pack: 3,
			drafted_deck_size: 8
		});
		h.cubes = table();
		for (let index = 0; index < 6; index++)
			h.cubes[index] = cube(index, { picked: true, owner: 'u1' });

		let state = await loadAsyncDraft('draft-1', 'u1');
		expect(state.currentPackNumber).toBe(3);
		expect(indexes(state.currentPack)).toEqual([6, 7, 8]);
		expect(state.picksRemainingInPack).toBe(2);
		expect(state.completed).toBe(false);

		for (let index = 6; index < 8; index++)
			h.cubes[index] = cube(index, { picked: true, owner: 'u1' });
		state = await loadAsyncDraft('draft-1', 'u1');
		expect(state.completed).toBe(true);
		expect(state.picksRemainingInPack).toBe(0);
	});
});
