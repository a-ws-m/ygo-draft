import { describe, expect, it } from 'vitest';
import { classifyCard, SPELL_SUBTYPES, TRAP_SUBTYPES } from './card-types.ts';

describe('classifyCard', () => {
	it('reads the top-level category from `type`', () => {
		expect(classifyCard('Effect Monster', 'Dragon').category).toBe('Monster');
		expect(classifyCard('Spell Card', 'Quick-Play').category).toBe('Spell');
		expect(classifyCard('Trap Card', 'Counter').category).toBe('Trap');
	});

	it('keeps the full monster `type` as the subtype and splits its kind tokens', () => {
		const c = classifyCard('Synchro Pendulum Effect Monster', 'Dragon');
		expect(c.category).toBe('Monster');
		expect(c.subtype).toBe('Synchro Pendulum Effect Monster');
		expect(c.subtypes).toEqual(['Synchro', 'Pendulum', 'Effect']);
	});

	it('takes the Spell subtype from `race`, not `type`', () => {
		for (const race of SPELL_SUBTYPES) {
			expect(classifyCard('Spell Card', race)).toMatchObject({ category: 'Spell', subtype: race });
		}
	});

	it('takes the Trap subtype from `race`, not `type`', () => {
		for (const race of TRAP_SUBTYPES) {
			expect(classifyCard('Trap Card', race)).toMatchObject({ category: 'Trap', subtype: race });
		}
	});

	it('does not mistake a Spellcaster monster for a Spell', () => {
		expect(classifyCard('Effect Monster', 'Spellcaster')).toMatchObject({
			category: 'Monster',
			subtype: 'Effect Monster'
		});
	});

	it('falls back safely on missing or unknown input', () => {
		expect(classifyCard(null, null).category).toBeNull();
		expect(classifyCard('', '').category).toBeNull();
		expect(classifyCard(undefined, undefined).subtype).toBe('');
		expect(classifyCard('Spell Card', null).subtype).toBe('Spell Card');
	});
});
