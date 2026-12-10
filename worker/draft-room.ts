import { DurableObject } from 'cloudflare:workers';

/**
 * One instance per draft (`getByName(draftId)`), reached only through the Worker
 * (see `worker/index.ts`), never by a public route. Holds the live sockets and a
 * JSON snapshot of the board so a reconnecting client can resync.
 *
 * Presence is the socket tag list (`acceptWebSocket(ws, [userId])`) so it survives
 * hibernation with no extra storage. SQLite storage backs the snapshot blob.
 *
 * Protocol (JSON text frames):
 *   client -> DO  { type: 'action', action, ... } -> fanned out to other players
 *                 { type: 'snapshot-request' }    -> DO replies { type: 'snapshot', state }
 *                 { type: 'snapshot', state }     -> stores the blob (infra only; engine owns shape)
 *   DO -> client  { type: 'presence', users: string[] }
 *                 { type: 'snapshot', state }
 *                 { type: 'event', event, payload }
 */
export class DraftRoom extends DurableObject {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// Hibernated sockets answer ping without waking the object.
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	/** Distinct user ids currently connected, optionally omitting one socket. */
	private users(exclude?: WebSocket): string[] {
		const ids = new Set<string>();
		for (const ws of this.ctx.getWebSockets()) {
			if (ws === exclude) continue;
			const [userId] = this.ctx.getTags(ws);
			if (userId) ids.add(userId);
		}
		return [...ids];
	}

	private sendToAll(message: unknown, except?: WebSocket): void {
		const text = JSON.stringify(message);
		for (const ws of this.ctx.getWebSockets()) {
			if (ws === except) continue;
			try {
				ws.send(text);
			} catch {
				// Socket died between listing and send; the close handler fixes presence.
			}
		}
	}

	private async readState(): Promise<unknown> {
		return (await this.ctx.storage.get('state')) ?? {};
	}

	private broadcastPresence(exclude?: WebSocket): void {
		this.sendToAll({ type: 'presence', users: this.users(exclude) });
	}

	async fetch(request: Request): Promise<Response> {
		if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
			// Set by the Worker after ticket verification; absent means a direct hit.
			const userId = request.headers.get('x-draft-user-id');
			if (!userId) return new Response(null, { status: 401 });
			const { 0: client, 1: server } = new WebSocketPair();
			this.ctx.acceptWebSocket(server, [userId]);
			this.broadcastPresence();
			server.send(JSON.stringify({ type: 'snapshot', state: await this.readState() }));
			return new Response(null, { status: 101, webSocket: client });
		}

		const path = new URL(request.url).pathname;
		if (path.endsWith('/snapshot')) {
			if (request.method === 'GET') return Response.json({ state: await this.readState() });
			if (request.method === 'POST') {
				const state = await request.json().catch(() => null);
				if (state === null) return new Response(null, { status: 400 });
				await this.ctx.storage.put('state', state);
				return new Response(null, { status: 204 });
			}
		}
		// Engine fan-out: post a full message object, broadcast verbatim.
		if (path.endsWith('/publish') && request.method === 'POST') {
			const message = await request.json().catch(() => null);
			if (message === null) return new Response(null, { status: 400 });
			this.sendToAll(message);
			return new Response(null, { status: 204 });
		}
		return new Response(null, { status: 404 });
	}

	async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
		if (typeof message !== 'string') return;
		let parsed: { type?: string; state?: unknown; action?: string };
		try {
			parsed = JSON.parse(message);
		} catch {
			return;
		}
		if (parsed.type === 'snapshot-request') {
			socket.send(JSON.stringify({ type: 'snapshot', state: await this.readState() }));
		} else if (parsed.type === 'snapshot') {
			await this.ctx.storage.put('state', parsed.state ?? {});
			this.sendToAll({ type: 'snapshot', state: await this.readState() });
		} else if (parsed.type === 'action') {
			// The draft engine owns action semantics (next lane); infra only fans it out.
			this.sendToAll({ type: 'event', event: parsed.action, payload: parsed }, socket);
		}
	}

	async webSocketClose(socket: WebSocket): Promise<void> {
		socket.close(1000, 'Closed');
		this.broadcastPresence(socket);
	}

	webSocketError(socket: WebSocket): void {
		socket.close(1011, 'Reconnect');
	}
}
