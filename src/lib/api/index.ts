/**
 * Typed client for the `/api` boundary. This is the single seam the app will call
 * after the Supabase→D1 flip; it mirrors the old call sites' shapes (see `./types`).
 */
import type {
	CardRow,
	CardSearchResult,
	CubeDetailResponse,
	CubeInput,
	CubeListResponse,
	CubePatch,
	CreateCubeRequest,
	DuplicateCubeResponse,
	DraftInput,
	DraftRow,
	FavouriteResponse,
	GetDraftResponse,
	ListCubesParams,
	ListMyDraftsResponse,
	MyDraftRow,
	ProfilePatch,
	ProfileResponse,
	PublicCubeDetail,
	PublicCubeRow,
	UpvoteResponse
} from './types';

export * from './types';

/**
 * Thrown for non-2xx responses; `status` carries the HTTP code (401/403/404/...).
 * `body` is the parsed error JSON when the server sent one (e.g. `existingCube`).
 */
export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly body?: unknown
	) {
		super(message);
		this.name = 'ApiError';
	}
}

/**
 * `409` from publish / card-list update when an identical public cube already
 * exists. Carries `existingCube` so the UI can link to it (warn-and-allow).
 */
export class DuplicateCubeError extends ApiError {
	constructor(
		message: string,
		readonly existingCube: { id: string; name: string }
	) {
		super(message, 409);
		this.name = 'DuplicateCubeError';
	}
}

/** `403` when the caller is not a verified (non-anonymous, email-verified) account. */
export class NotVerifiedError extends ApiError {
	constructor(message: string) {
		super(message, 403);
		this.name = 'NotVerifiedError';
	}
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, {
		...init,
		headers: { 'content-type': 'application/json', ...init?.headers }
	});
	if (!res.ok) {
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		throw new ApiError(body.error ?? res.statusText, res.status, body);
	}
	return (await res.json()) as T;
}

function isDuplicateBody(body: unknown): body is DuplicateCubeResponse {
	return !!body && typeof body === 'object' && 'existingCube' in body;
}

/** Map a cube-write failure to the typed error the UI reacts to. Always throws. */
function throwCubeError(error: unknown): never {
	if (error instanceof ApiError) {
		if (error.status === 409 && isDuplicateBody(error.body))
			throw new DuplicateCubeError(error.message, error.body.existingCube);
		if (error.status === 403) throw new NotVerifiedError(error.message);
	}
	throw error;
}

export async function createDraft(
	draft: DraftInput,
	cubes: CubeInput[],
	advertise?: boolean
): Promise<string> {
	const { id } = await request<{ id: string }>('/api/drafts', {
		method: 'POST',
		body: JSON.stringify({ draft, cubes, advertise })
	});
	return id;
}

export async function getDraft(id: string): Promise<GetDraftResponse> {
	return request<GetDraftResponse>(`/api/drafts/${id}`);
}

/** The caller's own drafts (`GET /api/drafts?mine=1`), newest first. Session required. */
export async function listMyDrafts(): Promise<MyDraftRow[]> {
	const { drafts } = await request<ListMyDraftsResponse>('/api/drafts?mine=1');
	return drafts;
}

export async function startDraft(id: string): Promise<DraftRow> {
	const { draft } = await request<{ draft: DraftRow }>(`/api/drafts/${id}/start`, {
		method: 'POST'
	});
	return draft;
}

export async function joinDraft(id: string): Promise<DraftRow> {
	const { draft } = await request<{ draft: DraftRow }>(`/api/drafts/${id}/join`, {
		method: 'POST'
	});
	return draft;
}

export async function pickCard(id: string, index: number): Promise<void> {
	await request<{ ok: boolean }>(`/api/drafts/${id}/pick`, {
		method: 'POST',
		body: JSON.stringify({ index })
	});
}

/** `/api/cards` rejects >500 ids, so a cube fetch is split into ≤500-id GETs. */
const CARD_ID_CHUNK = 500;
const CARD_FETCH_CONCURRENCY = 4;

