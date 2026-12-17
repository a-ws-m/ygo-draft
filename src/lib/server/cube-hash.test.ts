import { describe, expect, it } from 'vitest';
import { cardsHash, validateCubeRoles } from './cube-hash.ts';

const pool = [
	{ card_id: 1, index: 0, custom_rarity: null },
	{ card_id: 2, index: 1, custom_rarity: null }
];

describe('cardsHash', () => {
	it('keeps the legacy pool-only hash stable', async () => {
		// sha-256 of the canonical lines `1:` and `2:`.
		expect(await cardsHash(pool)).toBe(
			'3b1604e860a82847d2b3ced2867c73fbdcd04544400a513f68d1ba60fb6d9b8e'
		);
	});

	it('includes attached and free roles, and binds children to their parent card', async () => {
		const withExtras = [
			...pool,
			{ card_id: 3, index: 2, custom_rarity: null, bundle_parent_index: 0 },
			{ card_id: 4, index: 3, custom_rarity: null, is_free: true }
		];
		expect(await cardsHash(withExtras)).not.toBe(await cardsHash(pool));

		const otherParent = [
			...pool,
			{ card_id: 3, index: 2, custom_rarity: null, bundle_parent_index: 1 }
		];
		expect(await cardsHash(withExtras)).not.toBe(await cardsHash(otherParent));
	});
});

describe('validateCubeRoles', () => {
	it('accepts uniform copies of a bundled parent', () => {
		expect(
			validateCubeRoles([
				{ card_id: 1, index: 0 },
				{ card_id: 1, index: 1 },
				{ card_id: 2, index: 2, bundle_parent_index: 0 },
				{ card_id: 2, index: 3, bundle_parent_index: 1 }
			])
		).toBeNull();
	});

	it('rejects asymmetric copies and mixed child rarities', () => {
		expect(
			validateCubeRoles([
				{ card_id: 1, index: 0 },
				{ card_id: 1, index: 1 },
				{ card_id: 2, index: 2, bundle_parent_index: 0 }
			])
		).toContain('same attached cards');

		expect(
			validateCubeRoles([
				{ card_id: 1, index: 0 },
				{ card_id: 1, index: 1 },
				{ card_id: 2, index: 2, bundle_parent_index: 0, custom_rarity: 'Common' },
				{ card_id: 2, index: 3, bundle_parent_index: 1, custom_rarity: 'Rare' }
			])
		).toContain('same attached cards');
	});

	it('rejects a child whose parent is missing or not a pool row', () => {
		expect(validateCubeRoles([{ card_id: 1, index: 0 }])).toBeNull();
		expect(validateCubeRoles([{ card_id: 1, index: 0, bundle_parent_index: 9 }])).toContain(
			'no parent'
		);
		expect(
			validateCubeRoles([
				{ card_id: 1, index: 0, is_free: true },
				{ card_id: 2, index: 1, bundle_parent_index: 0 }
			])
		).toContain('pool card');
	});
});
