import { json } from '@sveltejs/kit';
import { asc, eq } from 'drizzle-orm';
import { getDb } from '$lib/server/db';
import { cubes, drafts } from '$lib/server/db/schema';
import { fail, toCube, toDraft } from '$lib/server/api';

export const prerender = false;

/** Public read: the draft row plus its cubes in index order. */
export const GET = async ({ params }) => {
	const db = getDb();
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	if (!draft) return fail(404, 'Draft not found');

	const cubeRows = await db
		.select()
		.from(cubes)
		.where(eq(cubes.draftId, params.id))
		.orderBy(asc(cubes.index));

	return json({ draft: toDraft(draft), cubes: cubeRows.map(toCube) });
};
