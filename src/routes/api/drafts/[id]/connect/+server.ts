import { env } from '$env/dynamic/private';
import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb } from '$lib/server/db';
import { drafts } from '$lib/server/db/schema';
import { fail } from '$lib/server/api';
import { signDraftTicket } from '$lib/draft-ticket';

export const prerender = false;

/**
 * Mint a short-lived (60s) socket ticket for a participant-or-creator of the
 * draft. The Worker verifies it with the same `LIVE_TICKET_SECRET` before
 * forwarding the upgrade to the `DraftRoom` DO — the DO is never public.
 *
 * While the draft is still `waiting`, any signed-in user may take a seat: the
 * waiting-room presence *is* the participant list, which `POST .../start` then
 * persists (presence-sourced start). Once active, only creator/participants may
 * connect.
 */
export const GET = async ({ params, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');
	const secret = env.LIVE_TICKET_SECRET;
	if (!secret) return fail(503, 'Realtime unavailable');

	const db = getDb();
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	if (!draft) return fail(404, 'Draft not found');
	const isParticipant =
		draft.createdBy === locals.user.id || (draft.participants ?? []).includes(locals.user.id);
	if (!isParticipant && draft.status !== 'waiting')
		return fail(403, 'Not a participant in this draft');

	const ticket = await signDraftTicket(
		{ draftId: params.id, userId: locals.user.id, expiresAt: Date.now() + 60_000 },
		secret
	);
	return json({ ticket }, { headers: { 'cache-control': 'no-store' } });
};
