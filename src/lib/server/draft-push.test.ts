import { describe, expect, it } from 'vitest';
import {
	applyAction,
	init,
	toWireState,
	type DraftInit,
	type EngineCard
} from '../../../worker/draft-engine.ts';
import { pushTurnNotifications, turnTargets, type TurnPushDeps } from './draft-push.ts';
import type { PushNotice, PushResult, PushSubscriptionRow } from './push.ts';

const cards = (count: number): EngineCard[] =>
	Array.from({ length: count }, (_, i) => ({ id: 1000 + i, index: i }));

function winston() {
	const draft: DraftInit = {
		draftId: 'd1',
		draftMethod: 'winston',
		participants: ['a', 'b'],
		numberOfPlayers: 2,
		numberOfPiles: 3,
		packSize: 2,
		draftedDeckSize: 5
	};
	return init(draft, cards(12));
}

interface Harness {
	active: Set<string>;
	subs: Record<string, PushSubscriptionRow[]>;
	claims: Map<string, string>;
	pruned: number[];
	/** Row ids in the order they were sent to. */
	sent: number[];
	noticeCalls: number;
}

/** Two devices for `a` (ids 1, 2), one for `b` (id 3), one for `c` (id 4). */
function harness(): Harness {
	const sub = (id: number): PushSubscriptionRow => ({
		id,
		endpoint: `https://push.example/${id}`,
		p256dh: 'p256dh',
		auth: 'auth',
		expirationTime: null
	});
	return {
		active: new Set(),
		subs: { a: [sub(1), sub(2)], b: [sub(3)], c: [sub(4)] },
		claims: new Map(),
		pruned: [],
		sent: [],
		noticeCalls: 0
	};
}

const NOTICE: PushNotice = {
	title: 'Your turn',
	body: 'Draft d1',
	url: '/draft?id=d1',
	tag: 'draft-d1'
};

function deps(h: Harness, results: PushResult[] = []): TurnPushDeps {
	return {
		active: (userId) => h.active.has(userId),
		subscriptions: async (userId) => h.subs[userId] ?? [],
		lastSignature: async (userId) => h.claims.get(userId),
		claim: async (userId, signature) => {
			h.claims.set(userId, signature);
		},
		prune: async (id) => {
			h.pruned.push(id);
		},
		notice: () => {
			h.noticeCalls += 1;
			return NOTICE;
		},
		send: async (subscription) => {
			h.sent.push(subscription.id);
			return results[h.sent.length - 1] ?? { ok: true, status: 201 };
		},
		vapid: null
	};
}

describe('turnTargets', () => {
	it('names only the current player in winston', () => {
		const state = winston();
		expect(turnTargets(toWireState(state))).toEqual([{ userId: 'a', signature: '0:0:0' }]);
	});

	it('names every seat still to pick in rochester', () => {
		const state = init(
			{
				draftId: 'r',
				draftMethod: 'rochester',
				participants: ['a', 'b', 'c'],
				numberOfPlayers: 3,
				numberOfPiles: 3,
				packSize: 3,
				draftedDeckSize: 3
			},
			cards(30)
		);
		expect(turnTargets(toWireState(state)).map((t) => t.userId)).toEqual(['a', 'b', 'c']);
		// A seat that already picked this rotation is not waiting on anything.
		state.selectedPlayers = [0, 1];
		expect(turnTargets(toWireState(state)).map((t) => t.userId)).toEqual(['c']);
	});

	it('is empty once the draft is finished', () => {
		const state = winston();
		state.finished = true;
		expect(turnTargets(toWireState(state))).toEqual([]);
	});
});

describe('pushTurnNotifications', () => {
	it('pushes one notice per device to an absent player, and only once per turn', async () => {
		const h = harness();
		const state = toWireState(winston());

		const first = await pushTurnNotifications(state, deps(h));
		expect(first).toMatchObject({ considered: 1, skipped: 0, pushed: 2, failed: 0 });
		expect(h.sent).toEqual([1, 2]);
		expect(h.noticeCalls).toBe(1);

		// Same turn, repeated trigger: the claim suppresses a second notice.
		const second = await pushTurnNotifications(state, deps(h));
		expect(second).toMatchObject({ skipped: 1, pushed: 0 });
		expect(h.sent).toEqual([1, 2]);
	});

	it('skips a player who is connected, and builds no notice at all', async () => {
		const h = harness();
		h.active.add('a');

		const summary = await pushTurnNotifications(toWireState(winston()), deps(h));
		expect(summary).toMatchObject({ considered: 1, skipped: 1, pushed: 0 });
		expect(h.noticeCalls).toBe(0);
		expect(h.claims.size).toBe(0);
	});

	it('never notifies the player whose action kept the turn (winston decline)', async () => {
		const state = winston();
		applyAction(state, { action: 'decline' }, 'a');
		expect(state.currentPlayer).toBe(0); // still a's turn, pile grew

		const h = harness();
		const summary = await pushTurnNotifications(toWireState(state), {
			...deps(h),
			actorId: 'a'
		});
		expect(summary).toMatchObject({ skipped: 1, pushed: 0 });
		expect(h.sent).toEqual([]);
	});

	it('notifies the next player after a move, never the mover', async () => {
		const state = winston();
		applyAction(state, { action: 'pick' }, 'a');

		const h = harness();
		const summary = await pushTurnNotifications(toWireState(state), {
			...deps(h),
			actorId: 'a'
		});
		expect(summary).toMatchObject({ considered: 1, pushed: 1 });
		expect(h.sent).toEqual([3]);
		expect([...h.claims.keys()]).toEqual(['b']);
	});

	it('prunes a dead subscription and counts 429 as a typed failure', async () => {
		const h = harness();
		h.subs.a = [
			{ id: 1, endpoint: 'https://push.example/1', p256dh: 'p', auth: 'a', expirationTime: null },
			{ id: 2, endpoint: 'https://push.example/2', p256dh: 'p', auth: 'a', expirationTime: null }
		];
		const summary = await pushTurnNotifications(
			toWireState(winston()),
			deps(h, [
				{ ok: false, reason: 'dead', status: 410 },
				{ ok: false, reason: 'rate-limited', status: 429, retryAfterMs: 30_000 }
			])
		);
		expect(summary).toMatchObject({ pruned: 1, failed: 1 });
		expect(summary.reasons).toEqual({ dead: 1, 'rate-limited': 1 });
		expect(h.pruned).toEqual([1]);
	});

	it('pushes the next grid player only', async () => {
		const state = init(
			{
				draftId: 'g',
				draftMethod: 'grid',
				participants: ['a', 'b'],
				numberOfPlayers: 2,
				numberOfPiles: 3,
				packSize: 15,
				draftedDeckSize: 6
			},
			cards(30)
		);
		applyAction(state, { action: 'grid-select', selectionType: 'row', index: 0 }, 'a');
		expect(state.currentPlayer).toBe(1);

		const h = harness();
		const summary = await pushTurnNotifications(toWireState(state), {
			...deps(h),
			actorId: 'a'
		});
		expect(summary.pushed).toBe(1);
		expect(h.sent).toEqual([3]);
	});
});
