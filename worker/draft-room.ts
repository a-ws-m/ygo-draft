import { DurableObject } from 'cloudflare:workers';
import { recordCubeLaunch } from '../src/lib/server/cube-launches';
import {
	applyAction,
	init,
	toWireState,
	type ApplyResult,
	type DraftAction,
	type DraftState,
	type EngineCard,
	type WireState,
	type WireCard
} from './draft-engine';

// Storage key: `state` is the slim wire snapshot (card ids + indexes), rewritten
// per action so every write stays ~KB. Card bodies are never persisted or read
// server-side — the engine keys only by cube `index`.
const STATE_KEY = 'state';
// A finished draft keeps its state this long — the reconnect-see-your-deck window.
const STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One instance per draft (`getByName(draftId)`), reached only through the Worker
 * (see `worker/index.ts`), never by a public route. It is the **single source of
 * truth** for a live draft: the server-side engine (`./draft-engine`) produces
 * every state change, the DO persists the snapshot and broadcasts the *full*
 * authoritative state after each change.
 *
 * Presence is the socket tag list (`acceptWebSocket(ws, [userId])`), so it
 * survives hibernation with no extra storage. SQLite KV backs only the *slim*
 * wire snapshot (card ids + indexes), so storage matches the ~KB the socket
 * already sends; an evicted/restarted object reloads it lazily from
 * `this.currentState()`.
 *
 * Protocol (JSON text frames) — servers send `state` to *every* socket; clients
 * MUST render from `state` and treat `event` as informational only:
 *   client -> DO  { type: 'action', action: 'pick' | 'decline' | 'grid-select',
 *                   cardIndex?, selectionType?, index? }
 *                 { type: 'snapshot-request' }
 *   DO -> client  { type: 'presence', users: { id, name }[] }               (connected sockets)
 *                 { type: 'names', users: { id, name }[] }                   (every stored participant)
 *                 { type: 'state', state: WireState | null }   (cards are { id, index }, hydrated client-side)
 *                 { type: 'event', event, payload }
 *                 { type: 'error', message }        (acting socket only)
 *
 * Start (also an RPC, called by the SvelteKit start route):
 *   getPresence() -> connected user ids, for presence-sourced participants.
 *   start(draftId) -> read cubes from D1, init the engine, persist, and
 *                     broadcast `state` + `draft-started`.
 */
export class DraftRoom extends DurableObject {
	private state?: DraftState;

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

	private async broadcastPresence(exclude?: WebSocket): Promise<void> {
		this.sendToAll({ type: 'presence', users: await this.namesFor(this.users(exclude)) });
	}

	/** Resolve connected user ids to `{ id, name }` from D1, preserving socket order. */
	private async namesFor(ids: string[]): Promise<{ id: string; name: string }[]> {
		if (ids.length === 0) return [];
		const placeholders = ids.map(() => '?').join(',');
		const { results } = await this.env.DB.prepare(
			`SELECT id, name FROM user WHERE id IN (${placeholders})`
		)
			.bind(...ids)
			.all<{ id: string; name: string }>();
		const byId = new Map(results.map((r) => [r.id, r.name]));
		return ids.map((id) => ({ id, name: byId.get(id) ?? id }));
	}

	/**
	 * Names for the draft's **stored participants** (not just live sockets), so a
	 * seat that is not connected — e.g. anyone revisiting a finished draft — still
	 * renders a real name instead of an id fragment. `namesFor` substitutes the id
	 * for a participant with no `user` row (a deleted account); those entries are
	 * dropped so the client's short-id fallback (pseudonymisation) applies instead.
	 */
	private async broadcastNames(): Promise<void> {
		const state = await this.currentState();
		if (!state) return; // waiting room: the lobby renders live presence
		const users = (await this.namesFor(state.participants)).filter((u) => u.name !== u.id);
		this.sendToAll({ type: 'names', users });
	}

	/** Current authoritative state, reloading from storage after hibernation. */
	private async currentState(): Promise<DraftState | null> {
		if (this.state) return this.state;
		const wire = await this.ctx.storage.get<WireState>(STATE_KEY);
		if (!wire) return null;
		this.state = hydrateState(wire);
		return this.state;
	}

