/**
 * Cube shortlist search for the Discord bot's create flow: an autocomplete
 * source and the String Select's options. Reads D1 directly (never over HTTP),
 * reusing the ranking SQL from `#lib/server/cubes.ts`.
 */
import { and, desc, eq, like, ne, sql, type SQL } from 'drizzle-orm';
import type { Db } from '#lib/server/db/index.ts';
import { publicCubes } from '#lib/server/db/schema.ts';
import { launchCountSql, upvoteCountSql, windowCutoff } from '#lib/server/cubes.ts';

/** One Discord autocomplete choice / select option: what to show, what to send back. */
export interface CubeChoice {
	name: string;
	value: string;
}

/** `source` only changes the filter (mine) and the ordering (popular). */
export type CubeSource = 'favourites' | 'mine' | 'popular';

export const CUBE_CHOICE_LIMIT = 25;
// D1 rejects a LIKE pattern over 50 bytes; the term is clamped to 40 (`%…%` adds 2).
const MAX_Q_BYTES = 40;
// Popularity window, mirrored from `GET /api/cubes` (default `30d`).
const POPULARITY_WINDOW = '30d';

/**
 * Cubes the caller can start a draft from, ranked for the create picker: their
 * favourites first, then their own cubes, then the most popular (30-day
 * upvotes + launches). `source='mine'` restricts to the caller's own cubes and
 * `source='popular'` orders by popularity alone; `q` filters by name. Caps at
 * `CUBE_CHOICE_LIMIT`. An unlinked caller (`userId=null`) gets the public list.
 */
export async function searchCubes(
	db: Db,
	userId: string | null,
	opts: { q?: string; source?: CubeSource; limit?: number } = {}
): Promise<CubeChoice[]> {
	const limit = Math.min(opts.limit ?? CUBE_CHOICE_LIMIT, CUBE_CHOICE_LIMIT);
	// Empty string matches no account, so an unlinked caller simply gets no
	// favourites/own bump without a branch.
	const user = userId ?? '';

	const conditions: SQL[] = [];
	if (opts.source === 'mine') {
		if (!userId) return [];
		conditions.push(eq(publicCubes.authorId, userId), ne(publicCubes.status, 'removed'));
	} else {
		conditions.push(eq(publicCubes.status, 'published'), eq(publicCubes.visibility, 'public'));
	}

	const q = (opts.q ?? '').trim();
	if (q) {
		let term = q;
		while (new TextEncoder().encode(term).length > MAX_Q_BYTES) term = term.slice(0, -1);
		if (term) conditions.push(like(publicCubes.name, `%${term}%`));
	}

	const cutoff = windowCutoff(POPULARITY_WINDOW);
	const popularity = sql`(${upvoteCountSql(cutoff)} + ${launchCountSql(cutoff)})`;
	const favourite = sql<number>`exists (select 1 from cube_favourites f where f.cube_id = ${publicCubes.id} and f.user_id = ${user})`;
	const own = sql<number>`case when ${publicCubes.authorId} = ${user} then 1 else 0 end`;

	const order =
		opts.source === 'popular'
			? [desc(popularity), desc(publicCubes.createdAt)]
			: [desc(favourite), desc(own), desc(popularity), desc(publicCubes.createdAt)];

	const rows = await db
		.select({
			id: publicCubes.id,
			name: publicCubes.name,
			cardCount: sql<number>`coalesce(${publicCubes.cardCount}, json_array_length(${publicCubes.cards}))`
		})
		.from(publicCubes)
		.where(and(...conditions))
		.orderBy(...order)
		.limit(limit);

	return rows.map((row) => ({ name: label(row.name, row.cardCount), value: row.id }));
}

/** Discord autocomplete choice names cap at 100 chars. */
function label(name: string, cardCount: number): string {
	const text = `${name} — ${cardCount} card${cardCount === 1 ? '' : 's'}`;
	return text.length <= 100 ? text : text.slice(0, 99) + '…';
}
