import { describe, expect, it } from 'vitest';
import type { Db } from './db/index.ts';
import { createDraft } from './draft-create.ts';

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
