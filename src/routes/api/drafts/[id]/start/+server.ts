import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb } from '$lib/server/db';
import { drafts } from '$lib/server/db/schema';
import { fail, toDraft } from '$lib/server/api';

export const prerender = false;

/**
 * Start a draft: creator-only. Participants come from the `DraftRoom` Durable
 * Object's live presence (everyone connected to the waiting room), not a
 * client-supplied body. The creator check stays server-side; the resolved
 * participants/status are persisted to D1, then the DO is poked to init its
 * engine from D1 and broadcast `draft-started` + the first full state.
 */
export const POST = async ({ params, platform, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const db = getDb(platform);
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	if (!draft) return fail(404, 'Draft not found');
	if (draft.createdBy !== locals.user.id) return fail(403, 'Only the creator can start this draft');

	const room = platform?.env?.DRAFT_ROOM;
	if (!room) return fail(503, 'Realtime unavailable');

	const stub = room.getByName(params.id);
	const participants = await stub.getPresence();
	if (participants.length === 0) return fail(409, 'No players connected');

	await db
		.update(drafts)
		.set({ status: 'active', participants, connectedUsers: participants.length })
		.where(eq(drafts.id, params.id));

	const [updated] = await db.select().from(drafts).where(eq(drafts.id, params.id));

	// The DO reads the just-persisted row (participants, sizes) + cubes from D1.
	await stub.start(params.id);

	return json({ draft: toDraft(updated) });
};
