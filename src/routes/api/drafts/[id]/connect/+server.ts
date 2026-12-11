import { LIVE_TICKET_SECRET } from '$app/env/private';
import { eq } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { getDb } from '#lib/server/db/index.ts';
import { drafts } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { signDraftTicket } from '#lib/draft-ticket.ts';

export const prerender = false;

/**
 * Mint a short-lived (60s) socket ticket for a user allowed into the draft. The
 * Worker verifies it with the same `LIVE_TICKET_SECRET` before forwarding the
 * upgrade to the `DraftRoom` DO — the DO is never public.
 *
 * While the draft is still `waiting`, the room is a capacity-capped waiting room
 * (`number_of_players` seats): a new user is admitted only if a seat is free;
 * an already-connected user may always reconnect without taking an extra seat.
 * Once active, only the creator or a participant may (re)connect. This is a
 * best-effort mirror of the DO's rule, which re-checks atomically on upgrade and
 * stays authoritative.
 */
export const GET = async ({ params, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');
	const secret = LIVE_TICKET_SECRET;
	if (!secret) return fail(503, 'Realtime unavailable');

	const db = getDb();
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, params.id));
	if (!draft) return fail(404, 'Draft not found');

	const isParticipant =
		draft.createdBy === locals.user.id || (draft.participants ?? []).includes(locals.user.id);

	if (draft.status === 'waiting') {
		const room = env.DRAFT_ROOM;
		if (!room) return fail(503, 'Realtime unavailable');
		const connected = await room.getByName(params.id).getPresence();
		if (!connected.includes(locals.user.id) && connected.length >= (draft.numberOfPlayers ?? 0))
			return fail(403, 'Draft room is full');
	} else if (!isParticipant) {
		return fail(403, 'Not a participant in this draft');
	}

	const ticket = await signDraftTicket(
		{ draftId: params.id, userId: locals.user.id, expiresAt: Date.now() + 60_000 },
		secret
	);
	return Response.json({ ticket }, { headers: { 'cache-control': 'no-store' } });
};