	// ── RPC (called by the SvelteKit start route) ──────────────────────────────

	/** Connected user ids, in connection order — the source for `participants`. */
	async getPresence(): Promise<string[]> {
		return this.users();
	}

	/** Initialize the draft from D1 and broadcast the first authoritative state. */
	async start(draftId: string): Promise<void> {
		// Idempotent: a second start (or a wake after hibernation) must not reset.
		if (await this.currentState()) return;

		const draft = await this.env.DB.prepare(
			`SELECT draft_method, number_of_players, number_of_piles, pack_size,
			        fair_rochester_order,
			        drafted_deck_size, pool_size, participants
			   FROM drafts WHERE id = ?`
		)
			.bind(draftId)
			.first<{
				draft_method: string | null;
				number_of_players: number | null;
				number_of_piles: number | null;
				pack_size: number | null;
				fair_rochester_order: number | null;
				drafted_deck_size: number | null;
				pool_size: number | null;
				participants: string | null;
			}>();
		if (!draft) return;

		const participants = parseParticipants(draft.participants);
		const numberOfPlayers = participants.length;
		if (numberOfPlayers === 0) return;

		const cards = await this.loadCards(draftId);

		this.state = init(
			{
				draftId,
				draftMethod: draft.draft_method ?? '',
				participants,
				numberOfPlayers,
				numberOfPiles: draft.number_of_piles ?? 3,
				packSize: draft.pack_size ?? 15,
				// Mirrors the draft page: fall back to an even split of the pool.
				draftedDeckSize:
					draft.drafted_deck_size ?? Math.floor((draft.pool_size ?? 0) / numberOfPlayers),
				fairRochesterOrder: draft.fair_rochester_order === 1
			},
			cards
		);

		// Persist before broadcasting (a broadcast must never outrun storage).
		await this.ctx.storage.put(STATE_KEY, toWireState(this.state));
		this.sendToAll({ type: 'state', state: toWireState(this.state) });
		this.sendToAll({ type: 'event', event: 'draft-started', payload: { draftId } });
		await this.broadcastNames();
	}

	/**
	 * Cube rows for this draft, in cube `index` order. The engine keys only by
	 * `index`; `owner` decides which cubes start on the deck. Card bodies are not
	 * needed server-side, so there is no JOIN against `cards`.
	 */
	private async loadCards(draftId: string): Promise<EngineCard[]> {
		const { results } = await this.env.DB.prepare(
			`SELECT c."index" AS idx, c.card_id, c.owner
			   FROM cubes c
			  WHERE c.draft_id = ? ORDER BY c."index"`
		)
			.bind(draftId)
			.all<{ idx: number; card_id: number; owner: string | null }>();

		return results.map((row) => ({ index: row.idx, id: row.card_id, owner: row.owner }));
	}

	// ── WebSocket surface ──────────────────────────────────────────────────────

