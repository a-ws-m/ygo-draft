import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Join-route branching only; the real atomic predicates live in the D1 integration run. */
const h = vi.hoisted(() => ({
	draft: null as Record<string, unknown> | null,
	updated: [] as Record<string, unknown>[],
	updates: 0
}));

vi.mock('#lib/server/db/index.ts', () => {
	const db = {
		select: () => ({
			from: () => ({ where: async () => (h.draft ? [h.draft] : []) })
		}),
		update: () => ({
			set: () => {
				h.updates++;
				return { where: () => ({ returning: async () => h.updated }) };
			}
		})
	};
	return { getDb: () => db };
});

import { POST } from './+server.ts';

const draft = (over: Record<string, unknown> = {}) => ({
	id: 'draft-1',
	createdAt: new Date('2026-01-01T00:00:00Z'),
	createdBy: 'u1',
	participants: ['u1'],
	status: 'waiting',
	draftMethod: 'asynchronous',
	poolSize: 24,
	numberOfPlayers: 2,
	numberOfPiles: null,
	packSize: 1,
	draftedDeckSize: 8,
	picksPerPack: 1,
	bundleSkipTurn: false,
	showAllDecks: false,
	name: null,
	finishedAt: null,
	sourceCubeId: null,
	...over
});

const join = (userId?: string) =>
	POST({
		params: { id: 'draft-1' },
		locals: userId ? { user: { id: userId } } : {}
	} as never);

describe('async join route', () => {
	beforeEach(() => {
		h.draft = draft();
		h.updated = [];
		h.updates = 0;
	});

	it('rejects an unauthenticated caller without updating', async () => {
		const res = await join();
		expect(res.status).toBe(401);
		expect(h.updates).toBe(0);
	});

	it('returns 404 for a missing draft', async () => {
		h.draft = null;
		const res = await join('u2');
		expect(res.status).toBe(404);
	});

	it('rejects a non-async draft', async () => {
		h.draft = draft({ draftMethod: 'winston' });
		const res = await join('u2');
		expect(res.status).toBe(400);
		expect(h.updates).toBe(0);
	});

	it('rejects a draft that is no longer waiting', async () => {
		for (const status of ['active', 'finished']) {
			h.draft = draft({ status });
			const res = await join('u2');
			expect(res.status, status).toBe(400);
		}
		expect(h.updates).toBe(0);
	});

	it('rejects an existing participant without updating', async () => {
		const res = await join('u1');
		expect(res.status).toBe(400);
		expect(h.updates).toBe(0);
	});

	it('rejects a full roster without updating', async () => {
		h.draft = draft({ participants: ['u1', 'u2'] });
		const res = await join('u3');
		expect(res.status).toBe(400);
		expect(h.updates).toBe(0);
	});

	it('appends a non-final joiner and keeps the draft waiting', async () => {
		h.draft = draft({ numberOfPlayers: 3 });
		h.updated = [draft({ participants: ['u1', 'u2'], numberOfPlayers: 3 })];
		const res = await join('u2');
		expect(res.status).toBe(200);
		expect(h.updates).toBe(1);
		const json = (await res.json()) as { draft?: Record<string, unknown> };
		expect(json.draft?.status).toBe('waiting');
		expect(json.draft?.participants).toEqual(['u1', 'u2']);
	});

	it('flips a full roster active', async () => {
		h.updated = [draft({ participants: ['u1', 'u2'], status: 'active' })];
		const res = await join('u2');
		expect(res.status).toBe(200);
		const json = (await res.json()) as { draft?: Record<string, unknown> };
		expect(json.draft?.status).toBe('active');
		expect(json.draft?.participants).toEqual(['u1', 'u2']);
	});

	it('returns 409 when the atomic update loses the seat', async () => {
		h.updated = [];
		const res = await join('u2');
		expect(res.status).toBe(409);
		expect(h.updates).toBe(1);
	});
});
