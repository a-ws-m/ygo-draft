import { eq, gte, max, min } from 'drizzle-orm';
import { cards, user } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/index.ts';

/** Display names are capped here and in `PATCH /api/profile` (both 40). */
export const DISPLAY_NAME_MAX = 40;

/**
 * Longest collision suffix the ladder appends. Rung `n` uses `n` suffix chars,
 * so this is also the number of rungs (0..MAX_SUFFIX) before the last resort.
 */
const MAX_SUFFIX = 12;

/** Used when `cards` is empty (or a name PascalCases away) — keeps `name` non-empty. */
const FALLBACK_NAME = 'Duelist';

/**
 * `"Blue-Eyes White Dragon"` → `BlueEyesWhiteDragon`. Split on every run of
 * non letter/number code points (hyphens, spaces, punctuation; unicode letters
 * survive), upper-case each token's first character, keep the rest as-is, then
 * truncate to {@link DISPLAY_NAME_MAX}.
 */
export function toPascalCase(cardName: string): string {
	return cardName
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean)
		.map((token) => token.charAt(0).toUpperCase() + token.slice(1))
		.join('')
		.slice(0, DISPLAY_NAME_MAX);
}

/**
 * First free name in the collision ladder: `base` with **zero** suffix
 * characters, then `base` + 1 suffix char, then 2, … up to {@link MAX_SUFFIX}.
 * `suffixStream` supplies the characters (a deterministic hash of `base` by
 * default, so successive rungs differ); `isTaken` is injected so the ladder is
 * unit-testable without a DB. The last resort returns the longest rung even if
 * taken — the UNIQUE index on `user.name` is the real guard.
 */
export async function uniqueDisplayName(
	base: string,
	isTaken: (name: string) => boolean | Promise<boolean>,
	suffixStream: string = hashStream(base, MAX_SUFFIX)
): Promise<string> {
	for (let n = 0; n <= MAX_SUFFIX; n++) {
		const name = withSuffix(base, n, suffixStream);
		if (!(await isTaken(name))) return name;
	}
	return withSuffix(base, MAX_SUFFIX, suffixStream);
}

/**
 * Pick a card at random and return the first free name derived from it.
 *
 * `ORDER BY RANDOM()` scans and sorts all ~15k `cards` rows, so instead pick a
 * random id in `[minId, maxId]` and take the next real row — a PK-index seek.
 * Card ids are sparse (real YGO ids), so the `gte` lookup covers gaps.
 */
export async function generateUniqueDisplayName(db: Db): Promise<string> {
	const [range] = await db.select({ min: min(cards.id), max: max(cards.id) }).from(cards);
	let base = FALLBACK_NAME;
	if (range?.min != null && range.max != null) {
		const id = range.min + Math.floor(Math.random() * (range.max - range.min + 1));
		const [row] = await db
			.select({ name: cards.name })
			.from(cards)
			.where(gte(cards.id, id))
			.limit(1);
		base = (row && toPascalCase(row.name)) || FALLBACK_NAME;
	}
	// Seed the suffix stream per call so two users who draw the same card still
	// get different suffixes if they race the same rung.
	const seed = `${base}:${crypto.randomUUID()}`;
	return uniqueDisplayName(
		base,
		async (name) => {
			const [taken] = await db
				.select({ id: user.id })
				.from(user)
				.where(eq(user.name, name))
				.limit(1);
			return Boolean(taken);
		},
		hashStream(seed, MAX_SUFFIX)
	);
}

/** Truncate `base` so `base + n` suffix chars still fits {@link DISPLAY_NAME_MAX}. */
function withSuffix(base: string, n: number, stream: string): string {
	return base.slice(0, DISPLAY_NAME_MAX - n) + stream.slice(0, n);
}

/** FNV-1a hex, extended with a counter until it is `length` characters long. */
function hashStream(seed: string, length: number): string {
	let out = '';
	for (let n = 0; out.length < length; n++) {
		let h = 0x811c9dc5;
		const chunk = `${seed}#${n}`;
		for (let i = 0; i < chunk.length; i++) {
			h ^= chunk.charCodeAt(i);
			h = Math.imul(h, 0x01000193);
		}
		out += (h >>> 0).toString(16).padStart(8, '0');
	}
	return out.slice(0, length);
}