	async fetch(request: Request): Promise<Response> {
		if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
			// Set by the Worker after ticket verification; absent means a direct hit.
			const userId = request.headers.get('x-draft-user-id');
			if (!userId) return new Response(null, { status: 401 });

			// Read the admission inputs first (D1), then decide + accept in a
			// synchronous block: no `await` between `getWebSockets` and
			// `acceptWebSocket`, so two racing upgrades cannot both take a seat.
			const draftId = this.ctx.id.name;
			const draft = draftId
				? await this.env.DB.prepare(`SELECT status, number_of_players FROM drafts WHERE id = ?`)
						.bind(draftId)
						.first<AdmissionRow>()
				: null;
			if (!draft) return new Response('Draft not found', { status: 404 });

			// Waiting room: capacity-capped by distinct connected users; a seat-holder
			// only reconnects — no extra seat. Once active/finished, any signed-in user
			// may connect read-only: the engine's participant check is the write guard
			// and the connect route mints nothing for an anonymous visitor.
			const connected = this.users();
			if (
				draft.status === 'waiting' &&
				!connected.includes(userId) &&
				connected.length >= (draft.number_of_players ?? 0)
			)
				return new Response('Draft room is full', { status: 403 });

			const { 0: client, 1: server } = new WebSocketPair();
			this.ctx.acceptWebSocket(server, [userId]);
			await this.broadcastPresence();
			await this.broadcastNames();
			const state = await this.currentState();
			server.send(JSON.stringify({ type: 'state', state: state ? toWireState(state) : null }));
			return new Response(null, { status: 101, webSocket: client });
		}
		return new Response(null, { status: 404 });
	}

	async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
		if (typeof message !== 'string') return;
		let parsed: { type?: string } & DraftAction;
		try {
			parsed = JSON.parse(message);
		} catch {
			return;
		}

		if (parsed.type === 'action') {
			const userId = this.ctx.getTags(socket)[0] ?? '';
			const state = await this.currentState();
			if (!state) {
				socket.send(JSON.stringify({ type: 'error', message: 'Draft has not started' }));
				return;
			}

			const result: ApplyResult = applyAction(state, parsed, userId);
			if (!result.ok) {
				// Illegal action: tell only the acting socket; state is untouched.
				socket.send(JSON.stringify({ type: 'error', message: result.error }));
				return;
			}

			await this.ctx.storage.put(STATE_KEY, toWireState(state));
			// A finished draft must not stay `active` in D1: cleanup and reconnect
			// honesty both read the status. `applyAction` rejects once finished, so
			// this write happens exactly once per draft.
			if (state.finished) {
				await this.env.DB.prepare(`UPDATE drafts SET status = 'finished' WHERE id = ?`)
					.bind(state.draftId)
					.run();
				// Analytics: one launch row per finished draft (guarded + never throws).
				await recordCubeLaunch(this.env.DB, state.draftId);
				// One-shot alarm: reclaim this DO's storage ~7 days after the draft
				// ends. Reconnect (see your deck) keeps working inside the window.
				await this.ctx.storage.setAlarm(Date.now() + STATE_TTL_MS);
			}
			// Full authoritative state to everyone — this is what makes desync impossible.
			this.sendToAll({ type: 'state', state: toWireState(state) });
			for (const event of result.events) {
				this.sendToAll({ type: 'event', event: event.event, payload: event.payload });
			}
		} else if (parsed.type === 'snapshot-request') {
			const state = await this.currentState();
			socket.send(JSON.stringify({ type: 'state', state: state ? toWireState(state) : null }));
		}
	}

	async webSocketClose(socket: WebSocket): Promise<void> {
		socket.close(1000, 'Closed');
		await this.broadcastPresence(socket);
	}

	webSocketError(socket: WebSocket): void {
		socket.close(1011, 'Reconnect');
	}

	/** Fired `STATE_TTL_MS` after a draft finishes: release the persisted snapshot. */
	async alarm(): Promise<void> {
		await this.ctx.storage.deleteAll();
	}
}

/** Columns needed by the socket-admission rule (`fetch`). */
interface AdmissionRow {
	status: string | null;
	number_of_players: number | null;
}

/**
 * Rebuild the full-card `DraftState` from the slim wire snapshot. Card bodies are
 * never persisted, so every entry hydrates to an `{ id, index }` ref — the engine
 * only keys by `index`, so this is behaviour-preserving.
 */
function hydrateState(wire: WireState): DraftState {
	const full = (w: WireCard): EngineCard => ({ id: w.id, index: w.index });
	return {
		...wire,
		deck: wire.deck.map(full),
		piles: wire.piles.map((pile) => pile.map(full)),
		rounds: wire.rounds.map((round) => round.map((pack) => pack.map(full))),
		grid: wire.grid.map((row) => row.map((card) => (card ? full(card) : null))),
		draftedDecks: wire.draftedDecks.map((deck) => deck.map(full))
	};
}

function parseParticipants(raw: string | null): string[] {
	try {
		const parsed = JSON.parse(raw ?? '[]');
		return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
}
