import type { CubeCard } from '#lib/server/db/schema.ts';

/**
 * Deterministic content hash of a cube's card list: sha-256 hex over the
 * `card_id:custom_rarity` line of **every** entry, sorted. Order and `index`
 * are deliberately excluded, so two cubes with the same cards + rarities hash
 * equal (that is the point of the duplicate check). Backs `cards_hash`.
 *
 * Pure (no DB import) so `scripts/seed-public-cubes.mjs` can reuse it from plain
 * Node — keep it that way.
 */
export async function cardsHash(cubeCards: CubeCard[]): Promise<string> {
	const canonical = cubeCards
		.map((c) => `${c.card_id}:${c.custom_rarity ?? ''}`)
		.sort()
		.join('\n');
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface CubeRangeAggregates {
	cardIdMin: number;
	cardIdMax: number;
	tcgDateMin: string | null;
	tcgDateMax: string | null;
}

/**
 * Range aggregates for the indexed search filters (PLAN F5-7). `card_id_min/max`
 * span the cube's card ids. `tcg_date_min/max` span the cards' release dates, and
 * are **both `null` when any card lacks a `tcg_date`** — a cube with an
 * OCG-only/unreleased card can't prove "all cards in range", so it is excluded
 * from date-range filters. ISO `YYYY-MM-DD` strings compare chronologically.
 *
 * Pure (see `cardsHash`) so the seed script can reuse it from plain Node.
 */
export function cubeAggregates(
	cubeCards: CubeCard[],
	tcgDates: Map<number, string | null>
): CubeRangeAggregates {
	let cardIdMin = Infinity;
	let cardIdMax = -Infinity;
	let tcgDateMin: string | null = null;
	let tcgDateMax: string | null = null;
	let allDated = true;
	for (const c of cubeCards) {
		cardIdMin = Math.min(cardIdMin, c.card_id);
		cardIdMax = Math.max(cardIdMax, c.card_id);
		const date = tcgDates.get(c.card_id);
		if (!date) {
			allDated = false;
			continue;
		}
		if (tcgDateMin === null || date < tcgDateMin) tcgDateMin = date;
		if (tcgDateMax === null || date > tcgDateMax) tcgDateMax = date;
	}
	return {
		cardIdMin,
		cardIdMax,
		tcgDateMin: allDated ? tcgDateMin : null,
		tcgDateMax: allDated ? tcgDateMax : null
	};
}
