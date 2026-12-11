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
	number_of_piles: number | null;
	pack_size: number | null;
	drafted_deck_size: number | null;
	picks_per_pack: number | null;
}

export interface CubeRow {
	id: number;
	draft_id: string | null;
	card_id: number | null;
	index: number | null;
	owner: string | null;
	/** Legacy Supabase column, no longer stored; kept optional for older readers. */
	pile?: number | null;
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

/**
 * Profile-picture crop. `x` / `y` are CSS `background-position` percentages
 * (the image point centred in the circular crop), `scale` is a zoom multiplier.
 * The server stores exactly this shape under `pfp_crop` (`zoom` is only an
 * accepted input alias). See `components/Avatar.svelte` for the render mapping.
 */
export interface ProfileCrop {
	x: number;
	y: number;
	scale: number;
}

/** Partial `PATCH /api/profile` body — send only the fields being changed. `null` clears. */
export interface ProfilePatch {
	name?: string;
	handle?: string | null;
	pfp_card_id?: number | null;
	pfp_crop?: ProfileCrop | null;
}

/** `PATCH /api/profile` response: the caller's updated profile row. */
export interface ProfileResponse {
	id: string;
	name: string;
	email: string;
	handle: string | null;
	pfp_card_id: number | null;
	pfp_crop: ProfileCrop | null;
}

/** One row of `GET /api/cards/search?q=` (≤20). */
export interface CardSearchResult {
	id: number;
	name: string;
	type: string;
}
