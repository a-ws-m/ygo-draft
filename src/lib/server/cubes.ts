import { sql, type SQL } from 'drizzle-orm';
import { publicCubes } from '#lib/server/db/schema.ts';
import type { PublicCubeRow } from '#lib/api/types.ts';

type PublicCubeSelect = typeof publicCubes.$inferSelect;

/** Sort/window whitelists (owner-tunable constants, enforced server-side). */
export const CUBE_SORTS = ['upvotes', 'uses', 'recent'] as const;
export const CUBE_WINDOWS = ['all', '7d', '30d'] as const;
export type CubeSort = (typeof CUBE_SORTS)[number];
export type CubeWindow = (typeof CUBE_WINDOWS)[number];

/**
 * SQL time cutoff for a window: `all` short-circuits to null (no `created_at`
 * filter), otherwise a 7/30-day epoch boundary.
 */
export function windowCutoff(window: CubeWindow): SQL | null {
	if (window === '7d') return sql`unixepoch() - 604800`;
	if (window === '30d') return sql`unixepoch() - 2592000`;
	return null;
}

/**
 * Correlated sub-select counting a cube's upvotes within `cutoff` (all-time when
 * null). Drizzle has no window helper, so this is raw `sql`; the same shape backs
 * the launch count below.
 */
export function upvoteCountSql(cutoff: SQL | null): SQL<number> {
	return cutoff
		? sql<number>`(select count(*) from cube_upvotes u where u.cube_id = ${publicCubes.id} and u.created_at >= ${cutoff})`
		: sql<number>`(select count(*) from cube_upvotes u where u.cube_id = ${publicCubes.id})`;
}

/** Correlated sub-select counting a cube's launches within `cutoff` (all-time when null). */
export function launchCountSql(cutoff: SQL | null): SQL<number> {
	return cutoff
		? sql<number>`(select count(*) from cube_launches l where l.cube_id = ${publicCubes.id} and l.created_at >= ${cutoff})`
		: sql<number>`(select count(*) from cube_launches l where l.cube_id = ${publicCubes.id})`;
}

/** Map a cube row + its derived counts to the wire DTO. */
export function toPublicCube(
	c: Omit<PublicCubeSelect, 'cards'>,
	counts: { upvotes: number; uses: number }
): PublicCubeRow {
	return {
		id: c.id,
		name: c.name,
		description: c.description,
		author_id: c.authorId,
		author_name: c.authorName,
		author_handle: c.authorHandle,
		visibility: c.visibility,
		status: c.status,
		card_count: c.cardCount,
		is_featured: c.isFeatured,
		created_at: Math.floor(c.createdAt.getTime() / 1000),
		updated_at: Math.floor(c.updatedAt.getTime() / 1000),
		upvotes: counts.upvotes,
		uses: counts.uses
	};
}
