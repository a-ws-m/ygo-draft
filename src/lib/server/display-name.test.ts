import { describe, expect, it } from 'vitest';
import { DISPLAY_NAME_MAX, toPascalCase, uniqueDisplayName } from './display-name.ts';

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
	const stream = 'abcdefghijkl';

	it('tries the bare name first (zero suffix characters)', async () => {
		expect(await uniqueDisplayName('BlueEyes', () => false, stream)).toBe('BlueEyes');
	});

	it('grows the suffix 1, 2, 3 … as each rung is taken', async () => {
		const taken = new Set<string>();
		const next = async (base: string) => uniqueDisplayName(base, (n) => taken.has(n), stream);

		const rungs = [await next('BlueEyes')];
		for (const rung of rungs) taken.add(rung);
		for (let i = 1; i <= 3; i++) {
			const name = await next('BlueEyes');
			taken.add(name);
			rungs.push(name);
		}

		expect(rungs).toEqual(['BlueEyes', 'BlueEyesa', 'BlueEyesab', 'BlueEyesabc']);
	});

	it('stays within the max length on a long base', async () => {
		const base = 'A'.repeat(DISPLAY_NAME_MAX);
		const name = await uniqueDisplayName(base, () => false, stream);
		expect(name).toHaveLength(DISPLAY_NAME_MAX);
	});
});
