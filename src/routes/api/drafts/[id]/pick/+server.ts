import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { getDb } from '#lib/server/db/index.ts';
import { cubes, drafts } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { recordCubeLaunch } from '#lib/server/cube-launches.ts';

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
	const participants = draft.participants ?? [];
	const participantIndex = participants.indexOf(locals.user.id);
	if (participantIndex === -1) return fail(403, 'You are not a participant in this draft');
	// Async drafting means picking at your own pace, so a participant may pick
	// before every seat is taken; late joiners keep their own untouched slice.
	if (draft.status !== 'waiting' && draft.status !== 'active')
		return fail(400, 'Draft is not active');

	// Every participant owns a disjoint contiguous slice of the pool (same formula
	// enforced at creation); reject a pick outside the caller's slice.
	const packSize = draft.packSize ?? 0;
	const picksPerPack = draft.picksPerPack ?? 1;
	const targetDeckSize =
		draft.draftedDeckSize ?? Math.floor((draft.poolSize ?? 0) / (draft.numberOfPlayers ?? 1));
	const totalPacks = Math.ceil(targetDeckSize / picksPerPack);
	const rangeStart = participantIndex * packSize * totalPacks;
	const rangeEnd = rangeStart + packSize * totalPacks - 1;
	if (index < rangeStart || index > rangeEnd)
		return fail(403, `Pick index ${index} is outside your range ${rangeStart}..${rangeEnd}`);

	// Claim the pool parent and its attached rows together. The child update only
	// runs when the parent update in the same batch actually claimed the row, so a
	// duplicate/racing pick cannot strand a partial bundle.
	const parentOwned = sql`exists (
		select 1 from cubes p
		where p.draft_id = ${params.id}
		  and p."index" = ${index}
		  and p.owner = ${locals.user.id}
		  and p.picked = 1
	)`;
	const [claimed] = await db.batch([
		db
			.update(cubes)
			.set({ picked: true, owner: locals.user.id })
			.where(
				and(
					eq(cubes.draftId, params.id),
					eq(cubes.index, index),
					eq(cubes.picked, false),
					isNull(cubes.bundleParentIndex),
					eq(cubes.isFree, false)
				)
			)
			.returning({ id: cubes.id }),
		db
			.update(cubes)
			.set({ picked: true, owner: locals.user.id })
			.where(
				and(
					eq(cubes.draftId, params.id),
					eq(cubes.bundleParentIndex, index),
					eq(cubes.picked, false),
					parentOwned
				)
			)
			.returning({ id: cubes.id })
	]);
	if (claimed.length === 0) return fail(409, 'Card already picked');

	// Async drafts have no DO, so whole-draft completion is detected here: every
	// participant must have filled their target deck. The status flip is the race
	// guard — only the winner of `active → finished` records the launch.
	const target =
		draft.draftedDeckSize ?? Math.floor((draft.poolSize ?? 0) / (draft.numberOfPlayers ?? 1));
	const counts = await db
		.select({ owner: cubes.owner, n: sql<number>`count(*)` })
		.from(cubes)
		.where(
			and(
				eq(cubes.draftId, params.id),
				eq(cubes.picked, true),
				isNull(cubes.bundleParentIndex),
				eq(cubes.isFree, false)
			)
		)
		.groupBy(cubes.owner);
	const picked = new Map(counts.map((r) => [r.owner, r.n]));
	// Completing a deck is not enough while seats are open: finishing now would
	// close the draft before the remaining participants could join.
	const rosterFull = participants.length >= (draft.numberOfPlayers ?? 0);
	const allDone =
		participants.length > 0 &&
		rosterFull &&
		participants.every((p) => (picked.get(p) ?? 0) >= target);
	if (allDone) {
		const finished = await db
			.update(drafts)
			.set({ status: 'finished' })
			.where(and(eq(drafts.id, params.id), inArray(drafts.status, ['waiting', 'active'])))
			.returning({ id: drafts.id });
		if (finished.length > 0) await recordCubeLaunch(env.DB, params.id);
	}

	return Response.json({ ok: true });
};
