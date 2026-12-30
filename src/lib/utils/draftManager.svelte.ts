import * as draftStore from '#lib/stores/draftStore.svelte.ts';
import * as api from '#lib/api/index.ts';
import type { CardRow } from '#lib/api/index.ts';
import { formatCardsFromDatabase } from '#lib/services/cardService.ts';
import type { DraftCard, PresenceUser } from '#lib/types.ts';
import {
	canDeclineWinston,
	type DraftAction,
	type ViewerState,
	type WireCard
} from '../../../worker/draft-engine.ts';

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
let lastState: ViewerState | null = null;

/** Load card rows (from `api.getCards`) and rebuild the current state from them. */
export function hydrateCards(rows: CardRow[]) {
	for (const card of formatCardsFromDatabase(rows)) cardsById.set(card.id, card as DraftCard);
	if (lastState) applyState(lastState);
}

/** Rebuild a full card object from a wire id, queueing an on-demand fetch if unknown. */
function toDraftCard(wire: WireCard): DraftCard {
	const card = cardsById.get(wire.id);
	if (card) return { ...card, index: wire.index, isFree: wire.isFree };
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
		custom_rarity: null,
		isFree: wire.isFree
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
export function applyState(state: ViewerState | null) {
	if (!state) return;
	lastState = state;
	const me = draftStore.store.userId;
	const myIndex = state.participants.indexOf(me);

	const bundleMap = new Map<number, DraftCard[]>();
	const attachedTo = new Map<number, number>();
	for (const [index, cards] of Object.entries(state.bundles ?? {})) {
		bundleMap.set(Number(index), cards.map(toDraftCard));
		for (const child of cards) attachedTo.set(child.index, Number(index));
	}
	const withBundle = (card: DraftCard): DraftCard => {
		const bundle = bundleMap.get(card.index);
		const parent = attachedTo.get(card.index);
		if (!bundle && parent == null) return card;
		return {
			...card,
			...(bundle ? { bundle } : {}),
			...(parent != null ? { bundle_parent_index: parent } : {})
		};
	};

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
	draftStore.store.piles = state.piles.map((pile) =>
		pile.map((card) => withBundle(toDraftCard(card)))
	);
	draftStore.store.pileSizes = state.pileSizes;
	draftStore.store.deck = state.deck.map((card) => withBundle(toDraftCard(card)));
	draftStore.store.deckSize = state.deckSize;
	draftStore.store.canDecline = state.canDecline;
	draftStore.store.rounds = state.rounds.map((round) =>
		round.map((pack) => pack.map((card) => withBundle(toDraftCard(card))))
	);
	draftStore.store.currentRound = state.currentRound;
	draftStore.store.currentPackIndex = state.currentPackIndex;
	draftStore.store.selectedPlayers = state.selectedPlayers;
	draftStore.store.skippingPlayers = state.skippingPlayers ?? [];
	draftStore.store.grid = state.grid.map((row) =>
		row.map((card) => (card ? withBundle(toDraftCard(card)) : null))
	);
	draftStore.store.completedPlayers = state.completedPlayers;
	draftStore.store.draftedDeckSize = state.draftedDeckSize;
	draftStore.store.draftedDecks = state.draftedDecks.map((deck) =>
		deck.map((card) => withBundle(toDraftCard(card)))
	);
	draftStore.store.draftedDeck =
		myIndex >= 0
			? (state.draftedDecks[myIndex] ?? []).map((card) => withBundle(toDraftCard(card)))
			: [];

	// Derive the per-player flags the DO no longer tracks.
	if (state.draftMethod === 'rochester') {
		// All seats finish together after the final round; the DO's `finished` flag
		// is the signal (the last pack is not emptied under the new pack rule).
		draftStore.store.playerFinished = state.finished;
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

/**
 * Roster frame (waiting room): the membership view — stored D1 participants ∪
 * connected sockets, names included. Drives `draftReady`.
 */
export function applyRoster(users: PresenceUser[]) {
	draftStore.store.rosterUsers = users;
	draftStore.store.draftReady = users.length === draftStore.store.numberOfPlayers;
}

/**
 * Presence frame: the live web sockets (watchers), display only — never a
 * membership signal. A Discord-only player has membership and no watcher here.
 */
export function applyPresence(users: PresenceUser[]) {
	draftStore.store.presenceUsers = users;
	draftStore.store.watchersCount = users.length;
}

/** Names for the draft's stored participants, so disconnected seats still render a name. */
export function applyNames(users: PresenceUser[]) {
	draftStore.store.participantNames = Object.fromEntries(users.map((u) => [u.id, u.name]));
	draftStore.store.participantUsers = Object.fromEntries(users.map((u) => [u.id, u]));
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
	return canDeclineWinston(draftStore.store);
}
