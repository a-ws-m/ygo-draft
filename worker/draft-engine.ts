/**
 * Server-side draft engine — the winston/rochester/grid rules as plain TS over a
 * plain state object, decoupled from Svelte `$state`/`#lib/stores/draftStore`.
 * It only imports the shared Rochester pack-sizing calculation, so the `DraftRoom` Durable Object (and a Node test)
 * can load it directly.
 *
 * Faithfulness: this mirrors the client strategies' picks, turn order, pack
 * rotation and grid refill. Divergences forced by removing per-client state:
 *  - `draftedDeck` was per-client (each player only tracked their own picks);
 *    here it is `draftedDecks[playerIndex]` for every player, so the server can
 *    hold and broadcast all picks.
 *  - `playerFinished`/`hasSelected`/`allFinished` were per-client UI flags; here
 *    only the shared `finished` flag is kept. A client derives per-player
 *    "finished" (rochester: last round + empty pack; grid: `completedPlayers`).
 *  - winston's decline bug is preserved (declining the last pile leaves
 *    `currentPileIndex` on the last pile for the next player — see declinePile).
 */

import { rochesterPlan } from '../src/lib/utils/rochester.ts';

export interface EngineCard {
	/** The cube row index; the only field the engine reads (rochester looks cards up by it). */
	index: number;
	/** Pool rows carry an owner; attached/free rows do not. */
	owner?: string | null;
	/** This row is attached to the pool row at this index. */
	bundleParentIndex?: number | null;
	/** This row is in every player's deck. */
	isFree?: boolean;
	[key: string]: unknown;
}

export interface DraftAction {
	action: 'pick' | 'decline' | 'grid-select';
	cardIndex?: number;
	selectionType?: 'row' | 'column';
	index?: number;
	/** Winston: the pile the pressed button was rendered for, so a stale button is rejected. */
	expectedPile?: number;
}

export interface DraftEvent {
	event: string;
	payload: Record<string, unknown>;
}

export interface DraftState {
	draftId: string;
	draftMethod: 'winston' | 'rochester' | 'grid' | 'asynchronous';
	participants: string[];
	numberOfPlayers: number;
	numberOfPiles: number;
	packSize: number;
	/** Rochester: picking a bundle makes that player sit out the next rotation. */
	bundleSkipTurn?: boolean;
	draftedDeckSize: number;
	/** Whether the finished results show every player's deck (privacy gate for the recap). */
	showAllDecks: boolean;
	started: boolean;
	finished: boolean;
	currentPlayer: number;
	deck: EngineCard[];
	piles: EngineCard[][];
	currentPileIndex: number;
	lastAcceptedPile: number | null;
	rounds: EngineCard[][][];
	currentRound: number;
	currentPackIndex: Record<number, number>;
	selectedPlayers: number[];
	grid: (EngineCard | null)[][];
	completedPlayers: number[];
	draftedDecks: EngineCard[][];
	/** Attached cards keyed by their parent's pool index. */
	bundles: Record<number, EngineCard[]>;
	/** Cards every player starts with. */
	freeCards: EngineCard[];
	/** Actual pool-card picks per player; bundles/free cards never increment it. */
	picksMade: number[];
	/** Rochester rotations completed in the current round. */
	roundPicks: number;
	/** Pending sit-out, consumed at the next rotation reset. */
	skipNext: boolean[];
	/** Players sitting out the current rotation. */
	skippingPlayers: number[];
}

/** Compact card reference sent over the socket: its D1 card `id` + cube `index`. */
export interface WireCard {
	id: number;
	index: number;
	/** Present on free rows, for the results/deck badges. */
	isFree?: boolean;
}

/** The broadcast state: identical to `DraftState` but every card is a `WireCard`. */
export interface WireState extends Omit<
	DraftState,
	'deck' | 'piles' | 'rounds' | 'grid' | 'draftedDecks' | 'bundles' | 'freeCards'
> {
	deck: WireCard[];
	piles: WireCard[][];
	rounds: WireCard[][][];
	grid: (WireCard | null)[][];
	draftedDecks: WireCard[][];
	bundles: Record<number, WireCard[]>;
	freeCards: WireCard[];
}

