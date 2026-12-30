import { describe, expect, it } from 'vitest';
import { picksBeforeRound, rochesterPlan } from '../src/lib/utils/rochester.ts';
import type {
	ApplyResult,
	DraftEvent,
	DraftInit,
	DraftState,
	EngineCard,
	WinstonTurn
} from './draft-engine.ts';
import {
	applyAction,
	canDeclineWinston,
	currentPackFor,
	init,
	lastAcceptedPileLabel,
	projectStateForViewer,
	relinkStateParticipant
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

describe('viewer projection', () => {
	it('hides the pool, opponents’ decks and non-active Winston piles', () => {
		const s = init({ ...base, draftMethod: 'winston' }, cards(3));
		const a = projectStateForViewer(s, 'a');
		const b = projectStateForViewer(s, 'b');
		const spectator = projectStateForViewer(s, 'watcher');

		expect(a.deck).toEqual([]);
		expect(a.deckSize).toBe(0);
		expect(a.piles.flat()).toHaveLength(1);
		expect(a.pileSizes).toEqual([1, 1, 1]);
		expect(a.canDecline).toBe(true);
		expect(b.piles.flat()).toHaveLength(0);
		expect(b.canDecline).toBe(false);
		expect(spectator.piles.flat()).toHaveLength(0);

		applyAction(s, { action: 'pick' }, 'a');
		expect(projectStateForViewer(s, 'a').draftedDecks.map((d) => d.length)).toEqual([1, 0]);
		expect(projectStateForViewer(s, 'b').draftedDecks.map((d) => d.length)).toEqual([0, 0]);
	});

	it('sends a Rochester viewer only their current pack', () => {
		const s = init(
			{ ...base, draftMethod: 'rochester', packSize: 3, draftedDeckSize: 4 },
			cards(12)
		);
		const a = projectStateForViewer(s, 'a');
		expect(a.rounds[0][a.currentPackIndex[0]]).toHaveLength(3);
		expect(a.rounds[0][a.currentPackIndex[1]]).toHaveLength(0);
		expect(projectStateForViewer(s, 'watcher').rounds.flat(2)).toHaveLength(0);
	});

	it('keeps finished decks private unless showAllDecks opted in', () => {
		const s = init({ ...base, draftMethod: 'winston' }, cards(3));
		applyAction(s, { action: 'pick' }, 'a');
		applyAction(s, { action: 'pick' }, 'b');
		applyAction(s, { action: 'pick' }, 'a');
		expect(s.finished).toBe(true);

		expect(projectStateForViewer(s, 'a').draftedDecks.map((d) => d.length)).toEqual([2, 0]);
		expect(projectStateForViewer(s, 'watcher').draftedDecks.map((d) => d.length)).toEqual([0, 0]);

		s.showAllDecks = true;
		expect(projectStateForViewer(s, 'watcher').draftedDecks.map((d) => d.length)).toEqual([2, 1]);
	});

	it('does not put the picked card index in the public event', () => {
		const s = init(
			{ ...base, draftMethod: 'rochester', packSize: 3, draftedDeckSize: 4 },
			cards(12)
		);
		const pick = s.rounds[0][s.currentPackIndex[0]][0];
		const res = applyAction(s, { action: 'pick', cardIndex: pick.index }, 'a');
		const event = res.ok && res.events.find((e) => e.event === 'player-selected');
		expect(event && 'cardIndex' in event.payload).toBe(false);
	});
});

describe('live seat relink', () => {
	it('renames a seat without moving its deck or order', () => {
		const s = init({ ...base, draftMethod: 'winston' }, cards(3));
		applyAction(s, { action: 'pick' }, 'a');
		expect(relinkStateParticipant(s, 'a', 'permanent')).toBe(true);
		expect(s.participants).toEqual(['permanent', 'b']);
		expect(s.draftedDecks[0]).toHaveLength(1);
	});

	it('refuses a collision with the destination seat', () => {
		const s = init({ ...base, draftMethod: 'winston' }, cards(3));
		const before = snapshot(s);
		expect(relinkStateParticipant(s, 'a', 'b')).toBe(false);
		expect(snapshot(s)).toBe(before);
	});
});

describe('rochester', () => {
	// N=2, K=3, T=4 -> R=2 full 3-card rounds, 2 picks per seat each, 1 discard per pack.
	const twoRounds = () =>
		init(
			{
				...base,
				draftMethod: 'rochester',
				packSize: 3,
				draftedDeckSize: 4
			},
			cards(12)
		);

	const pickFirst = (s: DraftState, seat: number): ApplyResult =>
		applyAction(
			s,
			{ action: 'pick', cardIndex: s.rounds[s.currentRound][s.currentPackIndex[seat]][0].index },
			s.participants[seat]
		);

	it('opens full packs and rejects an illegal pick without mutating', () => {
		const s = twoRounds();
		expect(s.rounds.map((round) => round.map((pack) => pack.map((c) => c.index)))).toEqual([
			[
				[0, 1, 2],
				[3, 4, 5]
			],
			[
				[6, 7, 8],
				[9, 10, 11]
			]
		]);
		expect(s.currentPackIndex).toEqual({ 0: 0, 1: 1 });

		const res = applyAction(s, { action: 'pick', cardIndex: 0 }, 'a');
		expect(res.ok).toBe(true);
		expect(s.draftedDecks[0].map((c) => c.index)).toEqual([0]);

		const before = snapshot(s);
		expect(applyAction(s, { action: 'pick', cardIndex: 1 }, 'a')).toEqual({
			ok: false,
			error: 'You have already selected this turn'
		});
		expect(applyAction(s, { action: 'pick', cardIndex: 9999 }, 'b')).toEqual({
			ok: false,
			error: 'Card is not in your current pack'
		});
		expect(snapshot(s)).toBe(before);
	});

	it('closes a round after its pick depth and discards the rest of every pack', () => {
		const s = twoRounds();
		applyAction(s, { action: 'pick', cardIndex: 0 }, 'a');
		const rotated = applyAction(s, { action: 'pick', cardIndex: 3 }, 'b');
		expect(rotated.ok && rotated.events.map((e) => e.event)).toEqual([
			'player-selected',
			'packs-rotated'
		]);
		// Pick 1 of 2 in the round: packs rotate within round 0.
		expect(s.currentRound).toBe(0);
		expect(s.currentPackIndex).toEqual({ 0: 1, 1: 0 });

		applyAction(s, { action: 'pick', cardIndex: 4 }, 'a');
		const closing = applyAction(s, { action: 'pick', cardIndex: 1 }, 'b');
		expect(closing.ok && closing.events.map((e) => e.event)).toEqual([
			'player-selected',
			'packs-rotated'
		]);
		// Pick 2 of 2: the round closes even though every pack still held a card.
		expect(s.currentRound).toBe(1);
		expect(s.rounds[0].map((pack) => pack.length)).toEqual([0, 0]);
		expect(s.rounds[1].map((pack) => pack.length)).toEqual([3, 3]);
		expect(s.currentPackIndex).toEqual({ 0: 0, 1: 1 });

		expect(applyAction(s, { action: 'pick', cardIndex: 2 }, 'a')).toEqual({
			ok: false,
			error: 'Card is not in your current pack'
		});
	});

	it('finishes after the final round’s last pick', () => {
		const s = twoRounds();
		let fin: ApplyResult | undefined;
		let guard = 0;
		while (!s.finished && guard++ < 20) {
			for (const seat of [1, 0]) {
				if (s.finished) break;
				const res = pickFirst(s, seat);
				expect(res.ok).toBe(true);
				if (res.ok && res.events.some((e) => e.event === 'draft-finished')) fin = res;
			}
		}
		expect(s.finished).toBe(true);
		expect(fin?.ok ? fin.events.map((e) => e.event) : null).toEqual([
			'player-selected',
			'draft-finished'
		]);
		expect(s.draftedDecks.map((deck) => deck.length)).toEqual([4, 4]);
		expect(s.rounds.map((round) => round.map((pack) => pack.length))).toEqual([
			[0, 0],
			[0, 0]
		]);
		expect(applyAction(s, { action: 'pick', cardIndex: 6 }, 'a')).toEqual({
			ok: false,
			error: 'Draft is finished'
		});
	});

	// Worked example: 4 seats, 15-card packs, 40 picks per seat -> 14/13/13 picks
	// from three full rounds, 180 cards needed, 4/8/8 discarded.
	const workedExample = () =>
		init(
			{
				draftId: 'worked',
				draftMethod: 'rochester',
				participants: ['a', 'b', 'c', 'd'],
				numberOfPlayers: 4,
				numberOfPiles: 3,
				packSize: 15,
				draftedDeckSize: 40
			},
			cards(180)
		);

	const pickOneRotation = (s: DraftState): DraftEvent[] => {
		let events: DraftEvent[] = [];
		for (const seat of [3, 2, 1, 0]) {
			const res = pickFirst(s, seat);
			expect(res.ok).toBe(true);
			if (res.ok) events = res.events;
		}
		return events;
	};

	it('plays the worked example through 14/13/13 and discards each round’s leftovers', () => {
		const s = workedExample();
		expect(s.rounds).toHaveLength(3);
		expect(s.rounds.map((round) => round.map((pack) => pack.length))).toEqual([
			[15, 15, 15, 15],
			[15, 15, 15, 15],
			[15, 15, 15, 15]
		]);

		// Round 0 takes 14 picks, leaving 1 card in every pack.
		pickOneRotation(s);
		expect(s.currentPackIndex).toEqual({ 0: 1, 1: 2, 2: 3, 3: 0 });
		for (let i = 1; i < 13; i++) pickOneRotation(s);
		expect(s.currentRound).toBe(0);
		expect(s.rounds[0].map((pack) => pack.length)).toEqual([2, 2, 2, 2]);
		const closing1 = pickOneRotation(s);
		expect(closing1.map((e) => e.event)).toEqual(['player-selected', 'packs-rotated']);
		expect(s.currentRound).toBe(1);
		expect(s.rounds[0].map((pack) => pack.length)).toEqual([0, 0, 0, 0]);
		expect(s.rounds[1].map((pack) => pack.length)).toEqual([15, 15, 15, 15]);
		// A fresh round deals pack i to seat i.
		expect(s.currentPackIndex).toEqual({ 0: 0, 1: 1, 2: 2, 3: 3 });

		// Round 1 takes 13 picks, leaving 2 cards in every pack.
		pickOneRotation(s);
		expect(s.currentPackIndex).toEqual({ 0: 3, 1: 0, 2: 1, 3: 2 });
		for (let i = 1; i < 12; i++) pickOneRotation(s);
		expect(s.currentRound).toBe(1);
		expect(s.rounds[1].map((pack) => pack.length)).toEqual([3, 3, 3, 3]);
		pickOneRotation(s);
		expect(s.currentRound).toBe(2);
		expect(s.rounds[1].map((pack) => pack.length)).toEqual([0, 0, 0, 0]);
		expect(s.draftedDecks[0]).toHaveLength(27);

		// Round 2 takes the last 13 picks; the draft ends on the final one.
		for (let i = 0; i < 12; i++) pickOneRotation(s);
		expect(s.finished).toBe(false);
		const last = pickOneRotation(s);
		expect(last.map((e) => e.event)).toEqual(['player-selected', 'draft-finished']);
		expect(s.finished).toBe(true);
		expect(s.rounds[2].map((pack) => pack.length)).toEqual([0, 0, 0, 0]);
		expect(s.draftedDecks.map((deck) => deck.length)).toEqual([40, 40, 40, 40]);
	});

	it('opens one full round and discards the leftovers when the deck is shorter than a pack (T < K)', () => {
		// N=2, K=15, T=8 -> 1 round, 8 picks per seat, 30 cards, 7 discarded per pack.
		const plan = rochesterPlan(2, 15, 8);
		expect(plan).toMatchObject({
			rounds: 1,
			poolRequired: 30,
			picksPerRound: [8]
		});

		const s = init(
			{ ...base, draftMethod: 'rochester', packSize: 15, draftedDeckSize: 8 },
			cards(30)
		);
		expect(s.rounds).toHaveLength(1);
		expect(s.rounds[0].map((pack) => pack.length)).toEqual([15, 15]);
		expect(s.currentPackIndex).toEqual({ 0: 0, 1: 1 });

		let fin: ApplyResult | undefined;
		for (let pick = 0; pick < 8; pick++) {
			for (const seat of [1, 0]) {
				const res = pickFirst(s, seat);
				expect(res.ok).toBe(true);
				if (res.ok && res.events.some((e) => e.event === 'draft-finished')) fin = res;
			}
		}
		expect(s.finished).toBe(true);
		expect(fin?.ok ? fin.events.map((e) => e.event) : null).toEqual([
			'player-selected',
			'draft-finished'
		]);
		// The 7 cards left in each pack are discarded when the round closes.
		expect(s.rounds[0].map((pack) => pack.length)).toEqual([0, 0]);
		expect(s.draftedDecks.map((deck) => deck.length)).toEqual([8, 8]);
	});

	it('closes after D picks when the deck is shorter than the seat count (D < N)', () => {
		// N=4, K=15, T=3 -> 1 round of 3 picks per seat, 60 cards.
		const plan = rochesterPlan(4, 15, 3);
		expect(plan).toMatchObject({
			rounds: 1,
			poolRequired: 60,
			picksPerRound: [3]
		});

		const s = init(
			{
				draftId: 'short',
				draftMethod: 'rochester',
				participants: ['a', 'b', 'c', 'd'],
				numberOfPlayers: 4,
				numberOfPiles: 3,
				packSize: 15,
				draftedDeckSize: 3
			},
			cards(60)
		);
		expect(s.rounds[0].map((pack) => pack.length)).toEqual([15, 15, 15, 15]);

		// Each rotation passes the packs to adjacent seats.
		const checkAssignment = () => {
			const pick = s.draftedDecks[0].length - picksBeforeRound(plan, 0);
			for (let seat = 0; seat < 4; seat++) expect(s.currentPackIndex[seat]).toBe((seat + pick) % 4);
		};
		checkAssignment();

		for (let pick = 0; pick < 3; pick++) {
			for (const seat of [3, 2, 1, 0]) {
				const res = pickFirst(s, seat);
				expect(res.ok).toBe(true);
			}
			if (!s.finished) checkAssignment();
		}

		expect(s.finished).toBe(true);
		expect(s.rounds[0].map((pack) => pack.length)).toEqual([0, 0, 0, 0]);
		expect(s.draftedDecks.map((deck) => deck.length)).toEqual([3, 3, 3, 3]);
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
		expect(
			applyAction(s, { action: 'grid-select', selectionType: 'row', index: 0.5 }, 'a')
		).toEqual({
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

	it('rejects an empty row without advancing or mutating', () => {
		const s = init(
			{ ...base, draftMethod: 'grid', numberOfPiles: 2, draftedDeckSize: 8 },
			cards(2)
		);
		expect(s.grid.flat().filter(Boolean)).toHaveLength(2);
		const before = snapshot(s);
		expect(applyAction(s, { action: 'grid-select', selectionType: 'row', index: 1 }, 'a')).toEqual({
			ok: false,
			error: 'Empty grid selection'
		});
		expect(snapshot(s)).toBe(before);
		expect(s.currentPlayer).toBe(0);
	});
});

describe('bundles and free cards', () => {
	it('strips attached/free rows from the dealt pool and adds free cards to every deck', () => {
		const s = init({ ...base, draftMethod: 'winston' }, [
			{ id: 1, index: 0 },
			{ id: 2, index: 1, bundleParentIndex: 0 },
			{ id: 3, index: 2, isFree: true },
			{ id: 4, index: 3, isFree: true }
		]);
		expect(s.piles[0].map((card) => card.index)).toEqual([0]);
		expect(s.bundles[0]?.map((card) => card.index)).toEqual([1]);
		expect(s.draftedDecks[0].map((card) => card.index)).toEqual([2, 3]);
		expect(s.draftedDecks[1].map((card) => card.index)).toEqual([2, 3]);
	});

	it('awards attached cards on every pick path', () => {
		const s = init({ ...base, draftMethod: 'winston', numberOfPiles: 1 }, [
			{ id: 1, index: 0 },
			{ id: 2, index: 1, bundleParentIndex: 0 },
			{ id: 3, index: 2 },
			{ id: 4, index: 3, isFree: true }
		]);
		applyAction(s, { action: 'pick' }, 'a');
		expect(s.draftedDecks[0].map((card) => card.index)).toEqual([3, 0, 1]);
		expect(s.picksMade[0]).toBe(1);
	});

	it('Rochester sit-out consumes the next rotation, then play resumes', () => {
		const s = init(
			{
				...base,
				draftMethod: 'rochester',
				packSize: 2,
				draftedDeckSize: 4,
				bundleSkipTurn: true
			},
			[
				{ id: 1, index: 0 },
				{ id: 2, index: 1 },
				{ id: 3, index: 2 },
				{ id: 4, index: 3 },
				{ id: 5, index: 4 },
				{ id: 6, index: 5 },
				{ id: 7, index: 6 },
				{ id: 8, index: 7 },
				{ id: 9, index: 100, bundleParentIndex: 0 }
			]
		);
		// Seat 0 takes its bundle parent; seat 1 takes a normal card, closing the
		// first rotation. Seat 0 must now be marked as sitting out the next one.
		applyAction(s, { action: 'pick', cardIndex: 0 }, 'a');
		applyAction(s, { action: 'pick', cardIndex: 2 }, 'b');
		expect(s.skippingPlayers).toEqual([0]);
		expect(s.selectedPlayers).toEqual([0]);
		expect(s.roundPicks).toBe(1);
		expect(s.draftedDecks[0].map((card) => card.index)).toEqual([0, 100]);

		// Seat 0 cannot pick while skipping; seat 1 closes the round.
		expect(applyAction(s, { action: 'pick', cardIndex: 5 }, 'a').ok).toBe(false);
		applyAction(s, { action: 'pick', cardIndex: 1 }, 'b');
		expect(s.currentRound).toBe(1);
		expect(s.roundPicks).toBe(0);
		expect(s.skippingPlayers).toEqual([]);
		expect(s.picksMade).toEqual([1, 2]);

		// The next round is open to both seats again.
		expect(applyAction(s, { action: 'pick', cardIndex: 4 }, 'a').ok).toBe(true);
	});

	it('handles every player skipping the same rotation without stalling', () => {
		const s = init(
			{
				...base,
				draftMethod: 'rochester',
				packSize: 2,
				draftedDeckSize: 4,
				bundleSkipTurn: true
			},
			[
				{ id: 1, index: 0 },
				{ id: 2, index: 1 },
				{ id: 3, index: 2 },
				{ id: 4, index: 3 },
				{ id: 5, index: 4 },
				{ id: 6, index: 5 },
				{ id: 7, index: 6 },
				{ id: 8, index: 7 },
				{ id: 9, index: 100, bundleParentIndex: 0 },
				{ id: 10, index: 101, bundleParentIndex: 2 }
			]
		);
		applyAction(s, { action: 'pick', cardIndex: 0 }, 'a');
		applyAction(s, { action: 'pick', cardIndex: 2 }, 'b');

		// Both players' sit-outs close the second rotation of round 0; the room
		// must advance to round 1 rather than wait for a pick nobody can make.
		expect(s.currentRound).toBe(1);
		expect(s.roundPicks).toBe(0);
		expect(s.skippingPlayers).toEqual([]);
		expect(s.selectedPlayers).toEqual([]);
		expect(s.picksMade).toEqual([1, 1]);
		expect(applyAction(s, { action: 'pick', cardIndex: 4 }, 'a').ok).toBe(true);
	});

	it('keeps adjacent-pack rotation coherent across a sit-out and round boundary', () => {
		const s = init(
			{
				...base,
				draftMethod: 'rochester',
				packSize: 2,
				draftedDeckSize: 4,
				bundleSkipTurn: true
			},
			[
				{ id: 1, index: 0 },
				{ id: 2, index: 1 },
				{ id: 3, index: 2 },
				{ id: 4, index: 3 },
				{ id: 5, index: 4 },
				{ id: 6, index: 5 },
				{ id: 7, index: 6 },
				{ id: 8, index: 7 },
				{ id: 9, index: 100, bundleParentIndex: 0 }
			]
		);
		applyAction(s, { action: 'pick', cardIndex: 0 }, 'a');
		applyAction(s, { action: 'pick', cardIndex: 2 }, 'b');

		expect(s.skippingPlayers).toEqual([0]);
		expect(s.roundPicks).toBe(1);
		expect(s.currentPackIndex).toEqual({ 0: 1, 1: 0 });

		// Seat 1 closes the round; the fresh round returns packs to their original seats.
		const pack = currentPackFor(s, 1) ?? [];
		applyAction(s, { action: 'pick', cardIndex: pack[0].index }, 'b');
		expect(s.currentRound).toBe(1);
		expect(s.roundPicks).toBe(0);
		expect(s.currentPackIndex).toEqual({ 0: 0, 1: 1 });
	});

	it('grid completion counts pool picks, not free/attached deck cards', () => {
		const s = init({ ...base, draftMethod: 'grid', numberOfPiles: 2, draftedDeckSize: 2 }, [
			{ id: 1, index: 0 },
			{ id: 2, index: 1 },
			{ id: 3, index: 2, bundleParentIndex: 0 },
			{ id: 4, index: 3 },
			{ id: 5, index: 4 },
			{ id: 6, index: 5, isFree: true }
		]);
		// Free cards alone do not complete a player.
		expect(s.completedPlayers).toEqual([]);
		applyAction(s, { action: 'grid-select', selectionType: 'row', index: 0 }, 'a');
		expect(s.picksMade[0]).toBe(2);
		expect(s.completedPlayers).toEqual([0]);
		expect(s.draftedDecks[0].map((card) => card.index)).toEqual([5, 0, 1, 2]);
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
