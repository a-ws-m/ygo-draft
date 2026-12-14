import { eq, sql } from 'drizzle-orm';
import { cards, user } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/index.ts';

/** Display names are capped here and in `PATCH /api/profile` (both 40). */
export const DISPLAY_NAME_MAX = 40;

/**
 * Highest collision counter tried before giving up. Rung `i` is the bare `base`
 * for `i = 0` and `base` + `i + 1` for `i >= 1` (`base`, `base2`, `base3`, …),
 * so this bounds the ladder to `base` plus {@link MAX_ATTEMPTS} numbered variants.
 */
const MAX_ATTEMPTS = 5000;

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
 * First free name in the collision ladder: `base`, then `base2`, `base3`, …
 * `isTaken` is injected so the ladder is unit-testable without a DB. The base is
 * truncated so `base + counter` never exceeds {@link DISPLAY_NAME_MAX}.
 *
 * After {@link MAX_ATTEMPTS} rungs the last one is returned even if taken — a
 * tiny collision risk accepted because the UNIQUE index on `user.name` is the
 * real guard and a base crowded past 5000 sign-ups is not realistic.
 */
export async function uniqueDisplayName(
	base: string,
	isTaken: (name: string) => boolean | Promise<boolean>
): Promise<string> {
	for (let i = 0; i < MAX_ATTEMPTS; i++) {
		const name = withCounter(base, i);
		if (!(await isTaken(name))) return name;
	}
	return withCounter(base, MAX_ATTEMPTS - 1);
}

/**
 * Pick a card at random and return the first free name derived from it.
 *
 * `ORDER BY RANDOM()` scans and sorts every `cards` row, but this runs once per
 * sign-up and it is the only draw uniform over *cards*. Card ids are sparse — a
 * single synthetic row (`Ulevo`, id 501000000) spans ~40% of the id range — so
 * sampling ids and taking the next real row over-weights whatever card sits just
 * below a gap.
 */
export async function generateUniqueDisplayName(db: Db): Promise<string> {
	const [row] = await db
		.select({ name: cards.name })
		.from(cards)
		.orderBy(sql`random()`)
		.limit(1);
	const base = (row && toPascalCase(row.name)) || FALLBACK_NAME;
	return uniqueDisplayName(base, async (name) => {
		const [taken] = await db.select({ id: user.id }).from(user).where(eq(user.name, name)).limit(1);
		return Boolean(taken);
	});
}

/** Truncate `base` so `base + counter` still fits {@link DISPLAY_NAME_MAX}. */
function withCounter(base: string, i: number): string {
	const suffix = i === 0 ? '' : String(i + 1);
	return base.slice(0, DISPLAY_NAME_MAX - suffix.length) + suffix;
}
