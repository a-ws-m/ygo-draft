/**
 * Typed client for the friends + presence API (F5-5). Mirrors the `request()`
 * style in `./index.ts` rather than editing that shared module.
 */
import { ApiError } from '#lib/api/index.ts';

/** The other party in a friendship, as the API returns them. */
export type FriendSummary = {
	id: string;
	name: string | null;
	handle: string | null;
};

/** An accepted friend, plus whether their heartbeat is within the 120 s window. */
export type Friend = FriendSummary & { online: boolean };

/** `GET /api/friends` — accepted friends, pending incoming, pending outgoing. */
export type FriendsResponse = {
	friends: Friend[];
	incoming: FriendSummary[];
	outgoing: FriendSummary[];
};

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

/** The caller's friends + pending requests. Verified accounts only (`403` otherwise). */
export async function getFriends(): Promise<FriendsResponse> {
	return request<FriendsResponse>('/api/friends');
}

/**
 * Send a `pending` request to the account owning `handle`. Throws `ApiError`
 * (`400` self/blank, `404` unknown handle, `409` pair exists, `403` unverified).
 */
export async function sendFriendRequest(handle: string): Promise<void> {
	await request<{ ok: boolean }>('/api/friends', {
		method: 'POST',
		body: JSON.stringify({ handle })
	});
}

/** Accept or decline a pending incoming request, by the requester's user id. */
export async function respondToFriend(requesterId: string, accept: boolean): Promise<void> {
	await request<{ ok: boolean; accepted: boolean }>(
		`/api/friends/${encodeURIComponent(requesterId)}/respond`,
		{ method: 'POST', body: JSON.stringify({ accept }) }
	);
}

/** Presence heartbeat — one idempotent upsert of the caller's `last_seen_at`. */
export async function heartbeat(): Promise<void> {
	await request<{ ok: boolean }>('/api/presence', { method: 'POST' });
}
