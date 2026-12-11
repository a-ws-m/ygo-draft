/**
 * Typed client for the `/api` boundary. This is the single seam the app will call
 * after the Supabase→D1 flip; it mirrors the old call sites' shapes (see `./types`).
 */
import type {
	CardRow,
	CardSearchResult,
	CubeInput,
	DraftInput,
	DraftRow,
	GetDraftResponse,
	ProfilePatch,
	ProfileResponse
} from './types';

export * from './types';

/** Thrown for non-2xx responses; `status` carries the HTTP code (401/403/404/...). */
export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number
	) {
		super(message);
		this.name = 'ApiError';
	}
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, {
		...init,
		headers: { 'content-type': 'application/json', ...init?.headers }
	});
	if (!res.ok) {
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		throw new ApiError(body.error ?? res.statusText, res.status);
	}
	return (await res.json()) as T;
}

export async function createDraft(draft: DraftInput, cubes: CubeInput[]): Promise<string> {
	const { id } = await request<{ id: string }>('/api/drafts', {
		method: 'POST',
		body: JSON.stringify({ draft, cubes })
	});
	return id;
}

export async function getDraft(id: string): Promise<GetDraftResponse> {
	return request<GetDraftResponse>(`/api/drafts/${id}`);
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

/** Patch the caller's own profile (name/handle/avatar). `null` clears a field. */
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
