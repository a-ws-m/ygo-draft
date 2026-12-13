import { and, eq } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { cubeFavourites, cubeUpvotes, publicCubes } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { isDisplayNameAllowed } from '#lib/server/profanity.ts';
import {
	findCubeByName,
	launchCountSql,
	prepareCubeContent,
	toPublicCube,
	upvoteCountSql
} from '#lib/server/cubes.ts';
import type { CubePatch } from '#lib/api/types.ts';

export const prerender = false;

const NAME_MAX = 80;
const DESC_MAX = 2000;

/** Public detail: cube + all-time counts + the caller's upvote/favourite state. */
export const GET = async ({ params, locals }) => {
	const db = getDb();
	const [cube] = await db
		.select({
			id: publicCubes.id,
			name: publicCubes.name,
			description: publicCubes.description,
			authorId: publicCubes.authorId,
			authorName: publicCubes.authorName,
			visibility: publicCubes.visibility,
			status: publicCubes.status,
			cardCount: publicCubes.cardCount,
			cards: publicCubes.cards,
			isFeatured: publicCubes.isFeatured,
			createdAt: publicCubes.createdAt,
			updatedAt: publicCubes.updatedAt,
			upvotes: upvoteCountSql(null),
			uses: launchCountSql(null)
		})
		.from(publicCubes)
		.where(eq(publicCubes.id, params.id));
	// Unlisted cubes stay reachable by link; only soft-deleted ones 404.
	if (!cube || cube.status === 'removed') return fail(404, 'Cube not found');

	let hasUpvoted = false;
	let hasFavourited = false;
	if (locals.user) {
		const [vote] = await db
			.select({ cubeId: cubeUpvotes.cubeId })
			.from(cubeUpvotes)
			.where(and(eq(cubeUpvotes.cubeId, params.id), eq(cubeUpvotes.userId, locals.user.id)));
		hasUpvoted = !!vote;

		const [favourite] = await db
			.select({ cubeId: cubeFavourites.cubeId })
			.from(cubeFavourites)
			.where(and(eq(cubeFavourites.cubeId, params.id), eq(cubeFavourites.userId, locals.user.id)));
		hasFavourited = !!favourite;
	}

	return Response.json({
		cube: {
			...toPublicCube(cube, cube),
			cards: cube.cards,
			has_upvoted: hasUpvoted,
			has_favourited: hasFavourited
		}
	});
};

/** Author-only edit of name/description/visibility and/or the card list. */
export const PATCH = async ({ params, request, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const db = getDb();
	const [cube] = await db.select().from(publicCubes).where(eq(publicCubes.id, params.id));
	if (!cube) return fail(404, 'Cube not found');
	if (cube.authorId !== locals.user.id) return fail(403, 'Only the author can edit this cube');

	const body = (await request.json().catch(() => null)) as CubePatch | null;
	if (!body || typeof body !== 'object') return fail(400, 'Expected a JSON object');

	const set: Partial<typeof publicCubes.$inferInsert> = {};
	let touched = false;

	if (body.name !== undefined) {
		const name = typeof body.name === 'string' ? body.name.trim() : '';
		if (name.length < 1 || name.length > NAME_MAX)
			return fail(400, `name must be 1..${NAME_MAX} characters`);
		if (!isDisplayNameAllowed(name)) return fail(400, 'name contains disallowed language');
		set.name = name;
		touched = true;
	}
	if (body.description !== undefined) {
		const description = typeof body.description === 'string' ? body.description.trim() : '';
		if (description.length > DESC_MAX)
			return fail(400, `description must be at most ${DESC_MAX} characters`);
		if (description && !isDisplayNameAllowed(description))
			return fail(400, 'description contains disallowed language');
		set.description = description;
		touched = true;
	}
	if (body.visibility !== undefined) {
		if (body.visibility !== 'public' && body.visibility !== 'unlisted')
			return fail(400, "visibility must be 'public' or 'unlisted'");
		set.visibility = body.visibility;
		touched = true;
	}
	if (body.cards !== undefined) {
		// Same validation + content hash + aggregates as publish; the duplicate
		// check excludes this cube so it doesn't flag itself.
		const prepared = await prepareCubeContent(db, body.cards, {
			excludeId: params.id,
			allowDuplicate: body.allowDuplicate === true
		});
		if (prepared.kind === 'error') return fail(400, prepared.error);
		if (prepared.kind === 'duplicate')
			return Response.json(
				{ error: 'An identical cube already exists', existingCube: prepared.existingCube },
				{ status: 409 }
			);
		set.cards = prepared.content.cards;
		set.cardCount = prepared.content.cardCount;
		set.cardsHash = prepared.content.cardsHash;
		set.cardIdMin = prepared.content.cardIdMin;
		set.cardIdMax = prepared.content.cardIdMax;
		set.tcgDateMin = prepared.content.tcgDateMin;
		set.tcgDateMax = prepared.content.tcgDateMax;
		touched = true;
	}
	if (!touched) return fail(400, 'No cube fields to update');

	// Names are unique (partial index `public_cubes_name_unique`). Checked after
	// the card-list block so a card-list PATCH that also duplicates content still
	// gets the more useful identical-cube message first; a name clash is a 409.
	if (set.name !== undefined && set.name !== cube.name) {
		const nameTaken = await findCubeByName(db, set.name, params.id);
		if (nameTaken) return fail(409, 'That cube name is already taken');
	}

	try {
		await db.update(publicCubes).set(set).where(eq(publicCubes.id, params.id));
	} catch (e) {
		// The name check above has no transaction on D1, so a concurrent rename can
		// race past it and trip the unique index — same 409, not a 500.
		if (String(e).includes('UNIQUE')) return fail(409, 'That cube name is already taken');
		throw e;
	}

	const [updated] = await db
		.select({
			id: publicCubes.id,
			name: publicCubes.name,
			description: publicCubes.description,
			authorId: publicCubes.authorId,
			authorName: publicCubes.authorName,
			visibility: publicCubes.visibility,
			status: publicCubes.status,
			cardCount: publicCubes.cardCount,
			cards: publicCubes.cards,
			isFeatured: publicCubes.isFeatured,
			createdAt: publicCubes.createdAt,
			updatedAt: publicCubes.updatedAt,
			upvotes: upvoteCountSql(null),
			uses: launchCountSql(null)
		})
		.from(publicCubes)
		.where(eq(publicCubes.id, params.id));

	const [vote] = await db
		.select({ cubeId: cubeUpvotes.cubeId })
		.from(cubeUpvotes)
		.where(and(eq(cubeUpvotes.cubeId, params.id), eq(cubeUpvotes.userId, locals.user.id)));

	const [favourite] = await db
		.select({ cubeId: cubeFavourites.cubeId })
		.from(cubeFavourites)
		.where(and(eq(cubeFavourites.cubeId, params.id), eq(cubeFavourites.userId, locals.user.id)));

	return Response.json({
		cube: {
			...toPublicCube(updated, updated),
			cards: updated.cards,
			has_upvoted: !!vote,
			has_favourited: !!favourite
		}
	});
};

/** Author-only soft delete: flip `status` to `removed` (rows are kept). */
export const DELETE = async ({ params, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const db = getDb();
	const [cube] = await db.select().from(publicCubes).where(eq(publicCubes.id, params.id));
	if (!cube) return fail(404, 'Cube not found');
	if (cube.authorId !== locals.user.id) return fail(403, 'Only the author can delete this cube');

	await db.update(publicCubes).set({ status: 'removed' }).where(eq(publicCubes.id, params.id));
	return Response.json({ ok: true });
};
