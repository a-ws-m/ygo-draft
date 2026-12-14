/** Decode a hex string to bytes, or `null` if it is not valid hex. */
function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
	if (hex.length % 2 !== 0) return null;
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i++) {
		const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
		if (Number.isNaN(byte)) return null;
		bytes[i] = byte;
	}
	return bytes;
}

/**
 * Verify Discord's Ed25519 request signature. The signed message is the raw
 * `timestamp + body` (byte-exact, never re-serialized). Malformed input or a
 * failed verification returns `false` — this never throws.
 */
export async function verifyDiscordSignature(
	publicKeyHex: string,
	signatureHex: string,
	timestamp: string,
	body: string
): Promise<boolean> {
	const publicKey = hexToBytes(publicKeyHex);
	const signature = hexToBytes(signatureHex);
	if (!publicKey || !signature) return false;
	try {
		const key = await crypto.subtle.importKey('raw', publicKey, { name: 'Ed25519' }, false, [
			'verify'
		]);
		return await crypto.subtle.verify(
			'Ed25519',
			key,
			signature,
			new TextEncoder().encode(timestamp + body)
		);
	} catch {
		return false;
	}
}
