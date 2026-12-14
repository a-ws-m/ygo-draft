import { describe, expect, it } from 'vitest';
import { rochesterPlan } from '#lib/utils/rochester.ts';
import type { Db } from './db/index.ts';
import { createDraft, type CreateDraftResult } from './draft-create.ts';

/**
 * `advertise` is validated before any query runs, so an unmocked `db` is never
 * reached — these cover the shape guard only. A valid draft also needs a cube;
 * passing `[]` makes the later cube check the next failure, proving the guard
 * passed without touching the DB.
 */
const db = {} as Db;

/** Minimal draft that clears every earlier check (`winston`, 2 players, ≥24 pool). */
const draft = { draft_method: 'winston', pool_size: 30, number_of_players: 2 };
/** `advertise: undefined` is dropped by the guard, so it stands in for "absent". */
const body = (advertise?: unknown) => ({ draft, cubes: [], advertise });

describe('createDraft advertise guard', () => {
	it('rejects a non-boolean advertise with 400', async () => {
		const r = await createDraft(db, body('yes') as never, 'user-1');
		expect(r).toEqual({ ok: false, status: 400, error: 'advertise must be a boolean' });
	});

	it('lets a valid advertise through to the cube check', async () => {
		const r = await createDraft(db, body(true) as never, 'user-1');
		expect(r.ok).toBe(false);
		expect((r as { error: string }).error).not.toContain('advertise');
	});
});

/**
 * N=2, K=4, T=10 -> rounds 3, picks 4/3/3, poolRequired 24. `pool_size` 24 is
 * the smallest pool that clears the earlier MIN_POOL_SIZE guard for this shape.
 */
const rochesterDraft = (over: Record<string, unknown> = {}) => ({
	draft_method: 'rochester',
	pool_size: 24,
	number_of_players: 2,
	pack_size: 4,
	drafted_deck_size: 10,
	...over
});

const contig = (n: number) => Array.from({ length: n }, (_, i) => i);
const rochesterBody = (over: Record<string, unknown> = {}, indexes = contig(24)) =>
	({
		draft: rochesterDraft(over),
		cubes: indexes.map((index) => ({ card_id: index + 1, index }))
	}) as never;

const errorOf = (r: CreateDraftResult) => (r.ok ? '' : r.error);

describe('createDraft rochester validation', () => {
	it('requires pack_size', async () => {
		const r = await createDraft(db, rochesterBody({ pack_size: undefined }), 'user-1');
		expect(r.ok).toBe(false);
		expect((r as { status: number }).status).toBe(400);
		expect(errorOf(r)).toContain('pack_size');
	});

	it('requires drafted_deck_size', async () => {
		const r = await createDraft(db, rochesterBody({ drafted_deck_size: undefined }), 'user-1');
		expect(r.ok).toBe(false);
		expect((r as { status: number }).status).toBe(400);
		expect(errorOf(r)).toContain('drafted_deck_size');
	});

	it('rejects a pack smaller than the player count', async () => {
		const r = await createDraft(
			db,
			rochesterBody({ number_of_players: 3, pack_size: 2 }),
			'user-1'
		);
		expect(r.ok).toBe(false);
		expect((r as { status: number }).status).toBe(400);
		expect(errorOf(r)).toContain('pack_size must be at least number_of_players (3)');
	});

	it('requires pool_size to equal the planned pool and names the expected value', async () => {
		const expected = rochesterPlan(2, 4, 10).poolRequired; // 24
		const r = await createDraft(db, rochesterBody({ pool_size: 30 }), 'user-1');
		expect(r.ok).toBe(false);
		expect((r as { status: number }).status).toBe(400);
		expect(errorOf(r)).toContain(`pool_size must be ${expected}`);
	});

	it('rejects a cube shorter than the planned pool, stating both counts', async () => {
		const required = rochesterPlan(2, 4, 10).poolRequired; // 24
		const r = await createDraft(db, rochesterBody({}, contig(10)), 'user-1');
		expect(r.ok).toBe(false);
		expect((r as { status: number }).status).toBe(400);
		expect(errorOf(r)).toContain(`at least ${required}`);
		expect(errorOf(r)).toContain('has 10');
	});

	it('rejects cube indexes that are not a contiguous 0-based range', async () => {
		// 24 unique indexes, but the top one is 24 instead of 23.
		const r = await createDraft(db, rochesterBody({}, [...contig(23), 24]), 'user-1');
		expect(r.ok).toBe(false);
		expect((r as { status: number }).status).toBe(400);
		expect(errorOf(r)).toContain('contiguous 0-based range');
	});

	it('rejects duplicate cube indexes', async () => {
		const r = await createDraft(db, rochesterBody({}, [...contig(23), 22]), 'user-1');
		expect(r.ok).toBe(false);
		expect((r as { status: number }).status).toBe(400);
		expect(errorOf(r)).toContain('unique');
	});

	it('lets a valid rochester shape through to the DB query', async () => {
		// Everything checks out, so the unmocked `db` throws at the first query.
		await expect(createDraft(db, rochesterBody(), 'user-1')).rejects.toThrow();
	});
});
