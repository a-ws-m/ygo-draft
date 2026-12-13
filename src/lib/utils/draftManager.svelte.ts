import * as draftStore from '#lib/stores/draftStore.svelte.ts';
import * as api from '#lib/api/index.ts';
import type { CardRow } from '#lib/api/index.ts';
import { formatCardsFromDatabase } from '#lib/services/cardService.ts';
import type { DraftAction, DraftCard, DraftState, PresenceUser, WireCard } from '#lib/types.ts';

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

// ── Card hydration ──────────────────────────────────────────────────────────
// The DO broadcasts ids only; the page loads this draft's cards once and keeps
// them here so every state (including reconnects) rebuilds the full card objects
// the views expect. Ids not yet known are fetched on demand rather than break.
const cardsById = new Map<number, DraftCard>();
const attempted = new Set<number>();
const pendingHydration = new Set<number>();
let lastState: DraftState | null = null;

/** Load card rows (from `api.getCards`) and rebuild the current state from them. */
export function hydrateCards(rows: CardRow[]) {
	for (const card of formatCardsFromDatabase(rows)) cardsById.set(card.id, card as DraftCard);
	if (lastState) applyState(lastState);
}

/** Rebuild a full card object from a wire id, queueing an on-demand fetch if unknown. */
function toDraftCard(wire: WireCard): DraftCard {
	const card = cardsById.get(wire.id);
	if (card) return { ...card, index: wire.index };
	if (!attempted.has(wire.id)) {
		attempted.add(wire.id);
		pendingHydration.add(wire.id);
	}
	// Placeholder keeps the views mounted until the fetch lands.
	return {
		id: wire.id,
		index: wire.index,
		name: '',
		type: '',
		apiData: { type: '', desc: '', race: '' },
		imageUrl: '',
		smallImageUrl: '',
		quantity: 1,
		custom_rarity: null
	};
}

async function fetchMissingCards() {
	const ids = [...pendingHydration];
	pendingHydration.clear();
	if (ids.length === 0) return;
	try {
		hydrateCards(await api.getCards(ids));
	} catch (error) {
		console.error('Failed to hydrate draft cards:', error);
	}
}

/** Project the authoritative (id-only) DO state into the fields the views already read. */
export function applyState(state: DraftState | null) {
	if (!state) return;
	lastState = state;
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
	draftStore.store.piles = state.piles.map((pile) => pile.map(toDraftCard));
	draftStore.store.deck = state.deck.map(toDraftCard);
	draftStore.store.rounds = state.rounds.map((round) => round.map((pack) => pack.map(toDraftCard)));
	draftStore.store.currentRound = state.currentRound;
	draftStore.store.currentPackIndex = state.currentPackIndex;
	draftStore.store.selectedPlayers = state.selectedPlayers;
	draftStore.store.grid = state.grid.map((row) =>
		row.map((card) => (card ? toDraftCard(card) : null))
	);
	draftStore.store.completedPlayers = state.completedPlayers;
	draftStore.store.draftedDeckSize = state.draftedDeckSize;
	draftStore.store.draftedDecks = state.draftedDecks.map((deck) => deck.map(toDraftCard));
	draftStore.store.draftedDeck =
		myIndex >= 0 ? (state.draftedDecks[myIndex] ?? []).map(toDraftCard) : [];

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

	if (pendingHydration.size > 0) void fetchMissingCards();
}

/** Presence from the waiting room: who is connected, and whether the room is full. */
export function applyPresence(users: PresenceUser[]) {
	draftStore.store.presenceUsers = users;
	draftStore.store.connectedUsers = users.length;
	draftStore.store.draftReady = users.length === draftStore.store.numberOfPlayers;
}

/** Names for the draft's stored participants, so disconnected seats still render a name. */
export function applyNames(users: PresenceUser[]) {
	draftStore.store.participantNames = Object.fromEntries(users.map((u) => [u.id, u.name]));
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
