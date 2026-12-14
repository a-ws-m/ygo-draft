/**
 * Shape check for a `PushSubscription.toJSON()` body, shared by the subscribe
 * and resubscribe routes. Push endpoints are always `https:` (RFC 8030 §2) and
 * the two keys are the base64url values the browser supplies — this is a
 * pre-check, not crypto validation; a bad key simply fails at send time.
 */
export interface ParsedSubscription {
	endpoint: string;
	p256dh: string;
	auth: string;
	expirationTime: Date | null;
}

/** An `https:` URL string, or null. */
export function asHttpsUrl(value: unknown): string | null {
	const raw = typeof value === 'string' ? value.trim() : '';
	if (!raw) return null;
	try {
		return new URL(raw).protocol === 'https:' ? raw : null;
	} catch {
		return null;
	}
}

/**
 * Sanity caps, so a rogue client cannot stuff the row (or the push request) with
 * junk: a push endpoint is far under 2 KB in practice, and the two keys are a
 * 65-byte EC point (88 base64url chars) and a 16-byte secret (22 chars).
 */
const MAX_ENDPOINT_LENGTH = 2048;
const MAX_KEY_LENGTH = 256;

export function parseSubscription(body: unknown): ParsedSubscription | null {
	if (!body || typeof body !== 'object') return null;
	const raw = body as {
		endpoint?: unknown;
		keys?: { p256dh?: unknown; auth?: unknown };
		expirationTime?: unknown;
	};

	const endpoint = asHttpsUrl(raw.endpoint);
	if (!endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) return null;

	const p256dh = typeof raw.keys?.p256dh === 'string' ? raw.keys.p256dh.trim() : '';
	const auth = typeof raw.keys?.auth === 'string' ? raw.keys.auth.trim() : '';
	if (!p256dh || !auth) return null;
	if (p256dh.length > MAX_KEY_LENGTH || auth.length > MAX_KEY_LENGTH) return null;

	// The browser may omit it or send null; a number is epoch ms.
	let expirationTime: Date | null = null;
	if (typeof raw.expirationTime === 'number' && Number.isFinite(raw.expirationTime)) {
		expirationTime = new Date(raw.expirationTime);
	}

	return { endpoint, p256dh, auth, expirationTime };
}
