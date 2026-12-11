import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { cubeUpvotes, publicCubes } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { canPublish } from '#lib/server/cubes-guard.ts';

export const prerender = false;

/**
 * Toggle the caller's upvote: the `cube_upvotes` PK row IS the vote, so this is an
 * insert (on) or delete (off). Verified accounts only. Returns the new state + count.
 */
export const POST = async ({ params, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');
	if (!canPublish(locals.user)) return fail(403, 'A verified account is required to upvote');

	const db = getDb();
	const [cube] = await db
		.select({ id: publicCubes.id, status: publicCubes.status })
		.from(publicCubes)
		.where(eq(publicCubes.id, params.id));
	if (!cube || cube.status !== 'published') return fail(404, 'Cube not found');

	const where = and(eq(cubeUpvotes.cubeId, params.id), eq(cubeUpvotes.userId, locals.user.id));
	const [existing] = await db.select({ cubeId: cubeUpvotes.cubeId }).from(cubeUpvotes).where(where);

	let upvoted: boolean;
	if (existing) {
		await db.delete(cubeUpvotes).where(where);
		upvoted = false;
	} else {
		await db
			.insert(cubeUpvotes)
			.values({ cubeId: params.id, userId: locals.user.id })
			.onConflictDoNothing();
		upvoted = true;
	}

	const [count] = await db
		.select({ n: sql<number>`count(*)` })
		.from(cubeUpvotes)
		.where(eq(cubeUpvotes.cubeId, params.id));

	return Response.json({ upvoted, count: count?.n ?? 0 });
};
