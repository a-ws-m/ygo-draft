import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyDiscordSignature } from './verify.ts';

// A generated Ed25519 keypair stands in for Discord's signing key: Node exposes
// the raw 32-byte public key as JWK `x` (base64url), which is exactly the hex
// Discord sends in DISCORD_PUBLIC_KEY.
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PUBLIC_HEX = Buffer.from(
	(publicKey.export({ format: 'jwk' }) as { x: string }).x,
	'base64url'
).toString('hex');

const TIMESTAMP = '1700000000';
const BODY = JSON.stringify({ id: '1', type: 1, token: 'tok' });

/** Sign the exact `timestamp + body` bytes the way Discord does. */
function signRequest(timestamp: string, body: string): string {
	return sign(null, Buffer.from(timestamp + body), privateKey).toString('hex');
}

describe('verifyDiscordSignature', () => {
	it('accepts a signature over the exact timestamp + body', async () => {
		await expect(
			verifyDiscordSignature(PUBLIC_HEX, signRequest(TIMESTAMP, BODY), TIMESTAMP, BODY)
		).resolves.toBe(true);
	});

	it('rejects a mutated body, timestamp or signature', async () => {
		const signature = signRequest(TIMESTAMP, BODY);
		await expect(
			verifyDiscordSignature(PUBLIC_HEX, signature, TIMESTAMP, `${BODY} `)
		).resolves.toBe(false);
		await expect(
			verifyDiscordSignature(PUBLIC_HEX, signature, `${TIMESTAMP}0`, BODY)
		).resolves.toBe(false);

		// Flip one hex nibble of the signature.
		const flipped = (signature[0] === '0' ? '1' : '0') + signature.slice(1);
		await expect(verifyDiscordSignature(PUBLIC_HEX, flipped, TIMESTAMP, BODY)).resolves.toBe(false);
	});

	it('returns false (never throws) on malformed hex', async () => {
		const signature = signRequest(TIMESTAMP, BODY);
		// odd length, non-hex chars, and an empty key — all must resolve to false.
		await expect(verifyDiscordSignature('abc', signature, TIMESTAMP, BODY)).resolves.toBe(false);
		await expect(verifyDiscordSignature('zz', signature, TIMESTAMP, BODY)).resolves.toBe(false);
		await expect(verifyDiscordSignature('', signature, TIMESTAMP, BODY)).resolves.toBe(false);
		await expect(verifyDiscordSignature(PUBLIC_HEX, 'zz', TIMESTAMP, BODY)).resolves.toBe(false);
		await expect(verifyDiscordSignature('00', '00', TIMESTAMP, BODY)).resolves.toBe(false);
	});
});
