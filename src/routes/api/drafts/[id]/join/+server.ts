import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb } from '$lib/server/db';
import { drafts } from '$lib/server/db/schema';
import { fail, toDraft } from '$lib/server/api';

export const prerender = false;

/** Join an async draft by appending the caller to `participants`. Replaces the `join_async_draft` RPC. */
export const POST = async ({ params, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const db = getDb();
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	if (!draft) return fail(404, 'Draft not found');
	if (draft.draftMethod !== 'asynchronous') return fail(400, 'This draft is not asynchronous');
	if (draft.status !== 'waiting')
		return fail(400, 'This draft is no longer accepting participants');

	const participants = draft.participants ?? [];
	if (participants.includes(locals.user.id))
		return fail(400, 'You are already a participant in this draft');
	if (participants.length >= (draft.numberOfPlayers ?? 0))
		return fail(400, 'This draft is already full');

	const next = [...participants, locals.user.id];
	// Filling the last seat flips the draft active, mirroring the old RPC.
	const full = next.length >= (draft.numberOfPlayers ?? Infinity);

	await db
		.update(drafts)
		.set({ participants: next, ...(full ? { status: 'active' } : {}) })
		.where(eq(drafts.id, params.id));

	const [updated] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	return json({ draft: toDraft(updated) });
};