/** Per-viewer wire state: hidden information is removed, not merely filtered in the UI. */
export interface ViewerState extends WireState {
	/** The undealt pool size; the pool contents themselves are not sent. */
	deckSize: number;
	/** Pile sizes for the Winston pile picker; pile contents are sent only for the active pile. */
	pileSizes: number[];
	/** Server-computed Winston decline availability (the client cannot derive it from masked piles). */
	canDecline: boolean;
}

/** The slim per-broadcast projection: keep the cube index (engine key), drop card bodies. */
export function toWireState(state: DraftState): WireState {
	const slim = (c: EngineCard): WireCard =>
		c.isFree
			? { id: c.id as number, index: c.index, isFree: true }
			: { id: c.id as number, index: c.index };
	return {
		...state,
		deck: state.deck.map(slim),
		piles: state.piles.map((pile) => pile.map(slim)),
		rounds: state.rounds.map((round) => round.map((pack) => pack.map(slim))),
		grid: state.grid.map((row) => row.map((card) => (card ? slim(card) : null))),
		draftedDecks: state.draftedDecks.map((deck) => deck.map(slim)),
		bundles: Object.fromEntries(
			Object.entries(state.bundles).map(([index, cards]) => [index, cards.map(slim)])
		) as Record<number, WireCard[]>,
		freeCards: state.freeCards.map(slim)
	};
}

/**
 * Project one viewer's state. A participant keeps their own deck and, while it is
 * their turn, the current Winston pile or their current Rochester pack. Everyone
 * else's decks, future packs and the undealt pool are withheld until the draft
 * finishes; `showAllDecks` is the results-screen opt-in. Spectators see only open
 * information (the grid, card counts, roster and current turn).
 */
export function projectStateForViewer(state: DraftState, viewerId: string): ViewerState {
	const wire = toWireState(state);
	const viewerIndex = state.participants.indexOf(viewerId);
	const participant = viewerIndex !== -1;
	const showAll = state.finished && state.showAllDecks;
	const showDeck = (index: number) => showAll || (participant && index === viewerIndex);
	const activeWinston =
		state.draftMethod === 'winston' && participant && viewerIndex === state.currentPlayer;
	const currentPack = participant ? (state.currentPackIndex[viewerIndex] ?? -1) : -1;
	return {
		...wire,
		deck: [],
		deckSize: wire.deck.length,
		pileSizes: wire.piles.map((pile) => pile.length),
		canDecline: activeWinston && canDeclineWinston(state),
		draftedDecks: wire.draftedDecks.map((deck, index) => (showDeck(index) ? deck : [])),
		piles: wire.piles.map((pile, index) =>
			activeWinston && index === state.currentPileIndex ? pile : []
		),
		rounds: wire.rounds.map((round, roundIndex) =>
			round.map((pack, packIndex) =>
				participant && roundIndex === state.currentRound && packIndex === currentPack ? pack : []
			)
		)
	};
}

/**
 * Move one live seat to a new account id without changing seat order or decks.
 * Returns false when the destination already holds a seat in this draft.
 */
export function relinkStateParticipant(state: DraftState, from: string, to: string): boolean {
	if (!from || !to || from === to) return true;
	const index = state.participants.indexOf(from);
	if (index === -1) return true;
	if (state.participants.includes(to)) return false;
	state.participants[index] = to;
	return true;
}

export interface DraftInit {
	draftId: string;
	draftMethod: string;
	participants: string[];
	numberOfPlayers: number;
	numberOfPiles: number;
	packSize: number;
	bundleSkipTurn?: boolean;
	draftedDeckSize: number;
	/** Defaults to false when omitted (web-created drafts pass it through explicitly). */
	showAllDecks?: boolean;
}

export type ApplyResult = { ok: true; events: DraftEvent[] } | { ok: false; error: string };

