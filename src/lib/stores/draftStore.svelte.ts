import type { DraftCard, PresenceUser } from '#lib/types.ts';
import { currentPackFor } from '../../../worker/draft-engine.ts';

// Create a store object instead of individual exported states. The DO broadcast
// `state` is projected into these fields so the existing views read unchanged.
export const store = $state({
	draftId: '',
	rosterUsers: [] as PresenceUser[], // Waiting-room roster: D1 participants ∪ sockets (membership)
	presenceUsers: [] as PresenceUser[], // Live sockets, display only (who is online now)
	watchersCount: 0, // Live web sockets, display only — never a membership signal
	participantNames: {} as Record<string, string>, // Stored-participant names (incl. disconnected seats)
	participantUsers: {} as Record<string, PresenceUser>, // Stored-participant profiles (incl. avatars)
	currentPileIndex: 0,
	draftReady: false,
	participants: [] as string[],
	draftStarted: false,
	piles: [] as DraftCard[][],
	pileSizes: [] as number[],
	deck: [] as DraftCard[],
	deckSize: 0,
	canDecline: false,
	draftedDeck: [] as DraftCard[],
	draftedDecks: [] as DraftCard[][], // Every player's picks (index-aligned to participants)
	currentPlayer: 0,
	userId: '',
	draftMethod: '' as '' | 'winston' | 'rochester' | 'grid' | 'asynchronous',
	numberOfPlayers: 0,
	numberOfPiles: 3, // Default to 3
	packSize: 15, // Default to 15
	allFinished: false,
	lastAcceptedPile: null as number | null,
	playerFinished: false, // Derived per-player completion (rochester/grid)
	draftedDeckSize: 0, // Add this field to track target deck size per player

	// Grid draft specific fields
	grid: [] as (DraftCard | null)[][], // Grid for the grid draft method
	completedPlayers: [] as number[], // Track players who have completed their drafts

	// Rochester draft specific fields
	rounds: [] as DraftCard[][][], // Array of rounds, each containing packs
	currentRound: 0, // Current draft round
	currentPackIndex: {} as Record<number, number>, // Map of player index to their current pack index
	selectedPlayers: [] as number[], // Players who have made selections for the current turn
	skippingPlayers: [] as number[], // Players sitting out this Rochester rotation
	hasSelected: false // Whether this player has selected a card this turn
});

// Initialize the draft store with data
export function initializeDraft(data: any) {
	// Set basic draft properties
	store.draftId = data.id;
	store.draftMethod = data.draftMethod;
	store.numberOfPlayers = data.numberOfPlayers;
	store.numberOfPiles = data.numberOfPiles || 3;
	store.packSize = data.packSize || 15;

	// Set optional properties if provided
	if (data.participants) store.participants = data.participants;
	if (data.draftReady !== undefined) store.draftReady = data.draftReady;
	if (data.draftStarted !== undefined) store.draftStarted = data.draftStarted;
	if (data.currentPlayer !== undefined) store.currentPlayer = data.currentPlayer;
	if (data.piles) store.piles = data.piles;
	if (data.deck) store.deck = data.deck;
	if (data.draftedDeck) store.draftedDeck = data.draftedDeck;
	if (data.allFinished !== undefined) store.allFinished = data.allFinished;
	if (data.playerFinished !== undefined) store.playerFinished = data.playerFinished;
	if (data.draftedDeckSize) store.draftedDeckSize = data.draftedDeckSize;

	// Rochester specific fields
	if (data.rounds) store.rounds = data.rounds;
	if (data.currentRound !== undefined) store.currentRound = data.currentRound;
	if (data.currentPackIndex) store.currentPackIndex = data.currentPackIndex;

	return store;
}

// Reset all fields to default values
export function resetDraftStore() {
	// Reset all store properties
	store.draftId = '';
	store.rosterUsers = [];
	store.presenceUsers = [];
	store.watchersCount = 0;
	store.participantNames = {};
	store.participantUsers = {};
	store.currentPileIndex = 0;
	store.draftReady = false;
	store.participants = [];
	store.draftStarted = false;
	store.piles = [];
	store.pileSizes = [];
	store.deck = [];
	store.deckSize = 0;
	store.canDecline = false;
	store.draftedDeck = [];
	store.draftedDecks = [];
	store.currentPlayer = 0;
	store.draftMethod = '';
	store.numberOfPlayers = 0;
	store.numberOfPiles = 3;
	store.packSize = 15;
	store.allFinished = false;
	store.lastAcceptedPile = null;
	store.playerFinished = false;
	store.rounds = [];
	store.currentRound = 0;
	store.currentPackIndex = {};
	store.selectedPlayers = [];
	store.skippingPlayers = [];
	store.hasSelected = false;
	store.draftedDeckSize = 0;

	// Grid draft specific properties
	store.grid = [];
	store.completedPlayers = [];

	// Keep userId as it's related to the logged-in user, not the draft
	// store.userId = '';
}

// Get the current pack for a player in Rochester draft
export function getCurrentPack(playerIndex: number) {
	return currentPackFor(store, playerIndex);
}

/** A player's display name from stored participants, live presence, then a short id. */
export function playerName(id: string): string {
	return (
		store.participantNames[id] || store.rosterUsers.find((u) => u.id === id)?.name || id.slice(0, 8)
	);
}

/** A player's display profile (name + avatar), from the freshest frame that named them. */
export function userProfile(id: string): PresenceUser | undefined {
	return (
		store.participantUsers[id] ??
		store.presenceUsers.find((u) => u.id === id) ??
		store.rosterUsers.find((u) => u.id === id)
	);
}
