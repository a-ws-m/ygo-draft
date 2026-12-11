import { and, eq } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { cubeFavourites, publicCubes } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { canPublish } from '#lib/server/cubes-guard.ts';

export const prerender = false;

/**
 * Toggle the caller's favourite: the `cube_favourites` PK row IS the state, so
 * this is an insert (on) or delete (off). Verified accounts only, same gate as
 * upvotes. Favourites are **private** — the response carries no public count.
 */
export const POST = async ({ params, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');
	if (!canPublish(locals.user)) return fail(403, 'A verified account is required to favourite');

	const db = getDb();
	const [cube] = await db
		.select({ id: publicCubes.id, status: publicCubes.status })
		.from(publicCubes)
		.where(eq(publicCubes.id, params.id));
	if (!cube || cube.status !== 'published') return fail(404, 'Cube not found');

	const where = and(
		eq(cubeFavourites.cubeId, params.id),
		eq(cubeFavourites.userId, locals.user.id)
	);
	const [existing] = await db
		.select({ cubeId: cubeFavourites.cubeId })
		.from(cubeFavourites)
		.where(where);

	let favourited: boolean;
	if (existing) {
		await db.delete(cubeFavourites).where(where);
		favourited = false;
	} else {
		await db
			.insert(cubeFavourites)
			.values({ cubeId: params.id, userId: locals.user.id })
			.onConflictDoNothing();
		favourited = true;
	}

	return Response.json({ favourited });
};