/** Build the initial state for a draft from its cards (already fetched from D1). */
export function init(init: DraftInit, cards: EngineCard[]): DraftState {
	const method = (init.draftMethod || '').toLowerCase();
	const state: DraftState = {
		draftId: init.draftId,
		draftMethod: method as DraftState['draftMethod'],
		participants: [...init.participants],
		numberOfPlayers: init.numberOfPlayers,
		numberOfPiles: init.numberOfPiles || 3,
		packSize: init.packSize || 15,
		...(method === 'rochester' && init.bundleSkipTurn === true && { bundleSkipTurn: true }),
		draftedDeckSize: init.draftedDeckSize,
		showAllDecks: init.showAllDecks ?? false,
		started: true,
		finished: false,
		currentPlayer: 0,
		deck: [],
		piles: [],
		currentPileIndex: 0,
		lastAcceptedPile: null,
		rounds: [],
		currentRound: 0,
		currentPackIndex: {},
		selectedPlayers: [],
		grid: [],
		completedPlayers: [],
		draftedDecks: init.participants.map(() => []),
		bundles: {},
		freeCards: [],
		picksMade: init.participants.map(() => 0),
		roundPicks: 0,
		skipNext: init.participants.map(() => false),
		skippingPlayers: []
	};

	// Only pool rows are dealt. Attached rows are grouped by parent; free rows go
	// into every deck. The client filters out already-owned pool cards.
	const pool = cards.filter((card) => !card.isFree && card.bundleParentIndex == null);
	state.deck = pool.filter((card) => !card.owner);
	state.freeCards = cards.filter((card) => card.isFree === true);
	for (const card of cards) {
		if (card.bundleParentIndex == null) continue;
		(state.bundles[card.bundleParentIndex] ??= []).push(card);
	}
	state.draftedDecks = init.participants.map(() => [...state.freeCards]);

	if (method === 'winston') initWinston(state);
	else if (method === 'rochester') initRochester(state);
	else if (method === 'grid') initGrid(state);

	return state;
}

/**
 * Apply one user action. Mutates `state` in place (the DO persists then
 * broadcasts it) and returns the semantic events to fan out, or an error to
 * send to the acting socket only.
 */
export function applyAction(state: DraftState, action: DraftAction, userId: string): ApplyResult {
	if (!state.started) return { ok: false, error: 'Draft has not started' };
	if (state.finished) return { ok: false, error: 'Draft is finished' };

	const playerIndex = state.participants.indexOf(userId);
	if (playerIndex === -1) return { ok: false, error: 'Not a participant in this draft' };

	switch (state.draftMethod) {
		case 'winston':
			return applyWinston(state, action, playerIndex);
		case 'rochester':
			return applyRochester(state, action, playerIndex);
		case 'grid':
			return applyGrid(state, action, playerIndex);
		default:
			return { ok: false, error: `Unsupported draft method: ${state.draftMethod}` };
	}
}

/**
 * Add picked pool cards and every attached card to a player's deck. Returns true
 * when at least one attached card came along, which drives the Rochester penalty.
 */
function awardCards(s: DraftState, playerIndex: number, cards: EngineCard[]): boolean {
	const attached = cards.flatMap((card) => s.bundles[card.index] ?? []);
	s.draftedDecks[playerIndex].push(...cards, ...attached);
	return attached.length > 0;
}

// ── Winston ─────────────────────────────────────────────────────────────────

function initWinston(s: DraftState): void {
	const piles: EngineCard[][] = [];
	for (let i = 0; i < s.numberOfPiles; i++) {
		const card = s.deck.shift();
		piles.push(card ? [card] : []);
	}
	s.piles = piles;
	s.currentPileIndex = 0;
}

function applyWinston(s: DraftState, action: DraftAction, playerIndex: number): ApplyResult {
	// Winston is strictly turn-based, so the acting user must be the current player.
	if (s.currentPlayer !== playerIndex) return { ok: false, error: 'Not your turn' };
	// A Discord button carries the pile it was rendered for; a mismatch means the
	// message is stale (old DM, re-posted room message) and must not act on the
	// pile that happens to be current now. The web sends no `expectedPile`.
	if (action.expectedPile !== undefined && action.expectedPile !== s.currentPileIndex)
		return { ok: false, error: 'That button is stale — the pile moved on.' };
	if (action.action === 'pick') return acceptPile(s, playerIndex);
	if (action.action === 'decline') return declinePile(s, playerIndex);
	return { ok: false, error: `Unsupported winston action: ${action.action}` };
}

