import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Route-level wiring for the async pick guard. The real pack/deck predicates and
 * the completion aggregate run in the HTTP integration test; this fake only proves
 * the route's status checks and launch hook.
 */
const h = vi.hoisted(() => ({
	draft: null as Record<string, unknown> | null,
	completed: [] as { id: string }[],
	launches: 0
}));

vi.mock('cloudflare:workers', () => ({ env: { DB: {} } }));
vi.mock('#lib/server/cube-launches.ts', () => ({
	recordCubeLaunch: async () => {
		h.launches++;
	}
}));
vi.mock('#lib/server/db/index.ts', () => {
	const db = {
		// Draft lookups use `select()` with no projection.
		select: () => ({
			from: () => ({ where: async () => (h.draft ? [h.draft] : []) })
		}),
		// Statements: parent claim, attached rows, completion reconcile.
		batch: async () => [[{ id: 'cube-1' }], [], h.completed],
		update: () => ({
			set: () => ({ where: () => ({ returning: async () => h.completed }) })
		})
	};
	return { getDb: () => db };
});

import { POST } from './+server.ts';

const draft = (over: Record<string, unknown> = {}) => ({
	id: 'draft-1',
	draftMethod: 'asynchronous',
	status: 'waiting',
	participants: ['u1', 'u2'],
	packSize: 1,
	picksPerPack: 1,
	draftedDeckSize: 8,
	poolSize: 16,
	numberOfPlayers: 2,
	...over
});

async function pick(index: number): Promise<Response> {
	return POST({
		params: { id: 'draft-1' },
		request: new Request('http://localhost/api/drafts/draft-1/pick', {
			method: 'POST',
			body: JSON.stringify({ index })
		}),
		locals: { user: { id: 'u1' } }
	} as never);
}

describe('async pick status guard', () => {
	beforeEach(() => {
		h.draft = draft();
		h.completed = [];
		h.launches = 0;
	});

	it('accepts a pick while the roster is still open', async () => {
		h.draft = draft({ participants: ['u1'] });

		const res = await pick(0);

		expect(res.status).toBe(200);
		expect(h.launches).toBe(0);
	});

	it('rejects a pick on a finished draft', async () => {
		h.draft = draft({ status: 'finished' });

		const res = await pick(0);

		expect(res.status).toBe(400);
	});

	it('does not record a launch when the reconcile query completes nothing', async () => {
		h.draft = draft({ status: 'active' });

		const res = await pick(0);

		expect(res.status).toBe(200);
		expect(h.launches).toBe(0);
	});

	it('records the launch when the batch reconciles completion', async () => {
		h.draft = draft({ status: 'active' });
		h.completed = [{ id: 'draft-1' }];

		const res = await pick(0);

		expect(res.status).toBe(200);
		expect(h.launches).toBe(1);
	});
});
