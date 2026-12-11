import { and, eq, or, sql } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { friendships, user } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { requireVerified } from '#lib/server/cubes-guard.ts';

export const prerender = false;

/** A friend counts as online when their last heartbeat is within this window. */
const ONLINE_WINDOW_SECONDS = 120;

/**
 * `GET /api/friends` — the caller's accepted friends (with an `online` flag),
 * their pending **incoming** requests, and their pending **outgoing** requests.
 * Verified accounts only. A friend is `online` when their `presence.last_seen_at`
 * is within 120 s.
 */
export const GET = async ({ locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');
	const me = requireVerified(locals.user).id;

	const db = getDb();
	const cutoff = Math.floor(Date.now() / 1000) - ONLINE_WINDOW_SECONDS;

	const friends = await db
		.select({
			id: user.id,
			name: user.name,
			handle: user.handle,
			online: sql<number>`exists (select 1 from presence p where p.user_id = ${user.id} and p.last_seen_at >= ${cutoff})`
		})
		.from(user)
		.innerJoin(
			friendships,
			or(
				and(eq(friendships.requesterId, me), eq(friendships.addresseeId, user.id)),
				and(eq(friendships.addresseeId, me), eq(friendships.requesterId, user.id))
			)!
		)
		.where(eq(friendships.status, 'accepted'));

	const incoming = await db
		.select({ id: user.id, name: user.name, handle: user.handle })
		.from(friendships)
		.innerJoin(user, eq(user.id, friendships.requesterId))
		.where(and(eq(friendships.addresseeId, me), eq(friendships.status, 'pending')));

	const outgoing = await db
		.select({ id: user.id, name: user.name, handle: user.handle })
		.from(friendships)
		.innerJoin(user, eq(user.id, friendships.addresseeId))
		.where(and(eq(friendships.requesterId, me), eq(friendships.status, 'pending')));

	return Response.json({
		friends: friends.map((f) => ({ ...f, online: f.online === 1 })),
		incoming,
		outgoing
	});
};

/**
 * `POST /api/friends { handle }` — create a `pending` friend request to the
 * account owning `handle`. Verified accounts only. Rejects self, an unknown
 * handle, and any existing pair in **either** direction (`409`).
 */
export const POST = async ({ request, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');
	const me = requireVerified(locals.user).id;

	const body = (await request.json().catch(() => null)) as { handle?: unknown } | null;
	const handle = typeof body?.handle === 'string' ? body.handle.trim() : '';
	if (!handle) return fail(400, 'handle is required');

	const db = getDb();
	const [target] = await db.select({ id: user.id }).from(user).where(eq(user.handle, handle));
	if (!target) return fail(404, 'No user with that handle');
	if (target.id === me) return fail(400, 'You cannot add yourself as a friend');

	const [existing] = await db
		.select({ status: friendships.status })
		.from(friendships)
		.where(
			or(
				and(eq(friendships.requesterId, me), eq(friendships.addresseeId, target.id)),
				and(eq(friendships.requesterId, target.id), eq(friendships.addresseeId, me))
			)
		);
	if (existing) return fail(409, 'A friend request already exists');

	await db.insert(friendships).values({ requesterId: me, addresseeId: target.id });
	return Response.json({ ok: true }, { status: 201 });
};