/** `handleAcceptPile`: take the current pile, refill it, then pass the turn. */
function acceptPile(s: DraftState, playerIndex: number): ApplyResult {
	const acceptedPileIndex = s.currentPileIndex;
	const pile = s.piles[acceptedPileIndex] ?? [];
	awardCards(s, playerIndex, pile);
	s.picksMade[playerIndex] += pile.length;
	s.lastAcceptedPile = acceptedPileIndex;
	s.piles[acceptedPileIndex] = s.deck.length > 0 ? [s.deck.shift()!] : [];

	const events = moveToNextPlayer(s, acceptedPileIndex);
	// Mirrors `finally { resetCurrentPileIndex() }` in handleAcceptPile.
	resetCurrentPileIndex(s);
	return { ok: true, events };
}

/** `handleDeclineCurrentPile`: grow the pile from the deck, or take a card and pass. */
function declinePile(s: DraftState, playerIndex: number): ApplyResult {
	const isDeckEmpty = s.deck.length === 0;
	const nonEmptyPileIndexes = s.piles
		.map((pile, index) => (pile.length > 0 ? index : -1))
		.filter((index) => index !== -1);
	const isLastNonEmptyPile =
		isDeckEmpty &&
		nonEmptyPileIndexes.length === 1 &&
		nonEmptyPileIndexes[0] === s.currentPileIndex;

	// Last non-empty pile + empty deck: force the accept path.
	if (isLastNonEmptyPile) return acceptPile(s, playerIndex);

	if (!isDeckEmpty) {
		const newCard = s.deck.shift();
		if (newCard) s.piles[s.currentPileIndex] = [...s.piles[s.currentPileIndex], newCard];
	}

	if (s.currentPileIndex < s.piles.length - 1) {
		incrementCurrentPileIndex(s);
		if (s.piles[s.currentPileIndex].length === 0) {
			const nextNonEmptyPileIndex = s.piles
				.map((pile, index) => ({ pile, index }))
				.filter(({ pile, index }) => pile.length > 0 && index > s.currentPileIndex)
				.map(({ index }) => index)[0];

			if (nextNonEmptyPileIndex !== undefined) {
				s.currentPileIndex = nextNonEmptyPileIndex;
			} else {
				const anyNonEmptyPileIndex = s.piles
					.map((pile, index) => ({ pile, index }))
					.filter(({ pile }) => pile.length > 0)
					.map(({ index }) => index)[0];
				if (anyNonEmptyPileIndex !== undefined) {
					s.currentPileIndex = anyNonEmptyPileIndex;
				} else {
					const events = moveToNextPlayer(s, s.piles.length);
					resetCurrentPileIndex(s);
					return { ok: true, events };
				}
			}
		}
	} else {
		// Last pile: take a card straight to the drafted deck, then pass.
		// NOTE: preserves the client's missing reset — currentPileIndex stays here.
		if (!isDeckEmpty) {
			const newCard = s.deck.shift();
			if (newCard) {
				awardCards(s, playerIndex, [newCard]);
				s.picksMade[playerIndex] += 1;
			}
		}
		return { ok: true, events: moveToNextPlayer(s, s.currentPileIndex + 1) };
	}
	return { ok: true, events: [] };
}

/** `moveToNextPlayer`: advance the turn, finishing the draft when the pool is dry. */
function moveToNextPlayer(s: DraftState, acceptedPileIndex: number): DraftEvent[] {
	const isDeckEmpty = s.deck.length === 0;
	const areAllPilesEmpty = s.piles.every((pile) => pile.length === 0);
	const finished = isDeckEmpty && areAllPilesEmpty;

	if (finished) {
		s.finished = true;
		return [{ event: 'draft-finished', payload: {} }];
	}

	const nextPlayer = (s.currentPlayer + 1) % s.numberOfPlayers;
	const events: DraftEvent[] = [
		{
			event: 'new-player',
			payload: {
				playerId: s.currentPlayer,
				currentPlayer: nextPlayer,
				acceptedPileIndex,
				finished
			}
		}
	];
	s.currentPlayer = nextPlayer;
	return events;
}

