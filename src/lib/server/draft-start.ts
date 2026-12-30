import { eq } from 'drizzle-orm';
import type { Db } from '#lib/server/db/index.ts';
import { drafts } from '#lib/server/db/schema.ts';
import { toDraft } from '#lib/server/api.ts';
import type { DraftRow } from '#lib/api/types.ts';

export type StartDraftResult =
	{ ok: true; draft: DraftRow } | { ok: false; status: number; error: string };

/**
 * Start a draft: creator-only. Participants are the stored `drafts.participants`
 * (seats already claimed — a web join, or an earlier Discord Join) unioned with
 * the `DraftRoom` Durable Object's live presence (everyone connected to the
 * waiting room), never a client-supplied body. The creator check stays
 * server-side; the resolved participants/status are persisted to D1, then the DO
 * is poked to init its engine from D1 and broadcast `draft-started` + the first
 * full state.
 */
export async function startDraft(
	db: Db,
	room: Env['DRAFT_ROOM'] | undefined,
	draftId: string,
	userId: string
): Promise<StartDraftResult> {
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, draftId));
	if (!draft) return { ok: false, status: 404, error: 'Draft not found' };
	if (draft.createdBy !== userId)
		return { ok: false, status: 403, error: 'Only the creator can start this draft' };
	// Async drafts have no live engine: they start automatically at creation and
	// their participants draft independently against D1.
	if (draft.draftMethod === 'asynchronous')
		return { ok: false, status: 409, error: 'Async drafts start automatically' };
	// Start is a one-way transition out of `waiting`: re-running it on a live or
	// finished draft would desync D1 from the DO (rewrite participants from current
	// presence, or flip a finished room back to `active`).
	if (draft.status !== 'waiting')
		return {
			ok: false,
			status: 409,
			error: `Draft cannot be started from status '${draft.status}'`
		};

	if (!room) return { ok: false, status: 503, error: 'Realtime unavailable' };

	const stub = room.getByName(draftId);
	const presence = await stub.connectedUserIds();
	// Seats claimed elsewhere (a web join, or an earlier Discord join) persist in
	// D1; live presence adds whoever is currently in the waiting room.
	const participants = [...new Set([...(draft.participants ?? []), ...presence])];
	if (participants.length === 0) return { ok: false, status: 409, error: 'No players connected' };
	const capacity = draft.numberOfPlayers ?? 0;
	if (participants.length > capacity)
		return { ok: false, status: 409, error: 'Draft roster exceeds its player capacity' };

	await db.update(drafts).set({ status: 'active', participants }).where(eq(drafts.id, draftId));

	const [updated] = await db.select().from(drafts).where(eq(drafts.id, draftId));

	// The DO reads the just-persisted row (participants, sizes) + cubes from D1.
	// A failure here must not leave the draft `active` with no engine state.
	try {
		await stub.start(draftId);
	} catch (e) {
		console.error('Failed to start draft', e);
		await db.update(drafts).set({ status: 'waiting' }).where(eq(drafts.id, draftId));
		return { ok: false, status: 500, error: 'Failed to start draft' };
	}

	return { ok: true, draft: toDraft(updated) };
}
