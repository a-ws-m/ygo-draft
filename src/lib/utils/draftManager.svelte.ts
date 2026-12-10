import * as draftStore from '$lib/stores/draftStore.svelte';
import type { DraftAction, DraftState } from '$lib/types';

/**
 * The `DraftRoom` Durable Object is the single source of truth. This module is
 * the client-side state applier plus the action producers the views call. The
 * `draft/+page.svelte` owns the socket and registers a sender here.
 */
let sendAction: ((action: DraftAction) => void) | null = null;

export function setActionSender(fn: ((action: DraftAction) => void) | null) {
	sendAction = fn;
}

function send(action: DraftAction) {
	sendAction?.(action);
}

/** Project the authoritative DO state into the fields the views already read. */
export function applyState(state: DraftState | null) {
	if (!state) return;
	const me = draftStore.store.userId;
	const myIndex = state.participants.indexOf(me);

	draftStore.store.draftId = state.draftId;
	draftStore.store.draftMethod = state.draftMethod;
	draftStore.store.participants = state.participants;
	draftStore.store.numberOfPlayers = state.numberOfPlayers;
	draftStore.store.numberOfPiles = state.numberOfPiles;
	draftStore.store.packSize = state.packSize;
	draftStore.store.draftStarted = state.started;
	draftStore.store.allFinished = state.finished;
	draftStore.store.currentPlayer = state.currentPlayer;
	draftStore.store.currentPileIndex = state.currentPileIndex;
	draftStore.store.lastAcceptedPile = state.lastAcceptedPile;
	draftStore.store.piles = state.piles;
	draftStore.store.deck = state.deck;
	draftStore.store.rounds = state.rounds;
	draftStore.store.currentRound = state.currentRound;
	draftStore.store.currentPackIndex = state.currentPackIndex;
	draftStore.store.selectedPlayers = state.selectedPlayers;
	draftStore.store.grid = state.grid;
	draftStore.store.completedPlayers = state.completedPlayers;
	draftStore.store.draftedDeckSize = state.draftedDeckSize;
	draftStore.store.draftedDeck = myIndex >= 0 ? (state.draftedDecks[myIndex] ?? []) : [];

	// Derive the per-player flags the DO no longer tracks.
	if (state.draftMethod === 'rochester') {
		const myPackIndex = state.currentPackIndex[myIndex];
		const myPack =
			myPackIndex === undefined ? undefined : state.rounds[state.currentRound]?.[myPackIndex];
		draftStore.store.playerFinished =
			state.currentRound === state.rounds.length - 1 && (!myPack || myPack.length === 0);
		draftStore.store.hasSelected = state.selectedPlayers.includes(myIndex);
	} else if (state.draftMethod === 'grid') {
		draftStore.store.playerFinished = state.completedPlayers.includes(myIndex);
		draftStore.store.hasSelected = false;
	} else {
		draftStore.store.playerFinished = false;
		draftStore.store.hasSelected = false;
	}
}

/** Presence from the waiting room: who is connected, and whether the room is full. */
export function applyPresence(users: string[]) {
	draftStore.store.connectedUsers = users.length;
	draftStore.store.draftReady = users.length === draftStore.store.numberOfPlayers;
}

/** Events are informational only; `state` is authoritative. */
export function applyEvent(event: string, _payload: Record<string, unknown>) {
	if (event === 'draft-started') draftStore.store.draftStarted = true;
}

// ── Actions the views dispatch (transport-agnostic) ─────────────────────────

export function handleCardSelection(
	cardIndex: number | { selectionType: 'row' | 'column'; index: number }
) {
	if (typeof cardIndex === 'object') {
		send({ action: 'grid-select', selectionType: cardIndex.selectionType, index: cardIndex.index });
	} else {
		send({ action: 'pick', cardIndex });
	}
}

export function handleAcceptPile() {
	send({ action: 'pick' });
}

export function handleDeclineCurrentPile() {
	send({ action: 'decline' });
}

export function canPlayerDeclineCurrentOption() {
	const { store } = draftStore;
	if (store.draftMethod !== 'winston') return false;

	// Can decline if the deck is not empty
	if (store.deck && store.deck.length > 0) return true;

	// Can decline if a non-empty pile exists after the current pile
	if (store.currentPileIndex < store.piles.length - 1) {
		return store.piles.some((pile, index) => index > store.currentPileIndex && pile.length > 0);
	}

	return false;
}
