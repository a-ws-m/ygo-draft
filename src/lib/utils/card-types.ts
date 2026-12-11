/**
 * Card classification shared by the distribution chart and its type dropdown.
 *
 * YGOProDeck splits card identity across two fields:
 *   - `type` — the top-level category plus, for monsters, the monster kind(s),
 *     e.g. "Effect Monster", "Synchro Pendulum Effect Monster", "Spell Card".
 *   - `race` — the monster type (Dragon, Spellcaster, …) for monsters, but the
 *     Spell/Trap *subtype* for Spells and Traps
 *     (Normal / Continuous / Equip / Quick-Play / Field / Ritual / Counter).
 *
 * So the top-level category always comes from `type`, while the subtype comes
 * from `type` for monsters and from `race` for Spells and Traps.
 */

export type CardCategory = 'Monster' | 'Spell' | 'Trap';

export interface CardClassification {
	/** Top-level category, or `null` when `type` is missing/unrecognised. */
	category: CardCategory | null;
	/**
	 * The label a card is grouped by: the full monster `type` string (which may
	 * carry several tokens, e.g. "Synchro Pendulum Effect Monster") or the
	 * Spell/Trap `race`.
	 */
	subtype: string;
	/** Kind tokens carried by a monster `type`, or the race for Spells/Traps. */
	subtypes: string[];
}

/** Spell subtypes live in `race` (YGOProDeck). */
export const SPELL_SUBTYPES = [
	'Normal',
	'Continuous',
	'Equip',
	'Quick-Play',
	'Field',
	'Ritual'
] as const;

/** Trap subtypes live in `race` (YGOProDeck). */
export const TRAP_SUBTYPES = ['Normal', 'Continuous', 'Counter'] as const;

/** Monster kind tokens that can appear inside `type`. */
const MONSTER_KINDS = [
	'Normal',
	'Effect',
	'Ritual',
	'Fusion',
	'Synchro',
	'Xyz',
	'Link',
	'Pendulum',
	'Tuner',
	'Flip',
	'Spirit',
	'Union',
	'Gemini',
	'Toon'
];

export function classifyCard(type?: string | null, race?: string | null): CardClassification {
	const raw = (type ?? '').trim();
	const raceValue = (race ?? '').trim();

	// `\b` keeps "Spellcaster" from reading as a Spell.
	if (/\bTrap\b/i.test(raw)) {
		const subtype = raceValue || 'Trap Card';
		return { category: 'Trap', subtype, subtypes: [subtype] };
	}
	if (/\bSpell\b/i.test(raw)) {
		const subtype = raceValue || 'Spell Card';
		return { category: 'Spell', subtype, subtypes: [subtype] };
	}
	if (/\bMonster\b/i.test(raw)) {
		const kinds = raw.split(/\s+/).filter((token) => MONSTER_KINDS.includes(token));
		return { category: 'Monster', subtype: raw, subtypes: kinds };
	}
	return { category: null, subtype: raw, subtypes: [] };
}
