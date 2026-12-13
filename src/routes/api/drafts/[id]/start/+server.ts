import { eq } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { getDb } from '#lib/server/db/index.ts';
import { drafts } from '#lib/server/db/schema.ts';
import { fail, toDraft } from '#lib/server/api.ts';

export const prerender = false;

/**
 * Start a draft: creator-only. Participants come from the `DraftRoom` Durable
 * Object's live presence (everyone connected to the waiting room), not a
 * client-supplied body. The creator check stays server-side; the resolved
 * participants/status are persisted to D1, then the DO is poked to init its
 * engine from D1 and broadcast `draft-started` + the first full state.
 */
export const POST = async ({ params, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const db = getDb();
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	if (!draft) return fail(404, 'Draft not found');
	if (draft.createdBy !== locals.user.id) return fail(403, 'Only the creator can start this draft');
	// Start is a one-way transition out of `waiting`: re-running it on a live or
	// finished draft would desync D1 from the DO (rewrite participants from current
	// presence, or flip a finished room back to `active`).
	if (draft.status !== 'waiting')
		return fail(409, `Draft cannot be started from status '${draft.status}'`);

	const room = env.DRAFT_ROOM;
	if (!room) return fail(503, 'Realtime unavailable');

	const stub = room.getByName(params.id);
	const participants = await stub.getPresence();
	if (participants.length === 0) return fail(409, 'No players connected');

	await db.update(drafts).set({ status: 'active', participants }).where(eq(drafts.id, params.id));

	const [updated] = await db.select().from(drafts).where(eq(drafts.id, params.id));

	// The DO reads the just-persisted row (participants, sizes) + cubes from D1.
	// A failure here must not leave the draft `active` with no engine state.
	try {
		await stub.start(params.id);
	} catch (e) {
		console.error('Failed to start draft', e);
		await db.update(drafts).set({ status: 'waiting' }).where(eq(drafts.id, params.id));
		return fail(500, 'Failed to start draft');
	}

	return Response.json({ draft: toDraft(updated) });
};
