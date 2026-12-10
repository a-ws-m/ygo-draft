import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb } from '$lib/server/db';
import { drafts } from '$lib/server/db/schema';
import { fail, toDraft } from '$lib/server/api';

export const prerender = false;

/** Start a draft: creator-only. Replaces the `start_draft` RPC. */
export const POST = async ({ params, request, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const db = getDb();
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	if (!draft) return fail(404, 'Draft not found');
	if (draft.createdBy !== locals.user.id) return fail(403, 'Only the creator can start this draft');

	let participants = draft.participants ?? [];
	const body = (await request.json().catch(() => null)) as { participants?: string[] } | null;
	// TODO(P5): source participants from the draft-room Durable Object presence, not the body.
	if (Array.isArray(body?.participants)) participants = body.participants;

	await db
		.update(drafts)
		.set({ status: 'active', participants, connectedUsers: participants.length })
		.where(eq(drafts.id, params.id));

	const [updated] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	return json({ draft: toDraft(updated) });
};
