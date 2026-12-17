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
	// Attached rows hash by their parent's card id, so the hash does not depend on
	// index assignment. Pool-only lines are unchanged, keeping old hashes stable.
	const cardIdByIndex = new Map(cubeCards.map((c) => [c.index, c.card_id]));
	const canonical = cubeCards
		.map((c) => {
			const base = `${c.card_id}:${c.custom_rarity ?? ''}`;
			if (c.is_free) return `${base}:free`;
			if (c.bundle_parent_index != null)
				return `${base}:bundle:${cardIdByIndex.get(c.bundle_parent_index) ?? '?'}`;
			return base;
		})
		.sort()
		.join('\n');
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Enforce the bundle invariant the builder/payload model relies on: every copy
 * of a parent card carries the same attached cards (ids, quantities and rarities).
 * Without this, loading and re-saving a cube would normalise asymmetric copies.
 */
export function validateCubeRoles(cubeCards: CubeCard[]): string | null {
	const byIndex = new Map(cubeCards.map((c) => [c.index, c]));
	const childrenByParent = new Map<number, string[]>();
	for (const card of cubeCards) {
		if (card.bundle_parent_index == null) continue;
		const parent = byIndex.get(card.bundle_parent_index);
		if (!parent) return 'Attached card has no parent row';
		if (parent.is_free || parent.bundle_parent_index != null)
			return 'Attached cards must point at a pool card';
		const lines = childrenByParent.get(parent.index) ?? [];
		lines.push(`${card.card_id}:${card.custom_rarity ?? ''}`);
		childrenByParent.set(parent.index, lines);
	}

	const signatureByCardId = new Map<number, string>();
	for (const card of cubeCards) {
		if (card.is_free || card.bundle_parent_index != null) continue;
		const signature = (childrenByParent.get(card.index) ?? []).sort().join('|');
		const previous = signatureByCardId.get(card.card_id);
		if (previous !== undefined && previous !== signature)
			return `Every copy of card ${card.card_id} must carry the same attached cards`;
		signatureByCardId.set(card.card_id, signature);
	}
	return null;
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
