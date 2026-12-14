import { env } from 'cloudflare:workers';
import { getDb } from '#lib/server/db/index.ts';
import { fail } from '#lib/server/api.ts';
import { startDraft } from '#lib/server/draft-start.ts';

export const prerender = false;

/**
 * Start a draft: creator-only. Thin wrapper around `startDraft`, which owns the
 * creator check, status guard, presence roster and rollback.
 */
export const POST = async ({ params, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const r = await startDraft(getDb(), env.DRAFT_ROOM, params.id, locals.user.id);
	return r.ok ? Response.json({ draft: r.draft }) : fail(r.status, r.error);
};