export async function getCards(ids: number[]): Promise<CardRow[]> {
	if (ids.length === 0) return [];
	const parts: number[][] = [];
	for (let i = 0; i < ids.length; i += CARD_ID_CHUNK) parts.push(ids.slice(i, i + CARD_ID_CHUNK));

	const cards: CardRow[] = [];
	for (let i = 0; i < parts.length; i += CARD_FETCH_CONCURRENCY) {
		const batch = await Promise.all(
			parts
				.slice(i, i + CARD_FETCH_CONCURRENCY)
				.map((part) => request<{ cards: CardRow[] }>(`/api/cards?ids=${part.join(',')}`))
		);
		for (const { cards: rows } of batch) cards.push(...rows);
	}
	return cards;
}

/** Patch the caller's own profile (name/avatar). `null` clears a field. */
export async function patchProfile(payload: ProfilePatch): Promise<ProfileResponse> {
	return request<ProfileResponse>('/api/profile', {
		method: 'PATCH',
		body: JSON.stringify(payload)
	});
}

/** Public card-name search for the avatar picker (`≤20` results). */
export async function searchCards(q: string): Promise<CardSearchResult[]> {
	const { cards } = await request<{ cards: CardSearchResult[] }>(
		`/api/cards/search?q=${encodeURIComponent(q)}`
	);
	return cards;
}

// ── Public cube library (F5-3 / F5-7) ────────────────────────────────────────

/** Public cube list. Counts are windowed by `sort`/`window`; `mine`/`favourites` need a session. */
export async function listCubes(params: ListCubesParams = {}): Promise<PublicCubeRow[]> {
	const qs = new URLSearchParams();
	if (params.sort) qs.set('sort', params.sort);
	if (params.window) qs.set('window', params.window);
	if (params.q) qs.set('q', params.q);
	if (params.cards?.length) qs.set('cards', params.cards.join(','));
	if (params.archetype) qs.set('archetype', params.archetype);
	if (params.card_id_min !== undefined) qs.set('card_id_min', String(params.card_id_min));
	if (params.card_id_max !== undefined) qs.set('card_id_max', String(params.card_id_max));
	if (params.tcg_date_min) qs.set('tcg_date_min', params.tcg_date_min);
	if (params.tcg_date_max) qs.set('tcg_date_max', params.tcg_date_max);
	if (params.limit !== undefined) qs.set('limit', String(params.limit));
	if (params.offset) qs.set('offset', String(params.offset));
	if (params.favourites) qs.set('favourites', '1');
	if (params.mine) qs.set('mine', '1');
	const query = qs.toString();
	const { cubes } = await request<CubeListResponse>(`/api/cubes${query ? `?${query}` : ''}`);
	return cubes;
}

/** One cube with its card blob and the caller's upvote/favourite state. */
export async function getCube(id: string): Promise<PublicCubeDetail> {
	const { cube } = await request<CubeDetailResponse>(`/api/cubes/${id}`);
	return cube;
}

/** Publish a cube. Returns the new id; throws `DuplicateCubeError` on an identical public cube. */
export async function createCube(body: CreateCubeRequest): Promise<string> {
	try {
		const { id } = await request<{ id: string }>('/api/cubes', {
			method: 'POST',
			body: JSON.stringify(body)
		});
		return id;
	} catch (error) {
		throwCubeError(error);
	}
}

/** Author-only edit of a cube (name/description/visibility and/or the card list). */
export async function patchCube(id: string, patch: CubePatch): Promise<PublicCubeDetail> {
	try {
		const { cube } = await request<CubeDetailResponse>(`/api/cubes/${id}`, {
			method: 'PATCH',
			body: JSON.stringify(patch)
		});
		return cube;
	} catch (error) {
		throwCubeError(error);
	}
}

/** Author-only soft delete (`status='removed'`). */
export async function deleteCube(id: string): Promise<void> {
	await request<{ ok: boolean }>(`/api/cubes/${id}`, { method: 'DELETE' });
}

/** Toggle the caller's upvote (verified accounts only). Returns the new state + all-time count. */
export async function upvoteCube(id: string): Promise<UpvoteResponse> {
	try {
		return await request<UpvoteResponse>(`/api/cubes/${id}/upvote`, { method: 'POST' });
	} catch (error) {
		throwCubeError(error);
	}
}

/** Toggle the caller's favourite (any signed-in session, private — no count). */
export async function favouriteCube(id: string): Promise<FavouriteResponse> {
	try {
		return await request<FavouriteResponse>(`/api/cubes/${id}/favourite`, { method: 'POST' });
	} catch (error) {
		throwCubeError(error);
	}
}
