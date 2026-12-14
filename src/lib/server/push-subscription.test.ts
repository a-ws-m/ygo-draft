import { describe, expect, it } from 'vitest';
import { parseSubscription } from './push-subscription.ts';

/** A realistic subscription body: a ~90-char endpoint and short base64url keys. */
const valid = {
	endpoint: 'https://push.example/abc123',
	keys: { p256dh: 'B'.repeat(88), auth: 'a'.repeat(22) },
	expirationTime: null
};

describe('parseSubscription', () => {
	it('accepts a normal browser subscription', () => {
		expect(parseSubscription(valid)).toEqual({
			endpoint: valid.endpoint,
			p256dh: valid.keys.p256dh,
			auth: valid.keys.auth,
			expirationTime: null
		});
	});

	it('rejects a non-https endpoint and an over-long endpoint', () => {
		expect(parseSubscription({ ...valid, endpoint: 'http://push.example/x' })).toBeNull();
		expect(
			parseSubscription({ ...valid, endpoint: `https://push.example/${'x'.repeat(2048)}` })
		).toBeNull();
	});

	it('rejects over-long keys, so a rogue client cannot stuff the row', () => {
		expect(
			parseSubscription({ ...valid, keys: { ...valid.keys, p256dh: 'B'.repeat(257) } })
		).toBeNull();
		expect(
			parseSubscription({ ...valid, keys: { ...valid.keys, auth: 'a'.repeat(257) } })
		).toBeNull();
	});

	it('rejects a body with no keys or no endpoint', () => {
		expect(parseSubscription({ keys: valid.keys })).toBeNull();
		expect(parseSubscription({ endpoint: valid.endpoint })).toBeNull();
		expect(parseSubscription(null)).toBeNull();
	});
});
