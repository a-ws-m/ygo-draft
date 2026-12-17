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
	/** Creator option: show every participant's deck on the results screen. */
	show_all_decks: boolean;
	/** Whether Rochester uses the deterministic fair seat/pack order. */
	fair_rochester_order: boolean;
	/** Rochester: picking a bundle makes the player sit out the next rotation. */
	bundle_skip_turn: boolean;
	/** Optional creator-supplied label, ≤60 chars. NULL when left blank. */
	name: string | null;
	/** Public cube this draft was launched from, if any. */
	source_cube_id: string | null;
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
	/** Attached to the pool row at this index (never dealt). */
	bundle_parent_index: number | null;
	/** Part of every player's deck (never dealt). */
	is_free: boolean;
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
	/** Show every participant's deck on the results screen. Defaults to false. */
	show_all_decks?: boolean;
	/** Balance early and late pack visits across seats in Rochester. Defaults to false. */
	fair_rochester_order?: boolean;
	/** Rochester: picking a bundle makes the player sit out the next rotation. */
	bundle_skip_turn?: boolean;
	/** Optional label (trimmed, ≤60 chars server-side); empty/absent → NULL. */
	name?: string;
	/** Public cube this draft launches from, if any. Validated on create. */
	source_cube_id?: string;
}

export interface CubeInput {
	card_id: number;
	index: number;
	custom_rarity?: string | null;
	/** This row is attached to the pool row at this index (never dealt). */
	bundle_parent_index?: number | null;
	/** This row is in every player's deck (never dealt). */
	is_free?: boolean;
}

export interface CreateDraftRequest {
	draft: DraftInput;
	cubes: CubeInput[];
	/** Advertise the draft in the project's Discord #lfg channel (needs a linked account). */
	advertise?: boolean;
}

export interface GetDraftResponse {
	draft: DraftRow;
	cubes: CubeRow[];
}

/** One row of `GET /api/drafts?mine=1` — the caller's own drafts, newest first. */
export interface MyDraftRow {
	id: string;
	name: string | null;
	status: string | null;
	draft_method: string | null;
	created_at: number; // unix seconds
	finished_at: number | null; // unix seconds, NULL while running
	source_cube_id: string | null;
	source_cube_name: string | null;
	participant_count: number;
	participants: { id: string; name: string }[];
}

export interface ListMyDraftsResponse {
	drafts: MyDraftRow[];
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
	pfp_card_id?: number | null;
	pfp_crop?: ProfileCrop | null;
}

/** `PATCH /api/profile` response: the caller's updated profile row. */
export interface ProfileResponse {
	id: string;
	name: string;
	email: string;
	pfp_card_id: number | null;
	pfp_crop: ProfileCrop | null;
}

/**
 * One row of `GET /api/cards/search?q=` (≤20). `api_data` is the same projection
 * `/api/cards` returns, so the dropdown can show a card's details without a
 * second request.
 */
export interface CardSearchResult {
	id: number;
	name: string;
	type: string;
	api_data: unknown;
}

/** A search row after `formatCardsFromDatabase` — what `CardSearchDropdown` renders. */
export interface CardSearchCard {
	id: number;
	name: string;
	type: string;
	smallImageUrl: string;
	apiData: {
		type: string;
		desc: string;
		atk?: number;
		def?: number;
		level?: number;
		race: string;
		attribute?: string;
		archetype?: string;
		rarity?: string;
	};
	custom_rarity?: string | null;
}

// ── Public cube library (F5-3) ───────────────────────────────────────────────

export type CubeVisibility = 'public' | 'unlisted';
export type CubeStatus = 'published' | 'removed';
export type CubeSort = 'upvotes' | 'uses' | 'recent';
export type CubeWindow = 'all' | '7d' | '30d';

/**
 * `POST /api/cubes` body. `visibility` defaults to `unlisted`; `cards` is the
 * draft cube shape. Set `allowDuplicate: true` to publish despite an identical
 * public cube (otherwise the server answers `409` with `existingCube`).
 */
export interface CreateCubeRequest {
	name: string;
	description?: string;
	visibility?: CubeVisibility;
	cards: CubeInput[];
	allowDuplicate?: boolean;
}

/** `PATCH /api/cubes/:id` body — send only the fields being changed. */
export interface CubePatch {
	name?: string;
	description?: string;
	visibility?: CubeVisibility;
	/** Replace the card list (re-validated + re-hashed like publish). */
	cards?: CubeInput[];
	allowDuplicate?: boolean;
}

/** `409` body from publish / card-list update when an identical cube exists. */
export interface DuplicateCubeResponse {
	error: string;
	existingCube: { id: string; name: string };
}

/** A cube in `GET /api/cubes` (no card blob) — counts are windowed per the request. */
export interface PublicCubeRow {
	id: string;
	name: string;
	description: string;
	author_id: string | null;
	author_name: string | null;
	visibility: string;
	status: string;
	card_count: number | null;
	is_featured: boolean;
	created_at: number;
	updated_at: number;
	upvotes: number;
	uses: number;
}

/** A cube in `GET /api/cubes/:id` — includes the card blob and all-time counts. */
export interface PublicCubeDetail extends PublicCubeRow {
	cards: CubeInput[];
	has_upvoted: boolean;
	has_favourited: boolean;
}

export interface CubeListResponse {
	cubes: PublicCubeRow[];
}

/**
 * Cubes per `GET /api/cubes` page, and the size of the SSR list on `/cubes`.
 * Bounds the page's HTML for crawlers; further pages load on demand.
 */
export const CUBE_PAGE_SIZE = 60;

/** Query params for `GET /api/cubes`. All optional; the server whitelists + validates. */
export interface ListCubesParams {
	sort?: CubeSort;
	window?: CubeWindow;
	q?: string;
	/** Cubes containing **all** of these card ids. */
	cards?: number[];
	archetype?: string;
	card_id_min?: number;
	card_id_max?: number;
	tcg_date_min?: string;
	tcg_date_max?: string;
	/** Page size (server default/clamp: 1..200). */
	limit?: number;
	/** Rows to skip, for "load more". */
	offset?: number;
	/** Session only: the caller's favourited cubes. */
	favourites?: boolean;
	/** Session only: the caller's own cubes (incl. unlisted / removed). */
	mine?: boolean;
}

export interface CubeDetailResponse {
	cube: PublicCubeDetail;
}

export interface UpvoteResponse {
	upvoted: boolean;
	count: number;
}

/** `POST /api/cubes/:id/favourite` response — private, so no count. */
export interface FavouriteResponse {
	favourited: boolean;
}
