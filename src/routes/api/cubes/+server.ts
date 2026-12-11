import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { cards, publicCubes, type CubeCard } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { canPublish } from '#lib/server/cubes-guard.ts';
import { isDisplayNameAllowed } from '#lib/server/profanity.ts';
import {
	CUBE_SORTS,
	CUBE_WINDOWS,
	launchCountSql,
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
const MAX_CARDS = 15000; // mirrors the draft pool ceiling
const ID_CHUNK = 100; // D1 caps a statement at 100 bound params
const LIST_LIMIT = 200;
// Per-account publish quota (F7): a total cap plus a daily rate.
const MAX_PUBLISHED = 20;
const MAX_PUBLISHED_PER_DAY = 3;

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

	const input = body.cards;
	if (!Array.isArray(input) || input.length === 0)
		return fail(400, 'cards must be a non-empty array');
	if (input.length > MAX_CARDS) return fail(400, `cards must contain at most ${MAX_CARDS} entries`);
	const indexes = new Set<number>();
	const cubeCards: CubeCard[] = [];
	for (const c of input) {
		if (!Number.isInteger(c.card_id) || c.card_id <= 0)
			return fail(400, 'Each card needs an integer card_id > 0');
		if (!Number.isInteger(c.index)) return fail(400, 'Each card needs an integer index');
		if (indexes.has(c.index)) return fail(400, 'Card indexes must be unique');
		indexes.add(c.index);
		cubeCards.push({ card_id: c.card_id, index: c.index, custom_rarity: c.custom_rarity ?? null });
	}

	const db = getDb();

	// Every card_id must exist; chunked to stay under D1's 100-param cap.
	const cardIds = [...new Set(cubeCards.map((c) => c.card_id))];
	const known = new Set<number>();
	for (let i = 0; i < cardIds.length; i += ID_CHUNK) {
		const rows = await db
			.select({ id: cards.id })
			.from(cards)
			.where(inArray(cards.id, cardIds.slice(i, i + ID_CHUNK)));
		for (const r of rows) known.add(r.id);
	}
	const unknown = cardIds.find((id) => !known.has(id));
	if (unknown !== undefined) return fail(400, `card_id ${unknown} does not exist`);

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
	await db.insert(publicCubes).values({
		id,
		name,
		description,
		authorId: locals.user.id,
		authorName: locals.user.name, // snapshot at publish
		authorHandle: locals.user.handle ?? null,
		visibility,
		status: 'published',
		cardCount: cubeCards.length,
		cards: cubeCards
	});

	return Response.json({ id }, { status: 201 });
};

/**
 * Public list. Sort/window are whitelisted (defaults `upvotes`/`30d`); counts are
 * windowed correlated sub-selects. `mine=1` returns the caller's own cubes
 * (unlisted + removed included) and requires a session.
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
	if (mine && !locals.user) return fail(401, 'Unauthorized');

	const db = getDb();
	const cutoff = windowCutoff(window);
	const upvotes = upvoteCountSql(cutoff);
	const uses = launchCountSql(cutoff);
	const orderCol =
		sort === 'uses' ? uses : sort === 'recent' ? sql`${publicCubes.createdAt}` : upvotes;

	const where = mine
		? eq(publicCubes.authorId, locals.user!.id)
		: and(eq(publicCubes.status, 'published'), eq(publicCubes.visibility, 'public'));

	const rows = await db
		.select({
			id: publicCubes.id,
			name: publicCubes.name,
			description: publicCubes.description,
			authorId: publicCubes.authorId,
			authorName: publicCubes.authorName,
			authorHandle: publicCubes.authorHandle,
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
		.where(where)
		.orderBy(sql`is_featured desc`, sql`${orderCol} desc`, sql`created_at desc`)
		.limit(LIST_LIMIT);

	return Response.json({ cubes: rows.map((r) => toPublicCube(r, r)) });
};
