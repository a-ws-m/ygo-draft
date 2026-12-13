import { and, eq } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { friendships } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { requireVerified } from '#lib/server/cubes-guard.ts';

export const prerender = false;

/**
 * `POST /api/friends/[id]/respond { accept }` — the addressee of a pending
 * request accepts or declines it. `[id]` is the **requester's user id** (a
 * friendship is identified by the directed pair, not a row id). `accept: true`
 * flips `status` to `'accepted'`; `false` deletes the row. Verified accounts
 * only, and only the addressee may respond.
 */
export const POST = async ({ params, request, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');
	const me = requireVerified(locals.user).id;

	const body = (await request.json().catch(() => null)) as { accept?: unknown } | null;
	if (typeof body?.accept !== 'boolean') return fail(400, 'accept (boolean) is required');

	const db = getDb();
	const where = and(
		eq(friendships.requesterId, params.id),
		eq(friendships.addresseeId, me),
		eq(friendships.status, 'pending')
	);
	const [row] = await db
		.select({ requesterId: friendships.requesterId })
		.from(friendships)
		.where(where);
	if (!row) return fail(404, 'No pending friend request');

	if (body.accept) await db.update(friendships).set({ status: 'accepted' }).where(where);
	else await db.delete(friendships).where(where);

	return Response.json({ ok: true, accepted: body.accept });
};
