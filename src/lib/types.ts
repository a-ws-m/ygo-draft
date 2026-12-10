/**
 * Client-side realtime types for the `DraftRoom` Durable Object protocol
 * (mirrors `worker/draft-engine.ts` + `worker/draft-room.ts`). The DO is the
 * single source of truth: clients render from `state` and treat `event` as
 * informational only.
 */

/** A card reference on the wire: its D1 `id` + cube `index` (the engine's key). */
export type WireCard = { id: number; index: number };

/** One hydrated card as the views consume it (rebuilt from a `WireCard` + the card map). */
export type DraftCard = { index: number; id: number; [key: string]: unknown };

export interface DraftState {
	draftId: string;
	draftMethod: 'winston' | 'rochester' | 'grid';
	participants: string[];
	numberOfPlayers: number;
	numberOfPiles: number;
	packSize: number;
	draftedDeckSize: number;
	started: boolean;
	finished: boolean;
	currentPlayer: number;
	deck: WireCard[];
	piles: WireCard[][];
	currentPileIndex: number;
	lastAcceptedPile: number | null;
	rounds: WireCard[][][];
	currentRound: number;
	currentPackIndex: Record<number, number>;
	selectedPlayers: number[];
	grid: (WireCard | null)[][];
	completedPlayers: number[];
	draftedDecks: WireCard[][];
}

/** Action a client sends back to the DO (`{ type: 'action', ... }`). */
export interface DraftAction {
	action: 'pick' | 'decline' | 'grid-select';
	cardIndex?: number;
	selectionType?: 'row' | 'column';
	index?: number;
}

/** A connected user shown in the lobby presence list. */
export type PresenceUser = { id: string; name: string };

/** Messages the DO sends to a socket. */
export type DraftRealtimeMessage =
	| { type: 'presence'; users: PresenceUser[] }
	| { type: 'state'; state: DraftState | null }
	| { type: 'event'; event: string; payload: Record<string, unknown> }
	| { type: 'error'; message: string };
