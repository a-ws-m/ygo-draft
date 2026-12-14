/**
 * Web Push sender (VAPID + RFC 8291).
 *
 * `@block65/webcrypto-web-push` does the crypto: WebCrypto + `fetch`, stateless,
 * no Node built-ins, so it runs on Cloudflare Workers. Plain `web-push` cannot —
 * it needs `createCipheriv`, which `nodejs_compat` does not polyfill.
 *
 * Reached from the `DraftRoom` Durable Object (a push that must never block or
 * fail a turn), so this module takes the environment as an argument or resolves
 * it from `cloudflare:workers` — never from `$env`/`$app`, which the Worker
 * build cannot resolve.
 *
 * Never throws, and never logs: an endpoint is a capability URL (anyone holding
 * it can push to that device), and a `fetch` failure's message can embed it.
 */

import {
	buildPushPayload,
	type PushMessage,
	type PushSubscription
} from '@block65/webcrypto-web-push';

/** A stored `push_subscriptions` row, narrowed to what the sender needs. */
export interface PushSubscriptionRow {
	/** Row id; the caller uses it to prune a dead subscription. */
	id: number;
	endpoint: string;
	p256dh: string;
	auth: string;
	/** Browser-supplied expiry, or null when it sent none. */
	expirationTime: Date | null;
}

/** The notification the service worker renders (`static/sw.js` payload contract). */
export interface PushNotice {
	title: string;
	body: string;
	/** Where a click navigates. */
	url: string;
	/**
	 * Display-dedupe key: the service worker replaces a pending notice carrying the
	 * same tag. Payload-only — deliberately **not** the push `Topic` header, which
	 * RFC 8030 limits to 32 base64url characters (`draft-<uuid>` is 42) and which
	 * some push services answer with a 400 for the whole request.
	 */
	tag: string;
}

export type PushResult =
	| { ok: true; status: number }
	/** 404/410 — the subscription is dead; the caller deletes the row. */
	| { ok: false; reason: 'dead'; status: number }
	/** 429 — the push service is throttling us (`Retry-After`). */
	| { ok: false; reason: 'rate-limited'; status: number; retryAfterMs: number }
	/** Payload over the RFC 8291 plaintext budget (3,993 bytes). */
	| { ok: false; reason: 'too-large'; bytes: number }
	/** No VAPID config in the environment (local dev, tests, before key setup). */
	| { ok: false; reason: 'no-vapid' }
	/** Anything else: 4xx/5xx, network error, build failure. */
	| { ok: false; reason: 'error'; status?: number };

/** RFC 8291's maximum unpadded plaintext (`recordSize - header - padding/tag`). */
export const MAX_PLAINTEXT_BYTES = 3993;

/** TTL for turn notices: an hour. A stale "your turn" after that is useless. */
export const DEFAULT_TTL_SECONDS = 60 * 60;

export interface VapidConfig {
	/** JWT `sub`; must be a `mailto:` address (a localhost URI is rejected by Safari). */
	subject: string;
	publicKey: string;
	privateKey: string;
}

/**
 * Read `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` out of an
 * environment-shaped object. Returns null unless all three are set — the
 * committed placeholder public key (a real keypair is generated per deployment
 * and never committed) disables pushing rather than failing later.
 */
export function vapidFromEnv(raw: Record<string, unknown> | undefined): VapidConfig | null {
	if (!raw) return null;
	const str = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string).trim() : '');
	const publicKey = str('VAPID_PUBLIC_KEY');
	const privateKey = str('VAPID_PRIVATE_KEY');
	const subject = str('VAPID_SUBJECT');
	if (!publicKey || publicKey.startsWith('REPLACE_') || !privateKey || !subject) return null;
	return { subject, publicKey, privateKey };
}

/**
 * VAPID config from the Worker env (falls back to `process.env` in Node, i.e.
 * the test run and key-generation scripts). Null outside a Worker with no env.
 */
export async function resolveVapid(): Promise<VapidConfig | null> {
	try {
		const { env } = await import(/* @vite-ignore */ 'cloudflare:workers');
		return vapidFromEnv(env as unknown as Record<string, unknown>);
	} catch {
		return vapidFromEnv(
			typeof process !== 'undefined' ? (process.env as Record<string, unknown>) : undefined
		);
	}
}

/** `Retry-After` is seconds or an HTTP date; anything else means "retry later". */
function retryAfterMs(header: string | null): number {
	if (!header) return 60_000;
	const seconds = Number(header);
	if (Number.isFinite(seconds) && seconds >= 0) return Math.max(0, seconds) * 1000;
	const at = Date.parse(header);
	if (!Number.isNaN(at)) return Math.max(0, at - Date.now());
	return 60_000;
}

/**
 * Send one push notification. Returns a typed outcome and never throws.
 *
 * `vapid` is injected rather than resolved on every send so the caller can read
 * the config once (the DO has `this.env` in hand); omit it to resolve from the
 * environment.
 */
export async function sendPush(
	subscription: PushSubscriptionRow,
	notice: PushNotice,
	vapid?: VapidConfig | null
): Promise<PushResult> {
	const data = {
		title: notice.title,
		body: notice.body,
		url: notice.url,
		tag: notice.tag
	};
	const bytes = new TextEncoder().encode(JSON.stringify(data)).byteLength;
	if (bytes > MAX_PLAINTEXT_BYTES) return { ok: false, reason: 'too-large', bytes };

	const keys = vapid === undefined ? await resolveVapid() : vapid;
	if (!keys) return { ok: false, reason: 'no-vapid' };

	const target: PushSubscription = {
		endpoint: subscription.endpoint,
		expirationTime: subscription.expirationTime?.getTime() ?? null,
		keys: { auth: subscription.auth, p256dh: subscription.p256dh }
	};
	const message: PushMessage = {
		data,
		// No `topic`: see `PushNotice.tag` — the Topic header's 32-character limit
		// rejects a per-draft tag outright.
		options: { ttl: DEFAULT_TTL_SECONDS }
	};

	try {
		const payload = await buildPushPayload(message, target, keys);
		const response = await fetch(subscription.endpoint, {
			method: payload.method,
			headers: payload.headers,
			body: payload.body
		});

		if (response.ok) return { ok: true, status: response.status };
		if (response.status === 404 || response.status === 410) {
			return { ok: false, reason: 'dead', status: response.status };
		}
		if (response.status === 429) {
			return {
				ok: false,
				reason: 'rate-limited',
				status: response.status,
				retryAfterMs: retryAfterMs(response.headers.get('retry-after'))
			};
		}
		return { ok: false, reason: 'error', status: response.status };
	} catch {
		// Network failure, malformed endpoint, crypto failure — none may propagate.
		return { ok: false, reason: 'error' };
	}
}
