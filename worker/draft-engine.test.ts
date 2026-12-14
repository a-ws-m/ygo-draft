import { describe, expect, it } from 'vitest';
import type { DraftInit, DraftState, EngineCard, WinstonTurn } from './draft-engine.ts';
import {
	applyAction,
	canDeclineWinston,
	currentPackFor,
	init,
	lastAcceptedPileLabel
} from './draft-engine.ts';

function cards(count: number, from = 0): EngineCard[] {
	return Array.from({ length: count }, (_, i) => ({ id: 1000 + from + i, index: from + i }));
}

const base: Omit<DraftInit, 'draftMethod'> = {
	draftId: 'd1',
	participants: ['a', 'b'],
	numberOfPlayers: 2,
	numberOfPiles: 3,
	packSize: 2,
	draftedDeckSize: 5
};

const snapshot = (s: DraftState) => JSON.stringify(s);

describe('winston', () => {
	it('advances on a legal pick and rejects a wrong player without mutating', () => {
		const s = init({ ...base, draftMethod: 'winston' }, cards(3));
		expect(s.piles.map((p) => p.length)).toEqual([1, 1, 1]);
		expect(s.deck).toHaveLength(0);

		const before = snapshot(s);
		expect(applyAction(s, { action: 'pick' }, 'b')).toEqual({ ok: false, error: 'Not your turn' });
		expect(snapshot(s)).toBe(before);

		const res = applyAction(s, { action: 'pick' }, 'a');
		expect(res.ok).toBe(true);
		expect(s.draftedDecks[0]).toHaveLength(1);
		expect(s.currentPlayer).toBe(1);
	});

	it('reaches finished when the last pile is taken', () => {
		const s = init({ ...base, draftMethod: 'winston' }, cards(3));
		applyAction(s, { action: 'pick' }, 'a');
		applyAction(s, { action: 'pick' }, 'b');
		expect(s.finished).toBe(false);

		const res = applyAction(s, { action: 'pick' }, 'a');
		expect(res.ok).toBe(true);
		expect(s.finished).toBe(true);
		expect(res.ok && res.events.some((e) => e.event === 'draft-finished')).toBe(true);
	});
});

describe('rochester', () => {
	it.each([
		[true, [0, 1, 2, 2, 1, 0, 1, 2]],
		[false, [0, 1, 2, 0, 1, 2, 0, 2]],
		[undefined, [0, 1, 2, 0, 1, 2, 0, 2]]
	] as const)(
		'applies the configured order through a short final pack (%s)',
		(enabled, offsets) => {
			const participants = ['a', 'b', 'c'];
			let state = init(
				{
					...base,
					participants,
					numberOfPlayers: 3,
					packSize: 6,
					draftedDeckSize: 8,
					draftMethod: 'rochester',
					fairRochesterOrder: enabled
				},
				cards(24)
			);
			for (const offset of offsets) {
				for (const seat of [2, 1, 0]) {
					const pack = (seat + offset) % 3;
					expect(state.currentPackIndex[seat]).toBe(pack);
					const cardIndex = state.rounds[state.currentRound][pack][0].index;
					expect(applyAction(state, { action: 'pick', cardIndex }, participants[seat]).ok).toBe(
						true
					);
					state = JSON.parse(JSON.stringify(state));
				}
			}
			expect(state.finished).toBe(true);
			expect(state.draftedDecks.map((deck) => deck.length)).toEqual([8, 8, 8]);
		}
	);
	it('advances, rejects a repeat pick and a bad index, and reaches finished', () => {
		const s = init({ ...base, draftMethod: 'rochester' }, cards(8));
		expect(s.rounds).toHaveLength(2);
		expect(s.rounds[0].map((p) => p.length)).toEqual([2, 2]);

		const card0 = s.rounds[0][0][0].index;
		const res = applyAction(s, { action: 'pick', cardIndex: card0 }, 'a');
		expect(res.ok).toBe(true);
		expect(s.draftedDecks[0]).toHaveLength(1);

		const before = snapshot(s);
		expect(applyAction(s, { action: 'pick', cardIndex: card0 }, 'a')).toEqual({
			ok: false,
			error: 'You have already selected this turn'
		});
		expect(applyAction(s, { action: 'pick', cardIndex: 9999 }, 'b')).toEqual({
			ok: false,
			error: 'Card is not in your current pack'
		});
		expect(snapshot(s)).toBe(before);

		let guard = 0;
		while (!s.finished && guard++ < 100) {
			for (const p of [0, 1]) {
				if (s.finished) break;
				const pack = s.rounds[s.currentRound][s.currentPackIndex[p]];
				if (pack.length > 0)
					applyAction(s, { action: 'pick', cardIndex: pack[0].index }, base.participants[p]);
			}
		}
		expect(s.finished).toBe(true);
		expect(s.draftedDecks[0]).toHaveLength(4);
		expect(s.draftedDecks[1]).toHaveLength(4);
	});
});

