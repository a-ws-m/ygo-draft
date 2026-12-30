import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Route-level regression for the async pick guard: async drafts are picked at
 * each player's own pace, so a `waiting` draft must still accept picks, while
 * completion must wait until every seat is filled.
 */
const h = vi.hoisted(() => ({
	draft: null as Record<string, unknown> | null,
	counts: [] as { owner: string; n: number }[],
	finishes: 0,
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
		// Draft lookups use `select()` with no projection; the completion check
		// projects `{ owner, n }` and groups.
		select: (fields?: unknown) => ({
			from: () =>
				fields === undefined
					? { where: async () => (h.draft ? [h.draft] : []) }
					: { where: () => ({ groupBy: async () => h.counts }) }
		}),
		// First statement is the parent cube claim; later statements are cube inserts.
		batch: async (items: unknown[]) => items.map((_, i) => (i === 0 ? [{ id: 'cube-1' }] : [])),
		update: () => ({
			set: (values: { status?: string }) => {
				if (values.status === 'finished') h.finishes++;
				return { where: () => ({ returning: async () => [{ id: 'draft-1' }] }) };
			}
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
		h.counts = [];
		h.finishes = 0;
		h.launches = 0;
	});

	it('accepts a pick while the roster is still open', async () => {
		h.draft = draft({ participants: ['u1'] });
		h.counts = [{ owner: 'u1', n: 1 }];

		const res = await pick(0);

		expect(res.status).toBe(200);
		expect(h.finishes).toBe(0);
	});

	it('rejects a pick on a finished draft', async () => {
		h.draft = draft({ status: 'finished' });

		const res = await pick(0);

		expect(res.status).toBe(400);
	});

	it('does not finish a full roster draft until every participant has their deck', async () => {
		h.draft = draft({ status: 'active' });
		h.counts = [
			{ owner: 'u1', n: 1 },
			{ owner: 'u2', n: 1 }
		];

		const res = await pick(0);

		expect(res.status).toBe(200);
		expect(h.finishes).toBe(0);
	});

	it('finishes an active, full-roster draft once everyone is done', async () => {
		h.draft = draft({ status: 'active' });
		h.counts = [
			{ owner: 'u1', n: 8 },
			{ owner: 'u2', n: 8 }
		];

		const res = await pick(0);

		expect(res.status).toBe(200);
		expect(h.finishes).toBe(1);
		expect(h.launches).toBe(1);
	});
});
