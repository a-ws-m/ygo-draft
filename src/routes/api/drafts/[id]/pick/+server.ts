import { json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { getDb } from '$lib/server/db';
import { cubes, drafts } from '$lib/server/db/schema';
import { fail } from '$lib/server/api';

export const prerender = false;

/** Async pick: claim one cube for the caller. Atomic — only an unpicked row is claimed. */
export const POST = async ({ params, request, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const body = (await request.json().catch(() => null)) as { index?: number } | null;
	const index = body?.index;
	if (typeof index !== 'number' || !Number.isInteger(index)) return fail(400, 'index is required');

	const db = getDb();
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	if (!draft) return fail(404, 'Draft not found');
	if (draft.draftMethod !== 'asynchronous') return fail(400, 'This draft is not asynchronous');
	if (!(draft.participants ?? []).includes(locals.user.id))
		return fail(403, 'You are not a participant in this draft');
	if (draft.status !== 'active') return fail(400, 'Draft is not active');

	const claimed = await db
		.update(cubes)
		.set({ picked: true, owner: locals.user.id })
		.where(and(eq(cubes.draftId, params.id), eq(cubes.index, index), eq(cubes.picked, false)))
		.returning({ id: cubes.id });
	if (claimed.length === 0) return fail(409, 'Card already picked');

	return json({ ok: true });
};
