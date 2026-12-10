/**
 * Wire types for the `/api` boundary. Field names mirror the old Supabase row
 * shape (snake_case) so the eventual client flip stays a thin mapping.
 */

export interface DraftRow {
	id: string;
	created_at: number; // unix seconds
	created_by: string | null;
	participants: string[] | null;
	status: string | null;
	draft_method: string | null;
	pool_size: number | null;
	number_of_players: number | null;
	connected_users: number | null;
	number_of_piles: number | null;
	pack_size: number | null;
	drafted_deck_size: number | null;
	picks_per_pack: number | null;
	current_player: number | null;
}

export interface CubeRow {
	id: number;
	draft_id: string | null;
	card_id: number | null;
	index: number | null;
	owner: string | null;
	pile: number | null;
	picked: boolean | null;
	custom_rarity: string | null;
}

export interface CardRow {
	id: number;
	name: string;
	type: string;
	api_data: unknown;
}

/** Creator-supplied half of `POST /api/drafts`; server fills id/created_by/status. */
export interface DraftInput {
	draft_method: string;
	pool_size: number;
	number_of_players: number;
	number_of_piles?: number;
	pack_size?: number;
	drafted_deck_size?: number | null;
	picks_per_pack?: number | null;
	participants?: string[];
	status?: string;
	connected_users?: number;
}

export interface CubeInput {
	card_id: number;
	index: number;
	custom_rarity?: string | null;
}

export interface CreateDraftRequest {
	draft: DraftInput;
	cubes: CubeInput[];
}

export interface GetDraftResponse {
	draft: DraftRow;
	cubes: CubeRow[];
}

export interface GetCardsResponse {
	cards: CardRow[];
}
