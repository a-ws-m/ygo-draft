import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Db } from '#lib/server/db/index.ts';
import { cards, cubes, drafts, publicCubes } from '#lib/server/db/schema.ts';
import type { CreateDraftRequest } from '#lib/api/types.ts';
import { rochesterPlan } from '#lib/utils/rochester.ts';

export type CreateDraftResult =
	| { ok: true; id: string }
	| { ok: false; status: number; error: string };

// Server-side policing that replaced the dropped DB triggers/CHECKs (D1 has no RLS).
const MAX_DRAFTS_PER_DAY = 100; // was `check_user_draft_limit`
const MAX_POOL_SIZE = 15000; // the whole `cards` table; was `max_pool_size` CHECK + `enforce_max_cards_per_draft`
const MAX_PLAYERS = 10; // was `max_players_limit` CHECK
// App-wide minimums (owner decision): an undersized cube isn't a real draft.
const MIN_POOL_SIZE = 24;
export const MIN_DRAFTED_DECK_SIZE = 8;
const MAX_NAME_LENGTH = 60; // draft label cap, enforced server-side
const DRAFT_METHODS = new Set(['winston', 'rochester', 'grid', 'asynchronous']);
// D1 caps a statement at 100 bound params. Drizzle binds 5 per cube row
// (draft_id, card_id, index, picked, custom_rarity) → 20 rows per insert.
const CUBE_BATCH = 20;
const ID_CHUNK = 100; // D1 caps each statement at 100 bound params.
// Statements are grouped into `db.batch` calls: a batch is ONE round-trip (and one
// subrequest), while each inner statement still respects the 100-param cap. At the
// 15k ceiling that is ~9 round-trips (150 card-id checks + 750 inserts), far under
// D1's ~1000-subrequest limit.
const STATEMENTS_PER_BATCH = 100;

type BatchItem = Parameters<Db['batch']>[0];

const chunk = <T>(arr: T[], size: number): T[][] => {
	const out: T[][] = [];
	for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
	return out;
};

/** Optional size field: absent is fine, otherwise a positive integer ≤ max. */
const sizeError = (value: unknown, name: string): string | null =>
	value === undefined || value === null
		? null
		: !Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_POOL_SIZE
			? `${name} must be 1..${MAX_POOL_SIZE}`
			: null;

