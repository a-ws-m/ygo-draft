import { describe, expect, it } from 'vitest';
import {
	DISPLAY_NAME_MAX,
	generateUniqueDisplayName,
	toPascalCase,
	uniqueDisplayName
} from './display-name.ts';
import type { Db } from '#lib/server/db/index.ts';

describe('toPascalCase', () => {
	it('splits on hyphens and spaces', () => {
		expect(toPascalCase('Blue-Eyes White Dragon')).toBe('BlueEyesWhiteDragon');
		expect(toPascalCase('Cyber-Tech Alligator')).toBe('CyberTechAlligator');
	});

	it('keeps mixed casing after the first letter', () => {
		expect(toPascalCase('Elemental HERO Neos')).toBe('ElementalHERONeos');
		expect(toPascalCase('dARK magician')).toBe('DARKMagician');
	});

	it('collapses punctuation and digits', () => {
		expect(toPascalCase('Number 39: Utopia')).toBe('Number39Utopia');
		expect(toPascalCase("-Blue-!Eyes's")).toBe('BlueEyesS');
	});

	it('keeps unicode letters and drops other symbols', () => {
		expect(toPascalCase('Pokémon')).toBe('Pokémon');
		expect(toPascalCase('V・W')).toBe('VW');
	});

	it('returns empty for input with no alphanumerics, and caps length', () => {
		expect(toPascalCase('!!!')).toBe('');
		expect(toPascalCase('A'.repeat(100))).toHaveLength(DISPLAY_NAME_MAX);
	});
});

describe('uniqueDisplayName', () => {
	it('tries the bare name first', async () => {
		expect(await uniqueDisplayName('BlueEyes', () => false)).toBe('BlueEyes');
	});

	it('appends an incrementing counter as each rung is taken', async () => {
		const taken = new Set<string>();
		const next = () => uniqueDisplayName('BlueEyes', (n) => taken.has(n));

		const rungs: string[] = [];
		for (let i = 0; i < 4; i++) {
			const name = await next();
			taken.add(name);
			rungs.push(name);
		}

		expect(rungs).toEqual(['BlueEyes', 'BlueEyes2', 'BlueEyes3', 'BlueEyes4']);
	});

	it('truncates the base so base + a large counter still fits the cap', async () => {
		const base = 'A'.repeat(DISPLAY_NAME_MAX);
		let calls = 0;
		const name = await uniqueDisplayName(base, () => calls++ < 10);

		expect(name).toHaveLength(DISPLAY_NAME_MAX);
		expect(name).toBe('A'.repeat(DISPLAY_NAME_MAX - 2) + '11');
	});

	it('returns the last rung after the attempt cap is exhausted', async () => {
		const name = await uniqueDisplayName('BlueEyes', () => true);
		expect(name).toBe('BlueEyes5000');
	});
});

describe('generateUniqueDisplayName fallback', () => {
	/** Minimal fake Db: `cards` empty, `user` empty. */
	const emptyDb = {
		select: () => ({
			from: () => ({
				orderBy: () => ({ limit: async () => [] }),
				where: () => ({ limit: async () => [] })
			})
		})
	} as unknown as Db;

	it('falls back when there are no card rows', async () => {
		expect(await generateUniqueDisplayName(emptyDb)).toBe('Duelist');
	});

	it('falls back when the drawn card PascalCases away', async () => {
		const db = {
			select: () => ({
				from: () => ({
					orderBy: () => ({ limit: async () => [{ name: '!!!' }] }),
					where: () => ({ limit: async () => [] })
				})
			})
		} as unknown as Db;
		expect(await generateUniqueDisplayName(db)).toBe('Duelist');
	});
});
