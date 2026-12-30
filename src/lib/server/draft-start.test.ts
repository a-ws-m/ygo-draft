import { describe, expect, it } from 'vitest';
import type { Db } from './db/index.ts';
import { startDraft } from './draft-start.ts';

const draft = (over: Record<string, unknown> = {}) => ({
	id: 'draft-1',
	createdAt: new Date('2026-01-01T00:00:00Z'),
	createdBy: 'u1',
	participants: ['u1'],
	status: 'waiting',
	draftMethod: 'winston',
	poolSize: 24,
	numberOfPlayers: 2,
	numberOfPiles: 3,
	packSize: 3,
	draftedDeckSize: null,
	picksPerPack: 1,
	bundleSkipTurn: false,
	showAllDecks: false,
	name: null,
	finishedAt: null,
	sourceCubeId: null,
	...over
});

/**
 * Start is a one-way D1 transition with a DO start and a rollback on failure.
 * The fake DB hands the pre-read row, records updates, then returns the updated
 * row for the post-update read.
 */
function harness(over: Record<string, unknown> = {}) {
	const h = {
		selects: [draft(over)] as Record<string, unknown>[],
		updates: [] as Record<string, unknown>[],
		connected: [] as string[],
		getByNameCalls: 0,
		startCalls: 0,
		startThrows: false
	};
	const db = {
		select: () => ({
			from: () => ({
				where: async () => {
					const next = h.selects.shift();
					return next ? [next] : [];
				}
			})
		}),
		update: () => ({
			set: (values: Record<string, unknown>) => {
				h.updates.push(values);
				return { where: async () => undefined };
			}
		})
	} as unknown as Db;
	const room = {
		getByName: () => {
			h.getByNameCalls++;
			return {
				connectedUserIds: async () => h.connected,
				start: async () => {
					h.startCalls++;
					if (h.startThrows) throw new Error('room failed');
				}
			};
		}
	} as unknown as Env['DRAFT_ROOM'];
	return { h, db, room };
}

describe('startDraft', () => {
	it('rejects a non-creator without touching the room', async () => {
		const { h, db, room } = harness();
		const r = await startDraft(db, room, 'draft-1', 'u2');
		expect(r).toMatchObject({ ok: false, status: 403 });
		expect(h.getByNameCalls).toBe(0);
		expect(h.updates).toHaveLength(0);
	});

	it('rejects async drafts, which start automatically', async () => {
		const { h, db, room } = harness({ draftMethod: 'asynchronous' });
		const r = await startDraft(db, room, 'draft-1', 'u1');
		expect(r).toMatchObject({ ok: false, status: 409 });
		expect(h.getByNameCalls).toBe(0);
		expect(h.updates).toHaveLength(0);
	});

	it('refuses to restart an active or finished draft', async () => {
		for (const status of ['active', 'finished']) {
			const { h, db, room } = harness({ status });
			const r = await startDraft(db, room, 'draft-1', 'u1');
			expect(r).toMatchObject({ ok: false, status: 409 });
			expect(h.getByNameCalls).toBe(0);
		}
	});

	it('returns 503 when realtime is unavailable', async () => {
		const { db } = harness();
		const r = await startDraft(db, undefined, 'draft-1', 'u1');
		expect(r).toMatchObject({ ok: false, status: 503 });
	});

	it('returns 404 for a missing draft', async () => {
		const { db, room } = harness();
		db.select = (() => ({
			from: () => ({ where: async () => [] })
		})) as unknown as Db['select'];
		const r = await startDraft(db, room, 'missing', 'u1');
		expect(r).toMatchObject({ ok: false, status: 404 });
	});

	it('rejects a draft with no players', async () => {
		const { h, db, room } = harness({ participants: [] });
		const r = await startDraft(db, room, 'draft-1', 'u1');
		expect(r).toMatchObject({ ok: false, status: 409 });
		expect(h.updates).toHaveLength(0);
	});

	it('rejects a roster larger than the declared capacity', async () => {
		const { h, db, room } = harness({ participants: ['u1', 'u2'] });
		h.connected = ['u3'];
		const r = await startDraft(db, room, 'draft-1', 'u1');
		expect(r).toMatchObject({ ok: false, status: 409 });
		expect(h.startCalls).toBe(0);
		expect(h.updates).toHaveLength(0);
	});

	it('persists the stored roster unioned with DO presence, deduplicated', async () => {
		const { h, db, room } = harness({ participants: ['u1'] });
		h.connected = ['u1', 'u2', 'u1'];
		h.selects.push(draft({ status: 'active', participants: ['u1', 'u2'] }));
		const r = await startDraft(db, room, 'draft-1', 'u1');
		expect(r.ok).toBe(true);
		expect(h.updates).toEqual([{ status: 'active', participants: ['u1', 'u2'] }]);
		expect(h.startCalls).toBe(1);
		if (r.ok) {
			expect(r.draft.status).toBe('active');
			expect(r.draft.participants).toEqual(['u1', 'u2']);
		}
	});

	it('rolls the status back to waiting when the DO start fails', async () => {
		const { h, db, room } = harness();
		h.startThrows = true;
		const r = await startDraft(db, room, 'draft-1', 'u1');
		expect(r).toMatchObject({ ok: false, status: 500 });
		expect(h.updates).toEqual([{ status: 'active', participants: ['u1'] }, { status: 'waiting' }]);
	});
});