function resetCurrentPileIndex(s: DraftState): void {
	const firstNonEmpty = s.piles.findIndex((pile) => pile && pile.length > 0);
	s.currentPileIndex = firstNonEmpty >= 0 ? firstNonEmpty : 0;
}

function incrementCurrentPileIndex(s: DraftState): void {
	if (s.currentPileIndex < s.piles.length - 1) s.currentPileIndex++;
	else resetCurrentPileIndex(s);
}

// ── Rochester ───────────────────────────────────────────────────────────────

function initRochester(s: DraftState): void {
	const plan = rochesterPlan(s.numberOfPlayers, s.packSize, s.draftedDeckSize);

	s.rounds = [];
	let cardIndex = 0;

	for (let round = 0; round < plan.rounds; round++) {
		const roundPacks: EngineCard[][] = [];
		for (let player = 0; player < s.numberOfPlayers; player++) {
			const pack: EngineCard[] = [];
			for (let i = 0; i < s.packSize; i++) {
				if (cardIndex < s.deck.length) {
					pack.push(s.deck[cardIndex]);
					cardIndex++;
				}
			}
			roundPacks.push(pack);
		}
		s.rounds.push(roundPacks);
	}

	s.currentRound = 0;
	s.currentPackIndex = {};
	for (let i = 0; i < s.numberOfPlayers; i++) s.currentPackIndex[i] = i;
	s.selectedPlayers = [];
}

function applyRochester(s: DraftState, action: DraftAction, playerIndex: number): ApplyResult {
	if (action.action !== 'pick')
		return { ok: false, error: `Unsupported rochester action: ${action.action}` };
	// Rochester is simultaneous: each player may pick once per rotation.
	if (s.selectedPlayers.includes(playerIndex))
		return { ok: false, error: 'You have already selected this turn' };

	const packIndex = s.currentPackIndex[playerIndex];
	const pack = s.rounds[s.currentRound]?.[packIndex];
	if (!pack) return { ok: false, error: 'No current pack for this player' };

	const cardToPickIndex = pack.findIndex((card) => card.index === action.cardIndex);
	if (cardToPickIndex === -1) return { ok: false, error: 'Card is not in your current pack' };

	const [pickedCard] = pack.splice(cardToPickIndex, 1);
	const tookBundle = awardCards(s, playerIndex, [pickedCard]);
	s.picksMade[playerIndex] += 1;
	if (tookBundle && s.bundleSkipTurn) s.skipNext[playerIndex] = true;
	if (!s.selectedPlayers.includes(playerIndex)) s.selectedPlayers.push(playerIndex);

	const events: DraftEvent[] = [{ event: 'player-selected', payload: { playerIndex, packIndex } }];

	if (s.selectedPlayers.length === s.numberOfPlayers) {
		events.push(...rotatePacksAndAdvanceRound(s));
	}
	return { ok: true, events };
}

/**
 * `rotatePacksAndAdvanceRound`: close the round once every seat has taken its
 * `D` picks (discarding the rest of every pack), then assign the next packs or
 * finish. The picks made cannot be read off the packs because a round ends with
 * cards still in them, so the depth comes from the shared plan.
 */
