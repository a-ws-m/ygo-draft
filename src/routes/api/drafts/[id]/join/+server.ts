import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { drafts } from '#lib/server/db/schema.ts';
import { fail, toDraft } from '#lib/server/api.ts';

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
	const cap = draft.numberOfPlayers ?? 0;
	if (participants.length >= cap) return fail(400, 'This draft is already full');

	// Atomic append: the new array is derived from the stored value inside the
	// UPDATE, so two concurrent joins can't both pass the read-time checks and have
	// the loser silently dropped. The WHERE re-checks status + capacity + membership
	// against the live row; 0 rows means the seat went to someone else (or we're
	// already in). Filling the last seat flips the draft active, mirroring the RPC.
	const updated = await db
		.update(drafts)
		.set({
			participants: sql`json_insert(${drafts.participants}, '$[#]', ${locals.user.id})`,
			status: sql`case when json_array_length(${drafts.participants}) + 1 >= ${cap} then 'active' else 'waiting' end`
		})
		.where(
			and(
				eq(drafts.id, params.id),
				eq(drafts.status, 'waiting'),
				sql`json_array_length(${drafts.participants}) < ${cap}`,
				sql`not exists (select 1 from json_each(${drafts.participants}) where value = ${locals.user.id})`
			)
		)
		.returning();
	if (updated.length === 0)
		return fail(409, 'This draft is already full or no longer accepting participants');

	return Response.json({ draft: toDraft(updated[0]) });
};
