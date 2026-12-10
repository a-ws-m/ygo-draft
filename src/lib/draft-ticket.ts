/**
 * Short-lived WebSocket capability for a draft room. Binds one user to one
 * draft; contains no card or draft data, so leaking it (60s window) only grants
 * a seat in a room the holder could already reach. Mirrors `live-ticket.ts`.
 */
export interface DraftTicket {
	draftId: string;
	userId: string;
	expiresAt: number;
}

const encoder = new TextEncoder();

async function signingKey(secret: string) {
	return crypto.subtle.importKey(
		'raw',
		encoder.encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign', 'verify']
	);
}

export async function signDraftTicket(ticket: DraftTicket, secret: string): Promise<string> {
	const body = btoa(JSON.stringify(ticket));
	const signature = await crypto.subtle.sign(
		'HMAC',
		await signingKey(secret),
		encoder.encode(body)
	);
	return `${body}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`;
}

export async function verifyDraftTicket(
	token: string,
	secret: string,
	draftId: string,
	now = Date.now()
): Promise<DraftTicket | null> {
	try {
		const parts = token.split('.');
		if (parts.length !== 2 || token.length > 1024) return null;
		const [body, signature] = parts;
		const valid = await crypto.subtle.verify(
			'HMAC',
			await signingKey(secret),
			Uint8Array.from(atob(signature), (char) => char.charCodeAt(0)),
			encoder.encode(body)
		);
		if (!valid) return null;
		const ticket = JSON.parse(atob(body)) as DraftTicket;
		return typeof ticket.draftId === 'string' &&
			ticket.draftId === draftId &&
			typeof ticket.userId === 'string' &&
			ticket.userId.length > 0 &&
			Number.isFinite(ticket.expiresAt) &&
			ticket.expiresAt > now &&
			ticket.expiresAt <= now + 60_000
			? ticket
			: null;
	} catch {
		return null;
	}
}