function rotatePacksAndAdvanceRound(s: DraftState): DraftEvent[] {
	s.selectedPlayers = [];
	s.skippingPlayers = [];
	s.roundPicks++;

	const plan = rochesterPlan(s.numberOfPlayers, s.packSize, s.draftedDeckSize);
	const depth = plan.picksPerRound[s.currentRound];
	const roundDone = s.roundPicks >= depth;

	if (roundDone) {
		// Discard the K-D cards left in every pack of the closed round.
		for (const pack of s.rounds[s.currentRound]) pack.length = 0;
		if (s.currentRound < s.rounds.length - 1) {
			s.currentRound++;
			s.roundPicks = 0;
		} else {
			s.finished = true;
			// finishDraft() returns before the packs-rotated broadcast in the client.
			return [{ event: 'draft-finished', payload: {} }];
		}
	}

	if (roundDone) {
		// A fresh round starts with each seat on its own pack.
		for (let i = 0; i < s.numberOfPlayers; i++) s.currentPackIndex[i] = i;
	} else {
		// Odd rounds clockwise, even rounds counter-clockwise.
		const direction = s.currentRound % 2 === 0 ? 1 : -1;
		for (let i = 0; i < s.numberOfPlayers; i++) {
			let newPackIndex = (s.currentPackIndex[i] + direction) % s.numberOfPlayers;
			if (newPackIndex < 0) newPackIndex += s.numberOfPlayers;
			s.currentPackIndex[i] = newPackIndex;
		}
	}

	// Consume sit-outs earned by the rotation that just ended. A skipped rotation
	// still counts toward the round, so it must not wait for input that can't come.
	for (let i = 0; i < s.numberOfPlayers; i++) {
		if (!s.skipNext[i]) continue;
		s.skipNext[i] = false;
		s.selectedPlayers.push(i);
		s.skippingPlayers.push(i);
	}
	if (s.selectedPlayers.length === s.numberOfPlayers) return rotatePacksAndAdvanceRound(s);

	return [
		{
			event: 'packs-rotated',
			payload: { round: s.currentRound, packAssignments: { ...s.currentPackIndex } }
		}
	];
}

// ── Grid ────────────────────────────────────────────────────────────────────

function initGrid(s: DraftState): void {
	const gridSize = s.numberOfPiles || 3;
	if (!Number.isInteger(gridSize) || gridSize < 2 || gridSize > 5)
		throw new Error('Invalid grid size');
	const grid: (EngineCard | null)[][] = Array.from({ length: gridSize }, () =>
		Array.from({ length: gridSize }, () => null)
	);
	for (let row = 0; row < gridSize; row++) {
		for (let col = 0; col < gridSize; col++) {
			if (s.deck.length > 0) grid[row][col] = s.deck.shift()!;
		}
	}
	s.grid = grid;
	s.currentRound = 0;
	s.currentPlayer = 0;
}

function applyGrid(s: DraftState, action: DraftAction, playerIndex: number): ApplyResult {
	if (action.action !== 'grid-select')
		return { ok: false, error: `Unsupported grid action: ${action.action}` };
	if (s.currentPlayer !== playerIndex) return { ok: false, error: 'Not your turn' };

	const { selectionType, index } = action;
	const gridSize = s.numberOfPiles || 3;
	if (
		(selectionType !== 'row' && selectionType !== 'column') ||
		typeof index !== 'number' ||
		!Number.isInteger(index)
	)
		return { ok: false, error: 'Invalid grid selection' };
	if (index < 0 || index >= gridSize) return { ok: false, error: 'Selection out of range' };

	const selectedCards: EngineCard[] = [];
	if (selectionType === 'row') {
		for (let col = 0; col < gridSize; col++) {
			const card = s.grid[index]?.[col];
			if (card) selectedCards.push(card);
		}
		if (selectedCards.length === 0) return { ok: false, error: 'Empty grid selection' };
		for (let col = 0; col < gridSize; col++) if (s.grid[index]) s.grid[index][col] = null;
	} else {
		for (let row = 0; row < gridSize; row++) {
			const card = s.grid[row]?.[index];
			if (card) selectedCards.push(card);
		}
		if (selectedCards.length === 0) return { ok: false, error: 'Empty grid selection' };
		for (let row = 0; row < gridSize; row++) if (s.grid[row]) s.grid[row][index] = null;
	}

	awardCards(s, playerIndex, selectedCards);
	s.picksMade[playerIndex] += selectedCards.length;
	refillGrid(s, gridSize);

	return { ok: true, events: gridMoveToNextPlayer(s, playerIndex, selectionType, index) };
}

