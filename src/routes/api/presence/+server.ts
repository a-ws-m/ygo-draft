import { sql } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { presence } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';

export const prerender = false;

/**
 * Presence heartbeat. Called ~once a minute per signed-in user, so this is a
 * single idempotent upsert of `(user_id, unixepoch())` — no body, no read.
 * Session-gated (anonymous sessions included; the friends list is the verified
 * gate).
 */
export const POST = async ({ locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	await getDb()
		.insert(presence)
		.values({ userId: locals.user.id })
		.onConflictDoUpdate({
			target: presence.userId,
			set: { lastSeenAt: sql`(unixepoch())` },
			// Only touch the row when it is actually stale. An online window is 120 s
			// and the heartbeat runs every 60 s, so requiring >60 s since the last
			// write halves the writes with no change to the online indicator.
			where: sql`${presence.lastSeenAt} < unixepoch() - 60`
		});

	return Response.json({ ok: true });
};
