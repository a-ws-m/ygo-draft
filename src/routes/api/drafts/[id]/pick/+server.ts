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
	if (packSize < 1 || picksPerPack < 1 || targetDeckSize < 1)
		return fail(400, 'Draft has an invalid asynchronous shape');
	const totalPacks = Math.ceil(targetDeckSize / picksPerPack);
	const rangeStart = participantIndex * packSize * totalPacks;
	const rangeEnd = rangeStart + packSize * totalPacks - 1;
	if (index < rangeStart || index > rangeEnd)
		return fail(403, `Pick index ${index} is outside your range ${rangeStart}..${rangeEnd}`);

	// A pick is valid only while the caller is below their target deck and inside
	// the pack their current pick count has reached. Both predicates are evaluated
	// inside the write, against the live row, so a stale client or a concurrent
	// request cannot jump ahead to a future pack or bank extra cards.
	const pickedBefore = sql<number>`(
		select count(*) from cubes c
		where c.draft_id = ${params.id}
		  and c.owner = ${locals.user.id}
		  and c.picked = 1
		  and c.bundle_parent_index is null
		  and c.is_free = 0
	)`;
	const currentPackStart = sql<number>`(
		${participantIndex} * ${packSize} * ${totalPacks}
		+ floor(${pickedBefore} / ${picksPerPack}) * ${packSize}
	)`;
	const draftOpen = sql`exists (
		select 1 from drafts d
		where d.id = ${params.id} and d.status in ('waiting', 'active')
	)`;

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
	// The final statement reconciles completion in the same D1 batch: a crash after
	// the claim cannot leave a completed draft stuck active. Only a full roster
	// whose participants have all reached the target flips finished.
	const finished = db
		.update(drafts)
		.set({
			status: 'finished',
			finishedAt: sql`coalesce(${drafts.finishedAt}, unixepoch())`
		})
		.where(
			and(
				eq(drafts.id, params.id),
				inArray(drafts.status, ['waiting', 'active']),
				sql`json_array_length(${drafts.participants}) >= ${draft.numberOfPlayers ?? 0}`,
				sql`not exists (
					select 1 from json_each(${drafts.participants}) p
					where (
						select count(*) from cubes c
						where c.draft_id = ${drafts.id}
						  and c.owner = p.value
						  and c.picked = 1
						  and c.bundle_parent_index is null
						  and c.is_free = 0
					) < ${targetDeckSize}
				)`
			)
		)
		.returning({ id: drafts.id });
	const [claimed, , completed] = await db.batch([
		db
			.update(cubes)
			.set({ picked: true, owner: locals.user.id })
			.where(
				and(
					eq(cubes.draftId, params.id),
					eq(cubes.index, index),
					eq(cubes.picked, false),
					isNull(cubes.bundleParentIndex),
					eq(cubes.isFree, false),
					sql`${pickedBefore} < ${targetDeckSize}`,
					sql`${index} >= ${currentPackStart}`,
					sql`${index} < ${currentPackStart} + ${packSize}`,
					draftOpen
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
			.returning({ id: cubes.id }),
		finished
	]);
	if (claimed.length === 0) return fail(409, 'Pick is not available in your current pack or deck');
	if (completed.length > 0) await recordCubeLaunch(env.DB, params.id);

	return Response.json({ ok: true });
};
