import { and, desc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { cards, publicCubes, type CubeCard } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/index.ts';
import type { PublicCubeRow } from '#lib/api/types.ts';

type PublicCubeSelect = typeof publicCubes.$inferSelect;

/** Sort/window whitelists (owner-tunable constants, enforced server-side). */
export const CUBE_SORTS = ['upvotes', 'uses', 'recent'] as const;
export const CUBE_WINDOWS = ['all', '7d', '30d'] as const;
export type CubeSort = (typeof CUBE_SORTS)[number];
export type CubeWindow = (typeof CUBE_WINDOWS)[number];

/** Mirrors the draft pool ceiling (`POST /api/drafts`, `POST /api/cubes`). */
export const MAX_CUBE_CARDS = 15000;
/** D1 caps a statement at 100 bound params; every id chunk stays at this. */
const ID_CHUNK = 100;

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

/** The subset of `public_cubes` `toPublicCube` reads (extra columns don't break it). */
type PublicCubeSummary = Pick<
	PublicCubeSelect,
	| 'id'
	| 'name'
	| 'description'
	| 'authorId'
	| 'authorName'
	| 'authorHandle'
	| 'visibility'
	| 'status'
	| 'cardCount'
	| 'isFeatured'
	| 'createdAt'
	| 'updatedAt'
>;

/** Map a cube row + its derived counts to the wire DTO. */
export function toPublicCube(
	c: PublicCubeSummary,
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

/**
 * Sitemap feed: id + last-modified of every published, public cube, newest
 * first. Same published+public filter as `GET /api/cubes`, bounded by `limit` so
 * the sitemap's URL set can't grow without limit.
 */
export async function listPublicCubeUrls(
	db: Db,
	limit: number
): Promise<{ id: string; updatedAt: Date }[]> {
	return db
		.select({ id: publicCubes.id, updatedAt: publicCubes.updatedAt })
		.from(publicCubes)
		.where(and(eq(publicCubes.status, 'published'), eq(publicCubes.visibility, 'public')))
		.orderBy(desc(publicCubes.updatedAt))
		.limit(limit);
}

// ── Content hash, range aggregates, duplicate detection, search (F5-7) ───────

/**
 * Deterministic content hash of a cube's card list: sha-256 hex over the
 * `card_id:custom_rarity` line of **every** entry, sorted. Order and `index`
 * are deliberately excluded, so two cubes with the same cards + rarities hash
 * equal (that is the point of the duplicate check). Backs `cards_hash`.
 */
export async function cardsHash(cubeCards: CubeCard[]): Promise<string> {
	const canonical = cubeCards
		.map((c) => `${c.card_id}:${c.custom_rarity ?? ''}`)
		.sort()
		.join('\n');
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Fetch each card's TCG release date for the distinct ids given, chunked to
 * D1's 100-param cap. The map's keys are exactly the ids that exist in `cards`,
 * so callers reuse it for the existence check. `tcg_date` lives at
 * `api_data.misc_info[0].tcg_date`; a card without one maps to `null`
 * (OCG-only/unreleased).
 */
export async function fetchCardTcgDates(
	db: Db,
	ids: number[]
): Promise<Map<number, string | null>> {
	const out = new Map<number, string | null>();
	for (let i = 0; i < ids.length; i += ID_CHUNK) {
		const rows = await db
			.select({
				id: cards.id,
				tcgDate: sql<string | null>`json_extract(${cards.apiData}, '$.misc_info[0].tcg_date')`
			})
			.from(cards)
			.where(inArray(cards.id, ids.slice(i, i + ID_CHUNK)));
		for (const r of rows) out.set(r.id, r.tcgDate ?? null);
	}
	return out;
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

/** A published+public cube with the same content hash, if any. */
export async function findDuplicateCube(
	db: Db,
	hash: string,
	excludeId?: string
): Promise<{ id: string; name: string } | null> {
	const [row] = await db
		.select({ id: publicCubes.id, name: publicCubes.name })
		.from(publicCubes)
		.where(
			and(
				eq(publicCubes.status, 'published'),
				eq(publicCubes.visibility, 'public'),
				eq(publicCubes.cardsHash, hash),
				excludeId ? ne(publicCubes.id, excludeId) : undefined
			)
		)
		.limit(1);
	return row ?? null;
}

/** Validate a raw card list exactly as publish requires (no existence check). */
function parseCubeCards(input: unknown): { cards: CubeCard[] } | { error: string } {
	if (!Array.isArray(input) || input.length === 0)
		return { error: 'cards must be a non-empty array' };
	if (input.length > MAX_CUBE_CARDS)
		return { error: `cards must contain at most ${MAX_CUBE_CARDS} entries` };
	const indexes = new Set<number>();
	const out: CubeCard[] = [];
	for (const c of input as CubeCard[]) {
		if (!Number.isInteger(c.card_id) || c.card_id <= 0)
			return { error: 'Each card needs an integer card_id > 0' };
		if (!Number.isInteger(c.index)) return { error: 'Each card needs an integer index' };
		if (indexes.has(c.index)) return { error: 'Card indexes must be unique' };
		indexes.add(c.index);
		out.push({ card_id: c.card_id, index: c.index, custom_rarity: c.custom_rarity ?? null });
	}
	return { cards: out };
}

export interface PreparedCubeContent extends CubeRangeAggregates {
	cards: CubeCard[];
	cardCount: number;
	cardsHash: string;
}

/** `prepareCubeContent` outcome: valid content, a validation error, or a duplicate. */
export type CubeContentResult =
	| { kind: 'ok'; content: PreparedCubeContent }
	| { kind: 'error'; error: string }
	| { kind: 'duplicate'; existingCube: { id: string; name: string } };

/**
 * Validate a card list and compute every content-derived column publish and the
 * card-list PATCH need: canonical `cardsHash`, the range aggregates, and the
 * duplicate check. `excludeId` makes the PATCH ignore the cube being edited;
 * `allowDuplicate` skips the duplicate check (warn-and-allow).
 */
export async function prepareCubeContent(
	db: Db,
	input: unknown,
	opts: { excludeId?: string; allowDuplicate?: boolean } = {}
): Promise<CubeContentResult> {
	const parsed = parseCubeCards(input);
	if ('error' in parsed) return { kind: 'error', error: parsed.error };
	const cubeCards = parsed.cards;

	const cardIds = [...new Set(cubeCards.map((c) => c.card_id))];
	const tcgDates = await fetchCardTcgDates(db, cardIds);
	const unknown = cardIds.find((id) => !tcgDates.has(id));
	if (unknown !== undefined) return { kind: 'error', error: `card_id ${unknown} does not exist` };

	const hash = await cardsHash(cubeCards);
	if (!opts.allowDuplicate) {
		const existingCube = await findDuplicateCube(db, hash, opts.excludeId);
		if (existingCube) return { kind: 'duplicate', existingCube };
	}

	return {
		kind: 'ok',
		content: {
			cards: cubeCards,
			cardCount: cubeCards.length,
			cardsHash: hash,
			...cubeAggregates(cubeCards, tcgDates)
		}
	};
}

/** `cards=` search: the cube contains **all** the given card ids (JSON1 over the blob). */
export function containsAllCardsSql(ids: number[]): SQL {
	const list = sql.join(
		ids.map((id) => sql`${id}`),
		sql`, `
	);
	return sql`(select count(distinct json_extract(je.value, '$.card_id'))
		from json_each(${publicCubes.cards}) je
		where json_extract(je.value, '$.card_id') in (${list})) = ${ids.length}`;
}

/** `archetype=` search: the cube contains a card whose `api_data.archetype` matches. */
export function hasArchetypeSql(archetype: string): SQL {
	return sql`exists (
		select 1 from json_each(${publicCubes.cards}) je
		join cards c on c.id = json_extract(je.value, '$.card_id')
		where json_extract(c.api_data, '$.archetype') = ${archetype})`;
}
