/**
 * Client-side realtime types for the `DraftRoom` Durable Object protocol
 * (mirrors `worker/draft-engine.ts` + `worker/draft-room.ts`). The DO is the
 * single source of truth: clients render from `state` and treat `event` as
 * informational only.
 */

/** One card as broadcast by the DO: the engine's `index` plus projected card fields. */
export type DraftCard = { index: number; [key: string]: unknown };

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
	deck: DraftCard[];
	piles: DraftCard[][];
	currentPileIndex: number;
	lastAcceptedPile: number | null;
	rounds: DraftCard[][][];
	currentRound: number;
	currentPackIndex: Record<number, number>;
	selectedPlayers: number[];
	grid: (DraftCard | null)[][];
	completedPlayers: number[];
	draftedDecks: DraftCard[][];
}

/** Action a client sends back to the DO (`{ type: 'action', ... }`). */
export interface DraftAction {
	action: 'pick' | 'decline' | 'grid-select';
	cardIndex?: number;
	selectionType?: 'row' | 'column';
	index?: number;
}

/** Messages the DO sends to a socket. */
export type DraftRealtimeMessage =
	| { type: 'presence'; users: string[] }
	| { type: 'state'; state: DraftState | null }
	| { type: 'event'; event: string; payload: Record<string, unknown> }
	| { type: 'error'; message: string };