/** Create a draft then bulk-insert its cubes. Written only by the creator. */
export async function createDraft(
	db: Db,
	body: CreateDraftRequest,
	userId: string
): Promise<CreateDraftResult> {
	const d = body?.draft;
	const cubeInput = body?.cubes;
	if (!d || !Array.isArray(cubeInput))
		return { ok: false, status: 400, error: 'Expected { draft, cubes }' };
	if (!d.draft_method) return { ok: false, status: 400, error: 'draft_method is required' };
	if (!DRAFT_METHODS.has(d.draft_method))
		return {
			ok: false,
			status: 400,
			error: `draft_method must be one of ${[...DRAFT_METHODS].join(', ')}`
		};
	if (!Number.isInteger(d.pool_size) || d.pool_size < 1 || d.pool_size > MAX_POOL_SIZE)
		return { ok: false, status: 400, error: `pool_size must be 1..${MAX_POOL_SIZE}` };
	if (d.pool_size < MIN_POOL_SIZE)
		return { ok: false, status: 400, error: `pool_size must be at least ${MIN_POOL_SIZE}` };
	if (
		!Number.isInteger(d.number_of_players) ||
		d.number_of_players < 1 ||
		d.number_of_players > MAX_PLAYERS
	)
		return { ok: false, status: 400, error: `number_of_players must be 1..${MAX_PLAYERS}` };
	// Only async drafts may be solo: a single-account draft is a legitimate async
	// flow, but a non-async draft below 2 players isn't a real multiplayer draft.
	if (d.draft_method !== 'asynchronous' && d.number_of_players < 2)
		return {
			ok: false,
			status: 400,
			error: 'number_of_players must be at least 2 for non-asynchronous drafts'
		};
	if (d.fair_rochester_order !== undefined && typeof d.fair_rochester_order !== 'boolean')
		return { ok: false, status: 400, error: 'fair_rochester_order must be a boolean' };
	if (d.show_all_decks !== undefined && typeof d.show_all_decks !== 'boolean')
		return { ok: false, status: 400, error: 'show_all_decks must be a boolean' };
	// Optional host option: advertise in the Discord #lfg channel. Validated only —
	// the advert itself is fired by the route after this create succeeds.
	if (body.advertise !== undefined && typeof body.advertise !== 'boolean')
		return { ok: false, status: 400, error: 'advertise must be a boolean' };
	// Optional label: a non-string is rejected; otherwise trimmed and capped at 60.
	if (d.name !== undefined && d.name !== null && typeof d.name !== 'string')
		return { ok: false, status: 400, error: 'name must be a string' };
	const draftName = typeof d.name === 'string' ? d.name.trim().slice(0, MAX_NAME_LENGTH) : null;
	for (const [name, value] of [
		['pack_size', d.pack_size],
		['number_of_piles', d.number_of_piles],
		['drafted_deck_size', d.drafted_deck_size]
	] as const) {
		const err = sizeError(value, name);
		if (err) return { ok: false, status: 400, error: err };
	}
	if (d.drafted_deck_size != null && d.drafted_deck_size < MIN_DRAFTED_DECK_SIZE)
		return {
			ok: false,
			status: 400,
			error: `drafted_deck_size must be at least ${MIN_DRAFTED_DECK_SIZE}`
		};
	// Async drafts slice the pool into one disjoint contiguous range per participant
	// (asyncDraftManager.ts). The pool must cover every slice or the later
	// participants read past the end and get empty packs. Mirrors the client formula.
	if (d.draft_method === 'asynchronous') {
		const packSize = d.pack_size;
		if (!packSize)
			return { ok: false, status: 400, error: 'pack_size is required for asynchronous drafts' };
		const picksPerPack = d.picks_per_pack ?? 1;
		if (!Number.isInteger(picksPerPack) || picksPerPack < 1)
			return { ok: false, status: 400, error: 'picks_per_pack must be a positive integer' };
		if (picksPerPack > packSize)
			return { ok: false, status: 400, error: 'picks_per_pack cannot exceed pack_size' };
		const targetDeckSize = d.drafted_deck_size ?? Math.floor(d.pool_size / d.number_of_players);
		const required = d.number_of_players * packSize * Math.ceil(targetDeckSize / picksPerPack);
		if (d.pool_size < required)
			return {
				ok: false,
				status: 400,
				error:
					`pool_size ${d.pool_size} is too small: an asynchronous draft for ` +
					`${d.number_of_players} players needs at least number_of_players × pack_size × ` +
					`ceil(drafted_deck_size / picks_per_pack) = ${required}`
			};
		// The cube rows must cover every slice, not just fit within `pool_size`:
		// a short payload leaves the later slices empty, so those picks 403 forever
		// and the draft can never reach `finished`.
		if (cubeInput.length < required)
			return {
				ok: false,
				status: 400,
				error:
					`cubes has ${cubeInput.length} entries: an asynchronous draft for ` +
					`${d.number_of_players} players needs at least ${required}`
			};
	}
	// Rochester opens `rounds = ceil(deck / pack)` rounds of `players` full packs, so
	// the cube must supply exactly `players × pack_size × rounds` cards. The plan is
	// re-derived here rather than trusted from the client: a short pool would leave
	// the last packs empty and the draft unable to finish.
	let rochester: ReturnType<typeof rochesterPlan> | null = null;
	if (d.draft_method === 'rochester') {
		const packSize = d.pack_size;
		if (!packSize)
			return { ok: false, status: 400, error: 'pack_size is required for Rochester drafts' };
		const deckSize = d.drafted_deck_size;
		if (!deckSize)
			return {
				ok: false,
				status: 400,
				error: 'drafted_deck_size is required for Rochester drafts'
			};
		if (packSize < d.number_of_players)
			return {
				ok: false,
				status: 400,
				error: `pack_size must be at least number_of_players (${d.number_of_players})`
			};
		rochester = rochesterPlan(d.number_of_players, packSize, deckSize);
		if (d.pool_size !== rochester.poolRequired)
			return {
				ok: false,
				status: 400,
				error:
					`pool_size must be ${rochester.poolRequired} for a Rochester draft: ` +
					`${d.number_of_players} players × ${packSize} cards × ${rochester.rounds} rounds`
			};
		if (cubeInput.length < rochester.poolRequired)
			return {
				ok: false,
				status: 400,
				error: `pool_size ${d.pool_size} needs at least ${rochester.poolRequired}; cubes has ${cubeInput.length}`
			};
	}
	if (cubeInput.length === 0 || (!rochester && cubeInput.length > d.pool_size))
		return {
			ok: false,
			status: 400,
			error: `cubes must contain 1..${d.pool_size} entries`
		};
	// Cube checks run before any insert, so a bad cube leaves no draft row behind.
	for (const c of cubeInput) {
		if (!Number.isInteger(c.card_id) || c.card_id <= 0)
			return { ok: false, status: 400, error: 'Each cube needs an integer card_id > 0' };
		if (!Number.isInteger(c.index))
			return { ok: false, status: 400, error: 'Each cube needs an integer index' };
	}
	// Rochester deals exactly the planned pool (the payload builder already trims);
	// this sort-and-slice is the safety net for a surplus payload.
	const insertCubes = rochester
		? [...cubeInput].sort((a, b) => a.index - b.index).slice(0, rochester.poolRequired)
		: cubeInput;
	const cubeIndexes = new Set<number>();
	let minIndex = Infinity;
	let maxIndex = -Infinity;
	for (const c of insertCubes) {
		if (cubeIndexes.has(c.index))
			return { ok: false, status: 400, error: 'Cube indexes must be unique' };
		cubeIndexes.add(c.index);
		if (c.index < minIndex) minIndex = c.index;
		if (c.index > maxIndex) maxIndex = c.index;
	}
	// Async slices and Rochester packs address the pool as a contiguous 0-based range
	// (packSlice and the pick route both index directly), so a gap or offset would
	// hand a participant the wrong cards.
	if (
		(d.draft_method === 'asynchronous' || rochester) &&
		(minIndex !== 0 || maxIndex !== insertCubes.length - 1)
	)
		return { ok: false, status: 400, error: 'Cube indexes must be a contiguous 0-based range' };

	// Optional launch source: must be a live public cube. The launch itself is
	// recorded only when the draft finishes (see `recordCubeLaunch`).
	if (d.source_cube_id != null) {
		if (typeof d.source_cube_id !== 'string' || d.source_cube_id.length === 0)
			return { ok: false, status: 400, error: 'source_cube_id must be a non-empty string' };
		const [cube] = await db
			.select({ id: publicCubes.id })
			.from(publicCubes)
			.where(and(eq(publicCubes.id, d.source_cube_id), eq(publicCubes.status, 'published')));
		if (!cube) return { ok: false, status: 400, error: `cube ${d.source_cube_id} does not exist` };
	}

	// Every card_id must exist in `cards`; the checks are grouped into `db.batch`
	// round-trips (each statement still ≤100 bound params).
	const cardIds = [...new Set(insertCubes.map((c) => c.card_id))];
	const knownCardIds = new Set<number>();
	const idChecks = chunk(cardIds, ID_CHUNK).map((part) =>
		db.select({ id: cards.id }).from(cards).where(inArray(cards.id, part))
	);
	for (const group of chunk(idChecks, STATEMENTS_PER_BATCH)) {
		const results = (await db.batch(group as unknown as BatchItem)) as unknown as {
			id: number;
		}[][];
		for (const rows of results) for (const r of rows) knownCardIds.add(r.id);
	}
	const unknownCardId = cardIds.find((id) => !knownCardIds.has(id));
	if (unknownCardId !== undefined)
		return { ok: false, status: 400, error: `card_id ${unknownCardId} does not exist` };

	// Per-user daily draft limit (was a DB trigger before the D1 move).
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const [row] = await db
		.select({ n: sql<number>`count(*)` })
		.from(drafts)
		.where(and(eq(drafts.createdBy, userId), gte(drafts.createdAt, since)));
	if ((row?.n ?? 0) >= MAX_DRAFTS_PER_DAY)
		return { ok: false, status: 429, error: 'Daily draft limit reached' };

	// D1 has no interactive transactions. Insert the draft first (so the cubes' FK resolves),
	// then bulk-insert cubes in batches. On failure, drop the draft — its cascade clears any cubes.
	const id = crypto.randomUUID();
	await db.insert(drafts).values({
		id,
		createdBy: userId, // never trust a client-supplied owner
		participants: [userId], // server-derived; the start route fills the roster
		status: 'waiting',
		draftMethod: d.draft_method,
		poolSize: d.pool_size,
		numberOfPlayers: d.number_of_players,
		numberOfPiles: d.number_of_piles ?? null,
		packSize: d.pack_size ?? null,
		draftedDeckSize: d.drafted_deck_size ?? null,
		picksPerPack: d.picks_per_pack ?? 1,
		fairRochesterOrder: d.draft_method === 'rochester' && d.fair_rochester_order === true,
		showAllDecks: d.show_all_decks ?? false,
		name: draftName || null,
		sourceCubeId: d.source_cube_id ?? null
	});

	try {
		const cubeInserts = chunk(insertCubes, CUBE_BATCH).map((part) =>
			db.insert(cubes).values(
				part.map((c) => ({
					draftId: id,
					cardId: c.card_id,
					index: c.index,
					customRarity: c.custom_rarity ?? null
				}))
			)
		);
		for (const group of chunk(cubeInserts, STATEMENTS_PER_BATCH))
			await db.batch(group as unknown as BatchItem);
	} catch (e) {
		console.error('Failed to create cubes', e);
		await db.delete(drafts).where(eq(drafts.id, id));
		return { ok: false, status: 500, error: 'Failed to create cubes' };
	}

	return { ok: true, id };
}
