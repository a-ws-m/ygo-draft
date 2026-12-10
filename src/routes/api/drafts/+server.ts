import { json } from '@sveltejs/kit';
import { and, eq, gte, sql } from 'drizzle-orm';
import { getDb } from '$lib/server/db';
import { cubes, drafts } from '$lib/server/db/schema';
import { fail, toDraft } from '$lib/server/api';
import type { CreateDraftRequest } from '$lib/api/types';

export const prerender = false;

// Server-side policing that replaced the dropped DB triggers/CHECKs (D1 has no RLS).
const MAX_DRAFTS_PER_DAY = 100; // was `check_user_draft_limit`
const MAX_POOL_SIZE = 1000; // was `max_pool_size` CHECK + `enforce_max_cards_per_draft`
const MAX_PLAYERS = 10; // was `max_players_limit` CHECK
const DRAFT_METHODS = new Set(['winston', 'rochester', 'grid', 'asynchronous']);
// D1 caps a statement at 100 bound params. Drizzle binds 5 per cube row
// (draft_id, card_id, index, picked, custom_rarity) → 20 rows per insert.
const CUBE_BATCH = 20;

/** Optional size field: absent is fine, otherwise a positive integer ≤ max. */
const sizeError = (value: unknown, name: string): string | null =>
	value === undefined || value === null
		? null
		: !Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_POOL_SIZE
			? `${name} must be 1..${MAX_POOL_SIZE}`
			: null;

/** Create a draft then bulk-insert its cubes. Written only by the creator. */
export const POST = async ({ request, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const body = (await request.json().catch(() => null)) as CreateDraftRequest | null;
	const d = body?.draft;
	const cubeInput = body?.cubes;
	if (!d || !Array.isArray(cubeInput)) return fail(400, 'Expected { draft, cubes }');
	if (!d.draft_method) return fail(400, 'draft_method is required');
	if (!DRAFT_METHODS.has(d.draft_method))
		return fail(400, `draft_method must be one of ${[...DRAFT_METHODS].join(', ')}`);
	if (!Number.isInteger(d.pool_size) || d.pool_size < 1 || d.pool_size > MAX_POOL_SIZE)
		return fail(400, `pool_size must be 1..${MAX_POOL_SIZE}`);
	if (
		!Number.isInteger(d.number_of_players) ||
		d.number_of_players < 1 ||
		d.number_of_players > MAX_PLAYERS
	)
		return fail(400, `number_of_players must be 1..${MAX_PLAYERS}`);
	for (const [name, value] of [
		['pack_size', d.pack_size],
		['number_of_piles', d.number_of_piles],
		['drafted_deck_size', d.drafted_deck_size]
	] as const) {
		const err = sizeError(value, name);
		if (err) return fail(400, err);
	}
	if (cubeInput.length === 0 || cubeInput.length > d.pool_size)
		return fail(400, `cubes must contain 1..${d.pool_size} entries`);

	const db = getDb();

	// Per-user daily draft limit (was a DB trigger before the D1 move).
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const [row] = await db
		.select({ n: sql<number>`count(*)` })
		.from(drafts)
		.where(and(eq(drafts.createdBy, locals.user.id), gte(drafts.createdAt, since)));
	if ((row?.n ?? 0) >= MAX_DRAFTS_PER_DAY) return fail(429, 'Daily draft limit reached');

	// D1 has no interactive transactions. Insert the draft first (so the cubes' FK resolves),
	// then bulk-insert cubes in batches. On failure, drop the draft — its cascade clears any cubes.
	const id = crypto.randomUUID();
	await db.insert(drafts).values({
		id,
		createdBy: locals.user.id, // never trust a client-supplied owner
		participants: d.participants ?? [locals.user.id],
		status: d.status ?? 'waiting',
		draftMethod: d.draft_method,
		poolSize: d.pool_size,
		numberOfPlayers: d.number_of_players,
		connectedUsers: d.connected_users ?? 0,
		numberOfPiles: d.number_of_piles ?? null,
		packSize: d.pack_size ?? null,
		draftedDeckSize: d.drafted_deck_size ?? null,
		picksPerPack: d.picks_per_pack ?? 1
	});

	try {
		for (let i = 0; i < cubeInput.length; i += CUBE_BATCH) {
			const rows = cubeInput.slice(i, i + CUBE_BATCH).map((c) => ({
				draftId: id,
				cardId: c.card_id,
				index: c.index,
				customRarity: c.custom_rarity ?? null
			}));
			await db.insert(cubes).values(rows);
		}
	} catch (e) {
		console.error('Failed to create cubes', e);
		await db.delete(drafts).where(eq(drafts.id, id));
		return fail(500, 'Failed to create cubes');
	}

	return json({ id }, { status: 201 });
};
