import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	MAX_PLAINTEXT_BYTES,
	sendPush,
	vapidFromEnv,
	type PushNotice,
	type PushSubscriptionRow,
	type VapidConfig
} from './push.ts';

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

/** A real P-256 VAPID pair in the format `web-push generate-vapid-keys` emits. */
async function vapid(): Promise<VapidConfig> {
	const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
		'sign',
		'verify'
	])) as CryptoKeyPair;
	const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
	const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
	return {
		subject: 'mailto:test@example.com',
		publicKey: b64url(new Uint8Array(raw)),
		privateKey: jwk.d as string
	};
}

/** A real ECDH P-256 subscription, as a browser's `toJSON()` supplies it. */
async function subscription(): Promise<PushSubscriptionRow> {
	const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
		'deriveBits'
	])) as CryptoKeyPair;
	const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
	return {
		id: 1,
		endpoint: 'https://push.example/abc123',
		p256dh: b64url(new Uint8Array(raw)),
		auth: b64url(crypto.getRandomValues(new Uint8Array(16))),
		expirationTime: null
	};
}

const NOTICE: PushNotice = {
	title: 'Your turn',
	body: 'Cube draft is waiting for your pick.',
	url: '/draft?id=abc',
	tag: 'draft-abc'
};

function mockFetch(response: () => Response) {
	const fn = vi.fn(async () => response());
	vi.stubGlobal('fetch', fn);
	return fn;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('sendPush', () => {
	it('sends an RFC 8291 payload with a VAPID Authorization header', async () => {
		const fetchMock = mockFetch(() => new Response(null, { status: 201 }));
		const result = await sendPush(await subscription(), NOTICE, await vapid());

		expect(result).toEqual({ ok: true, status: 201 });
		expect(fetchMock).toHaveBeenCalledTimes(1);

		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('https://push.example/abc123');
		expect(init.method).toBe('post');
		const headers = init.headers as Record<string, string>;
		expect(headers.authorization).toMatch(/^vapid t=.+, k=/);
		expect(headers['content-encoding']).toBe('aes128gcm');
		expect(headers.ttl).toBeDefined();
		expect(init.body).toBeInstanceOf(Uint8Array);
	});

	it('never emits a Topic header, even for a 42-char per-draft tag', async () => {
		const fetchMock = mockFetch(() => new Response(null, { status: 201 }));
		// A real draft tag is `draft-<uuid>`, over RFC 8030's 32-character Topic limit —
		// sending it as `Topic` makes some push services reject the whole request.
		const tag = `draft-${crypto.randomUUID()}`;
		expect(tag.length).toBeGreaterThan(32);

		expect((await sendPush(await subscription(), { ...NOTICE, tag }, await vapid())).ok).toBe(true);

		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		const headers = init.headers as Record<string, string>;
		expect(Object.keys(headers).map((key) => key.toLowerCase())).not.toContain('topic');
	});

	it.each([404, 410])('reports %i as a dead subscription', async (status) => {
		mockFetch(() => new Response(null, { status }));
		const result = await sendPush(await subscription(), NOTICE, await vapid());
		expect(result).toEqual({ ok: false, reason: 'dead', status });
	});

	it('honours Retry-After seconds on 429', async () => {
		mockFetch(() => new Response(null, { status: 429, headers: { 'retry-after': '30' } }));
		const result = await sendPush(await subscription(), NOTICE, await vapid());
		expect(result).toMatchObject({ ok: false, reason: 'rate-limited', retryAfterMs: 30_000 });
	});

	it('honours an HTTP-date Retry-After on 429', async () => {
		const at = new Date(Date.now() + 60_000);
		mockFetch(
			() => new Response(null, { status: 429, headers: { 'retry-after': at.toUTCString() } })
		);
		const result = await sendPush(await subscription(), NOTICE, await vapid());
		expect(result.ok).toBe(false);
		if (!result.ok && result.reason === 'rate-limited') {
			expect(result.retryAfterMs).toBeGreaterThan(50_000);
			expect(result.retryAfterMs).toBeLessThanOrEqual(60_000);
		}
	});

	it('reports any other status as an error, without throwing', async () => {
		mockFetch(() => new Response(null, { status: 500 }));
		expect(await sendPush(await subscription(), NOTICE, await vapid())).toEqual({
			ok: false,
			reason: 'error',
			status: 500
		});
	});

	it('never throws on a network failure', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new Error('boom https://push.example/abc123');
			})
		);
		expect(await sendPush(await subscription(), NOTICE, await vapid())).toEqual({
			ok: false,
			reason: 'error'
		});
	});

	it('skips the network entirely without VAPID config', async () => {
		const fetchMock = mockFetch(() => new Response(null, { status: 201 }));
		expect(await sendPush(await subscription(), NOTICE, null)).toEqual({
			ok: false,
			reason: 'no-vapid'
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('rejects a payload over the RFC 8291 plaintext budget', async () => {
		const fetchMock = mockFetch(() => new Response(null, { status: 201 }));
		const result = await sendPush(
			await subscription(),
			{ ...NOTICE, body: 'x'.repeat(MAX_PLAINTEXT_BYTES) },
			await vapid()
		);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toBe('too-large');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('vapidFromEnv', () => {
	const full = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:a@b' };

	it('reads the three values', () => {
		expect(vapidFromEnv(full)).toEqual({
			publicKey: 'pub',
			privateKey: 'priv',
			subject: 'mailto:a@b'
		});
	});

	it('treats the committed placeholder and partial config as unset', () => {
		expect(vapidFromEnv({ ...full, VAPID_PUBLIC_KEY: 'REPLACE_WITH_VAPID_PUBLIC_KEY' })).toBeNull();
		expect(vapidFromEnv({ ...full, VAPID_PRIVATE_KEY: '' })).toBeNull();
		expect(vapidFromEnv({ ...full, VAPID_SUBJECT: undefined })).toBeNull();
		expect(vapidFromEnv(undefined)).toBeNull();
	});
});