describe('grid', () => {
	it('advances, rejects illegal selections without mutating, and reaches finished', () => {
		const s = init({ ...base, draftMethod: 'grid', draftedDeckSize: 20 }, cards(9));
		expect(s.grid).toHaveLength(3);
		expect(s.grid.flat().filter(Boolean)).toHaveLength(9);
		expect(s.deck).toHaveLength(0);

		const before = snapshot(s);
		expect(applyAction(s, { action: 'grid-select', selectionType: 'row', index: 0 }, 'b')).toEqual({
			ok: false,
			error: 'Not your turn'
		});
		expect(applyAction(s, { action: 'grid-select', selectionType: 'row', index: 9 }, 'a')).toEqual({
			ok: false,
			error: 'Selection out of range'
		});
		expect(applyAction(s, { action: 'grid-select', selectionType: 'row' }, 'a')).toEqual({
			ok: false,
			error: 'Invalid grid selection'
		});
		expect(snapshot(s)).toBe(before);

		const res = applyAction(s, { action: 'grid-select', selectionType: 'row', index: 0 }, 'a');
		expect(res.ok).toBe(true);
		expect(s.draftedDecks[0]).toHaveLength(3);
		expect(s.currentPlayer).toBe(1);

		applyAction(s, { action: 'grid-select', selectionType: 'row', index: 1 }, 'b');
		const last = applyAction(s, { action: 'grid-select', selectionType: 'row', index: 2 }, 'a');
		expect(last.ok).toBe(true);
		expect(s.finished).toBe(true);
		expect(s.draftedDecks[0]).toHaveLength(6);
	});
});

describe('selectors', () => {
	const turn = (over: Partial<WinstonTurn> = {}): WinstonTurn => ({
		draftMethod: 'winston',
		deck: [],
		piles: [],
		currentPileIndex: 0,
		...over
	});

	it('canDeclineWinston: needs deck cards or a non-empty pile after the current one', () => {
		expect(canDeclineWinston(turn({ piles: [{ length: 0 }, { length: 0 }] }))).toBe(false);
		expect(canDeclineWinston(turn({ deck: [{}], piles: [{ length: 0 }] }))).toBe(true);
		expect(canDeclineWinston(turn({ piles: [{ length: 0 }, { length: 1 }] }))).toBe(true);
		// A non-empty pile *before* the current one does not allow a decline.
		expect(
			canDeclineWinston(turn({ piles: [{ length: 1 }, { length: 0 }], currentPileIndex: 1 }))
		).toBe(false);
		// Not winston → never eligible.
		expect(canDeclineWinston(turn({ draftMethod: 'rochester', deck: [{}] }))).toBe(false);
	});

	it('lastAcceptedPileLabel: numberOfPiles is the Deck sentinel', () => {
		expect(lastAcceptedPileLabel(0, 3)).toBe('1');
		expect(lastAcceptedPileLabel(2, 3)).toBe('3');
		expect(lastAcceptedPileLabel(3, 3)).toBe('Deck');
	});

	it('currentPackFor: guards method, unknown player and round out of range', () => {
		const s = {
			draftMethod: 'rochester',
			rounds: [[['a']], [['b']]],
			currentRound: 0,
			currentPackIndex: { 0: 0, 1: 0 }
		};
		expect(currentPackFor(s, 0)).toEqual(['a']);
		expect(currentPackFor({ ...s, draftMethod: 'grid' }, 0)).toBeNull();
		expect(currentPackFor(s, 9)).toBeNull();
		expect(currentPackFor({ ...s, currentRound: 5 }, 0)).toBeNull();
	});
});