function refillGrid(s: DraftState, gridSize: number): void {
	for (let row = 0; row < gridSize; row++) {
		for (let col = 0; col < gridSize; col++) {
			if (!s.grid[row][col] && s.deck.length > 0) s.grid[row][col] = s.deck.shift()!;
		}
	}
}

/** `GridDraftStrategy.moveToNextPlayer`: track completions and rotate the turn. */
function gridMoveToNextPlayer(
	s: DraftState,
	playerIndex: number,
	selectionType: 'row' | 'column',
	index: number
): DraftEvent[] {
	// Count actual pool picks, not deck length: attached/free cards would inflate it.
	const targetDeckSize = s.draftedDeckSize || 60;
	const hasCompletedDraft = s.picksMade[playerIndex] >= targetDeckSize;

	if (hasCompletedDraft && !s.completedPlayers.includes(playerIndex)) {
		s.completedPlayers.push(playerIndex);
	}

	// The pool need not divide evenly: once the deck is dry and the grid is
	// empty the draft is done, even if some players never reached their target.
	const gridDrained = s.deck.length === 0 && s.grid.every((row) => row.every((c) => !c));
	const allPlayersCompleted = s.completedPlayers.length === s.numberOfPlayers;
	if (allPlayersCompleted || gridDrained) {
		s.finished = true;
		return [{ event: 'draft-finished', payload: {} }];
	}

	let nextPlayer = (s.currentPlayer + 1) % s.numberOfPlayers;
	while (s.completedPlayers.includes(nextPlayer) && !allPlayersCompleted) {
		nextPlayer = (nextPlayer + 1) % s.numberOfPlayers;
	}
	s.currentPlayer = nextPlayer;

	// isDraftFinished is always false here (all-completed returns above), as in the client.
	return [
		{
			event: 'grid-selection',
			payload: {
				player: s.currentPlayer,
				selectionType,
				index,
				isDraftFinished: allPlayersCompleted,
				completedPlayers: [...s.completedPlayers]
			}
		}
	];
}

// ── Selectors (shared: web views + Discord renderers) ───────────────────────
// Structural, dependency-free params so both the web store's `DraftCard[]`
// slices and `WireState` satisfy them without adapters.

/** The winston turn fields a decline decision reads (a `WireState` or `DraftState` satisfies it). */
export interface WinstonTurn {
	draftMethod: string;
	deck: readonly unknown[];
	piles: readonly { length: number }[];
	currentPileIndex: number;
	/** Server-computed availability; the client sees masked piles. */
	canDecline?: boolean;
}

/**
 * Whether the current winston player may decline: declining needs a card in the
 * deck to grow the current pile, or a non-empty pile after the current one.
 * NOT the engine's mutation-side force-accept guard in `declinePile` — that rule
 * is deliberately stricter (last non-empty pile + empty deck forces an accept).
 */
export function canDeclineWinston(s: WinstonTurn): boolean {
	if (s.draftMethod !== 'winston') return false;
	if (typeof s.canDecline === 'boolean') return s.canDecline;
	return s.deck.length > 0 || s.piles.some((pile, i) => i > s.currentPileIndex && pile.length > 0);
}

/** Display label for `lastAcceptedPile`: `numberOfPiles` is the deck sentinel, else 1-based pile. */
export function lastAcceptedPileLabel(pileIndex: number, numberOfPiles: number): string {
	return pileIndex === numberOfPiles ? 'Deck' : String(pileIndex + 1);
}

/**
 * The pack a rochester player is picking from, or null when the method is not
 * rochester, the player is unknown, or the round is out of range.
 */
export function currentPackFor<T>(
	s: {
		draftMethod: string;
		rounds: readonly (readonly T[][])[];
		currentRound: number;
		currentPackIndex: Record<number, number>;
	},
	playerIndex: number
): T[] | null {
	if (s.draftMethod !== 'rochester') return null;
	const packIndex = s.currentPackIndex[playerIndex];
	if (packIndex === undefined) return null;
	return s.rounds[s.currentRound]?.[packIndex] ?? null;
}
