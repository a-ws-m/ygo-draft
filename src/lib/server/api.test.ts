import { describe, expect, it } from 'vitest';
import { projectApiData, projectCubesForViewer, toCard } from './api.ts';

/**
 * A realistic stored YGOProDeck record. The client reads only a handful of the
 * fields; `card_sets`/`card_prices`/`card_images`/`ygoprodeck_url` and the rest
 * of `misc_info` are ~79% of the payload and never read.
 */
const fullApiData = {
	type: 'Normal Monster',
	desc: 'A ferocious dragon with the power to crush anything in its path.',
	atk: 3000,
	def: 2500,
	level: 8,
	race: 'Dragon',
	attribute: 'LIGHT',
	archetype: 'Blue-Eyes',
	card_sets: [
		{ set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB-001', set_rarity: 'Ultra Rare' },
		{ set_name: 'Starter Deck: Kaiba', set_code: 'SDK-001' }
	],
	card_prices: [{ cardmarket_price: '1.20', tcgplayer_price: '0.99' }],
	card_images: [
		{ id: 89631139, image_url: 'https://x/full.jpg', image_url_small: 'https://x/small.jpg' }
	],
	ygoprodeck_url: 'https://ygoprodeck.com/card/blue-eyes-white-dragon-89631139',
	misc_info: [{ md_rarity: 'Ultra Rare', tcg_date: '2002-03-08', views: 42 }]
};

describe('projectApiData', () => {
	it('keeps the fields the client reads and drops the rest', () => {
		const slim = projectApiData(fullApiData) as Record<string, unknown>;
		expect(slim).toEqual({
			type: 'Normal Monster',
			desc: 'A ferocious dragon with the power to crush anything in its path.',
			atk: 3000,
			def: 2500,
			level: 8,
			race: 'Dragon',
			attribute: 'LIGHT',
			archetype: 'Blue-Eyes',
			misc_info: [{ md_rarity: 'Ultra Rare' }]
		});
		for (const dropped of ['card_sets', 'card_prices', 'card_images', 'ygoprodeck_url'])
			expect(slim).not.toHaveProperty(dropped);
	});

	it('collapses misc_info to its md_rarity and tolerates a missing one', () => {
		expect((projectApiData(fullApiData) as { misc_info: unknown }).misc_info).toEqual([
			{ md_rarity: 'Ultra Rare' }
		]);
		expect((projectApiData({ type: 'Spell Card' }) as { misc_info: unknown }).misc_info).toEqual(
			[]
		);
		expect((projectApiData(null) as { misc_info: unknown }).misc_info).toEqual([]);
	});
});

describe('toCard', () => {
	it('slims the stored row to the wire DTO with the retained fields intact', () => {
		expect(
			toCard({
				id: 89631139,
				name: 'Blue-Eyes White Dragon',
				type: 'Normal Monster',
				apiData: fullApiData
			})
		).toEqual({
			id: 89631139,
			name: 'Blue-Eyes White Dragon',
			type: 'Normal Monster',
			api_data: {
				type: 'Normal Monster',
				desc: 'A ferocious dragon with the power to crush anything in its path.',
				atk: 3000,
				def: 2500,
				level: 8,
				race: 'Dragon',
				attribute: 'LIGHT',
				archetype: 'Blue-Eyes',
				misc_info: [{ md_rarity: 'Ultra Rare' }]
			}
		});
	});
});

describe('projectCubesForViewer', () => {
	const draft = {
		draft_method: 'asynchronous',
		participants: ['a', 'b'],
		pack_size: 2,
		picks_per_pack: 2,
		drafted_deck_size: 4,
		pool_size: 8,
		number_of_players: 2
	};
	const cubes = Array.from({ length: 8 }, (_, index) => ({
		id: index + 1,
		draft_id: 'd',
		card_id: 100 + index,
		index,
		owner: index === 1 ? 'a' : index === 5 ? 'b' : null,
		picked: index === 1 || index === 5,
		custom_rarity: null,
		bundle_parent_index: null,
		is_free: false
	}));

	it('redacts every pick and owner from a non-participant', () => {
		const view = projectCubesForViewer(draft, cubes, undefined);
		expect(view.every((c) => c.picked === false && c.owner === null)).toBe(true);
	});

	it('keeps a participant’s own slice and owner only', () => {
		const view = projectCubesForViewer(draft, cubes, 'a');
		expect(view[1]).toMatchObject({ owner: 'a', picked: true });
		expect(view[5]).toMatchObject({ owner: null, picked: false });
		expect(view[6]).toMatchObject({ owner: null, picked: false });
	});

	it('keeps live picks untouched while redacting other owners', () => {
		const view = projectCubesForViewer(
			{ ...draft, draft_method: 'winston', participants: ['a', 'b'] },
			cubes,
			'a'
		);
		expect(view[5]).toMatchObject({ owner: null, picked: true });
		expect(view[1]).toMatchObject({ owner: 'a', picked: true });
	});
});
