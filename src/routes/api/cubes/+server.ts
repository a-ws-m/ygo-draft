import { and, eq, gte, like, lte, or, sql, type SQL } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { publicCubes } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { canPublish } from '#lib/server/cubes-guard.ts';
import { isDisplayNameAllowed } from '#lib/server/profanity.ts';
import {
	CUBE_SORTS,
	CUBE_WINDOWS,
	containsAllCardsSql,
	findCubeByName,
	hasArchetypeSql,
	launchCountSql,
	prepareCubeContent,
	toPublicCube,
	upvoteCountSql,
	windowCutoff,
	type CubeSort,
	type CubeWindow
} from '#lib/server/cubes.ts';
import type { CreateCubeRequest } from '#lib/api/types.ts';

export const prerender = false;

const NAME_MAX = 80;
const DESC_MAX = 2000;
const LIST_LIMIT = 200;
// Default page size. `/cubes` SSRs one page and fetches the rest on demand, so
// the list HTML stays bounded regardless of how many cubes are published.
const LIST_PAGE_DEFAULT = 60;
// The session-independent list (no session, no `mine`/`favourites`) carries no
// per-user fields and is the app's most expensive query, so let the edge serve
// it. Per-user variants must stay uncached.
const LIST_CACHE_HEADER = 'public, s-maxage=60, stale-while-revalidate=300';
// Per-account publish quota (F7): a total cap plus a daily rate.
const MAX_PUBLISHED = 20;
const MAX_PUBLISHED_PER_DAY = 3;
// Search param bounds. D1 rejects a LIKE pattern over 50 bytes, so the `q` term
// is clamped to 40 (the `%…%` pattern adds one byte per side). `cards` stays well
// under D1's 100-bound-param statement cap.
const MAX_Q_BYTES = 40;
const MAX_SEARCH_CARDS = 50;
const MAX_ARCHETYPE = 100;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Publish a cube to the public library. Verified accounts only. */
export const POST = async ({ request, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');
	if (!canPublish(locals.user)) return fail(403, 'A verified account is required to publish');

	const body = (await request.json().catch(() => null)) as CreateCubeRequest | null;
	if (!body || typeof body !== 'object') return fail(400, 'Expected a JSON object');

	const name = typeof body.name === 'string' ? body.name.trim() : '';
	if (name.length < 1 || name.length > NAME_MAX)
		return fail(400, `name must be 1..${NAME_MAX} characters`);
	if (!isDisplayNameAllowed(name)) return fail(400, 'name contains disallowed language');

	const description = typeof body.description === 'string' ? body.description.trim() : '';
	if (description.length > DESC_MAX)
		return fail(400, `description must be at most ${DESC_MAX} characters`);
	if (description && !isDisplayNameAllowed(description))
		return fail(400, 'description contains disallowed language');

	const visibility = body.visibility ?? 'unlisted';
	if (visibility !== 'public' && visibility !== 'unlisted')
		return fail(400, "visibility must be 'public' or 'unlisted'");

	const db = getDb();

	// Validate the card list, compute the content hash + range aggregates, and
	// check for an identical published+public cube (warn-and-allow via
	// `allowDuplicate`). All shared with the card-list PATCH.
	const prepared = await prepareCubeContent(db, body.cards, {
		allowDuplicate: body.allowDuplicate === true
	});
	if (prepared.kind === 'error') return fail(400, prepared.error);
	if (prepared.kind === 'duplicate')
		return Response.json(
			{ error: 'An identical cube already exists', existingCube: prepared.existingCube },
			{ status: 409 }
		);

	// Names are unique (partial index `public_cubes_name_unique`), checked after
	// the content-duplicate above so a verbatim republish still gets the more
	// useful identical-cube message. A clash is a 409, not a 500.
	const nameTaken = await findCubeByName(db, name);
	if (nameTaken) return fail(409, 'That cube name is already taken');

	// Per-account quota: total published cap, then the daily publish rate.
	const [total] = await db
		.select({ n: sql<number>`count(*)` })
		.from(publicCubes)
		.where(and(eq(publicCubes.authorId, locals.user.id), eq(publicCubes.status, 'published')));
	if ((total?.n ?? 0) >= MAX_PUBLISHED)
		return fail(429, `Publish limit reached (${MAX_PUBLISHED} cubes)`);

	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const [today] = await db
		.select({ n: sql<number>`count(*)` })
		.from(publicCubes)
		.where(
			and(
				eq(publicCubes.authorId, locals.user.id),
				eq(publicCubes.status, 'published'),
				gte(publicCubes.createdAt, since)
			)
		);
	if ((today?.n ?? 0) >= MAX_PUBLISHED_PER_DAY)
		return fail(429, `Daily publish limit reached (${MAX_PUBLISHED_PER_DAY}/day)`);

	const id = crypto.randomUUID();
	try {
		await db.insert(publicCubes).values({
			id,
			name,
			description,
			authorId: locals.user.id,
			authorName: locals.user.name, // snapshot at publish
			visibility,
			status: 'published',
			...prepared.content
		});
	} catch (e) {
		// The name check above has no transaction on D1, so a concurrent publish of
		// the same name can race past it and trip the unique index — surface that
		// as the same 409, not a 500.
		if (String(e).includes('UNIQUE')) return fail(409, 'That cube name is already taken');
		throw e;
	}

	return Response.json({ id }, { status: 201 });
};

/**
 * Public list. Sort/window are whitelisted (defaults `upvotes`/`30d`); counts are
 * windowed correlated sub-selects. `mine=1` returns the caller's own cubes
 * (unlisted + removed included); `favourites=1` returns the caller's favourites —
 * both require a session. Search params (all optional, all validated):
 * `q` (name/description LIKE), `cards` (comma ids → cubes containing all),
 * `archetype`, `card_id_min`/`card_id_max` and `tcg_date_min`/`tcg_date_max`
 * (cubes whose cards all fall in the range, via the publish-time aggregates).
 * `limit` (default 60, max 200) and `offset` (default 0) paginate the list.
 */
export const GET = async ({ url, locals }) => {
	const sortParam = url.searchParams.get('sort') ?? 'upvotes';
	const windowParam = url.searchParams.get('window') ?? '30d';
	const sort: CubeSort = (CUBE_SORTS as readonly string[]).includes(sortParam)
		? (sortParam as CubeSort)
		: 'upvotes';
	const window: CubeWindow = (CUBE_WINDOWS as readonly string[]).includes(windowParam)
		? (windowParam as CubeWindow)
		: '30d';
	const mine = url.searchParams.get('mine') === '1';
	const favourites = url.searchParams.get('favourites') === '1';
	if ((mine || favourites) && !locals.user) return fail(401, 'Unauthorized');

	const conditions: SQL[] = [];
	if (mine) {
		conditions.push(eq(publicCubes.authorId, locals.user!.id));
	} else {
		conditions.push(eq(publicCubes.status, 'published'), eq(publicCubes.visibility, 'public'));
	}
	if (favourites) {
		conditions.push(
			sql`exists (select 1 from cube_favourites f where f.cube_id = ${publicCubes.id} and f.user_id = ${locals.user!.id})`
		);
	}

	const q = (url.searchParams.get('q') ?? '').trim();
	if (q) {
		let term = q;
		while (new TextEncoder().encode(term).length > MAX_Q_BYTES) term = term.slice(0, -1);
		const pattern = `%${term}%`;
		conditions.push(or(like(publicCubes.name, pattern), like(publicCubes.description, pattern))!);
	}

	const cardsParam = (url.searchParams.get('cards') ?? '').trim();
	if (cardsParam) {
		const ids = cardsParam.split(',').map((s) => Number(s.trim()));
		if (
			ids.length === 0 ||
			ids.length > MAX_SEARCH_CARDS ||
			ids.some((n) => !Number.isInteger(n) || n <= 0)
		)
			return fail(400, `cards must be 1..${MAX_SEARCH_CARDS} comma-separated positive card ids`);
		conditions.push(containsAllCardsSql(ids));
	}

	const archetype = (url.searchParams.get('archetype') ?? '').trim();
	if (archetype) {
		if (archetype.length > MAX_ARCHETYPE)
			return fail(400, `archetype must be at most ${MAX_ARCHETYPE} characters`);
		conditions.push(hasArchetypeSql(archetype));
	}

	const cardIdMin = url.searchParams.get('card_id_min');
	if (cardIdMin !== null) {
		const n = Number(cardIdMin);
		if (!Number.isInteger(n) || n < 0)
			return fail(400, 'card_id_min must be a non-negative integer');
		conditions.push(gte(publicCubes.cardIdMin, n));
	}
	const cardIdMax = url.searchParams.get('card_id_max');
	if (cardIdMax !== null) {
		const n = Number(cardIdMax);
		if (!Number.isInteger(n) || n < 0)
			return fail(400, 'card_id_max must be a non-negative integer');
		conditions.push(lte(publicCubes.cardIdMax, n));
	}
	const tcgDateMin = url.searchParams.get('tcg_date_min');
	if (tcgDateMin !== null) {
		if (!DATE_RE.test(tcgDateMin)) return fail(400, 'tcg_date_min must be YYYY-MM-DD');
		conditions.push(gte(publicCubes.tcgDateMin, tcgDateMin));
	}
	const tcgDateMax = url.searchParams.get('tcg_date_max');
	if (tcgDateMax !== null) {
		if (!DATE_RE.test(tcgDateMax)) return fail(400, 'tcg_date_max must be YYYY-MM-DD');
		conditions.push(lte(publicCubes.tcgDateMax, tcgDateMax));
	}

	const limit = Number(url.searchParams.get('limit') ?? LIST_PAGE_DEFAULT);
	if (!Number.isInteger(limit) || limit < 1 || limit > LIST_LIMIT)
		return fail(400, `limit must be an integer between 1 and ${LIST_LIMIT}`);
	const offset = Number(url.searchParams.get('offset') ?? 0);
	if (!Number.isInteger(offset) || offset < 0)
		return fail(400, 'offset must be a non-negative integer');

	const db = getDb();
	const cutoff = windowCutoff(window);
	const upvotes = upvoteCountSql(cutoff);
	const uses = launchCountSql(cutoff);
	const orderCol =
		sort === 'uses' ? uses : sort === 'recent' ? sql`${publicCubes.createdAt}` : upvotes;

	const rows = await db
		.select({
			id: publicCubes.id,
			name: publicCubes.name,
			description: publicCubes.description,
			authorId: publicCubes.authorId,
			authorName: publicCubes.authorName,
			visibility: publicCubes.visibility,
			status: publicCubes.status,
			cardCount: publicCubes.cardCount,
			isFeatured: publicCubes.isFeatured,
			createdAt: publicCubes.createdAt,
			updatedAt: publicCubes.updatedAt,
			upvotes,
			uses
		})
		.from(publicCubes)
		.where(and(...conditions))
		.orderBy(sql`is_featured desc`, sql`${orderCol} desc`, sql`created_at desc`)
		.limit(limit)
		.offset(offset);

	// `toPublicCube` emits no per-user fields, and the query adds no per-user
	// conditions unless `mine`/`favourites` is set, so the list is identical for
	// every visitor without a session. `mine`/`favourites` already require a
	// session (401 above), so `!locals.user` is the cacheable variant.
	const cacheable = !locals.user && !mine && !favourites;
	const response = Response.json({ cubes: rows.map((r) => toPublicCube(r, r)) });
	if (cacheable) response.headers.set('Cache-Control', LIST_CACHE_HEADER);
	return response;
};
