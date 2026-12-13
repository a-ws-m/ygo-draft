import { describe, expect, it, vi } from 'vitest';
import { cubeToCsv, processCubeFile, type CsvRow } from './cubeProcessor.ts';

// DB rows the mocked `fetchCardData` hands back. The names carry a comma and a
// doubled quote so the round trip actually proves the RFC 4180 quoting.
const rows = vi.hoisted(() => [
	{
		id: 1234,
		name: 'Poly-Chemical Polymerization, Verified',
		type: 'Spell Card',
		quantity: 2,
		custom_rarity: 'Super Rare'
	},
	{
		id: 5678,
		name: 'The "Quoted" One',
		type: 'Effect Monster',
		quantity: 1,
		custom_rarity: 'Ultra Rare'
	}
]);

vi.mock('#lib/services/cardService.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/cardService.ts')>();
	return {
		...actual,
		// Only the network hop is faked; `formatCardsFromDatabase` stays real.
		fetchCardData: async (ids: number[]) => ({
			cards: ids.map((id) => {
				const row = rows.find((r) => r.id === id) as (typeof rows)[number];
				return {
					id,
					name: row.name,
					type: row.type,
					api_data: {
						type: row.type,
						desc: '',
						atk: 0,
						def: 0,
						level: 4,
						race: 'Dragon',
						attribute: 'DARK',
						archetype: null,
						misc_info: []
					}
				};
			}),
			error: null
		})
	};
});

describe('cubeToCsv', () => {
	it('quotes commas and doubled quotes, and keeps the rarity column', () => {
		expect(cubeToCsv(rows)).toBe(
			'\uFEFF1234,"Poly-Chemical Polymerization, Verified",Spell Card,2,Super Rare\r\n' +
				'5678,"The ""Quoted"" One",Effect Monster,1,Ultra Rare\r\n'
		);
	});

	it('omits the rarity column when no card carries one', () => {
		const plain: CsvRow[] = [
			{ id: 1, name: 'Blue-Eyes White Dragon', type: 'Normal Monster', quantity: 3 }
		];
		expect(cubeToCsv(plain)).toBe('\uFEFF1,Blue-Eyes White Dragon,Normal Monster,3\r\n');
	});
});

describe('CSV round trip', () => {
	it('re-imports a cube with commas, quotes and a custom rarity unchanged', async () => {
		const csv = cubeToCsv(rows);
		const file = new File([csv], 'cube.csv', { type: 'text/csv' });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		try {
			const result = await processCubeFile(file);

			expect(
				result.map((card) => ({
					id: card.id,
					name: card.name,
					type: card.type,
					quantity: card.quantity,
					custom_rarity: card.custom_rarity
				}))
			).toEqual(rows);
			// A mis-quoted name parses short/long: it either throws above or trips
			// the importer's rename warning here.
			expect(warn).not.toHaveBeenCalled();
			expect(cubeToCsv(result)).toBe(csv);
		} finally {
			warn.mockRestore();
		}
	});
});
