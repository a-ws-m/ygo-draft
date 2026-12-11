import { DurableObject } from 'cloudflare:workers';
import { cardImageUrl } from '../src/lib/card-image';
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

// Storage keys: `state` is the slim wire snapshot (rewritten per action); `cards`
// is the id→card body map, written once at start so per-action writes stay ~KB.
const STATE_KEY = 'state';
const CARDS_KEY = 'cards';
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
 * survives hibernation with no extra storage. SQLite KV backs the *slim* wire
 * snapshot (card bodies live once in the `cards` id→body map), so storage matches
 * the ~KB the socket already sends; an evicted/restarted object reloads it lazily
 * from `this.currentState()`.
 *
 * Protocol (JSON text frames) — servers send `state` to *every* socket; clients
 * MUST render from `state` and treat `event` as informational only:
 *   client -> DO  { type: 'action', action: 'pick' | 'decline' | 'grid-select',
 *                   cardIndex?, selectionType?, index? }
 *                 { type: 'snapshot-request' }
 *   DO -> client  { type: 'presence', users: { id, name }[] }
 *                 { type: 'state', state: WireState | null }   (cards are { id, index }, hydrated client-side)
 *                 { type: 'event', event, payload }
 *                 { type: 'error', message }        (acting socket only)
 *
 * Start (also an RPC, called by the SvelteKit start route):
 *   getPresence() -> connected user ids, for presence-sourced participants.
 *   start(draftId) -> read cubes+cards from D1, init the engine, persist, and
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

	/** Current authoritative state, reloading from storage after hibernation. */
	private async currentState(): Promise<DraftState | null> {
		if (this.state) return this.state;
		const wire = await this.ctx.storage.get<WireState>(STATE_KEY);
		if (!wire) return null;
		const cards = (await this.ctx.storage.get<Record<string, EngineCard>>(CARDS_KEY)) ?? {};
		this.state = hydrateState(wire, cards);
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
			        drafted_deck_size, pool_size, participants
			   FROM drafts WHERE id = ?`
		)
			.bind(draftId)
			.first<{
				draft_method: string | null;
				number_of_players: number | null;
				number_of_piles: number | null;
				pack_size: number | null;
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
					draft.drafted_deck_size ?? Math.floor((draft.pool_size ?? 0) / numberOfPlayers)
			},
			cards
		);

		// Persist before broadcasting (a broadcast must never outrun storage): the
		// one-time card-body map, then the slim wire snapshot.
		await this.ctx.storage.put(CARDS_KEY, cardMap(cards));
		await this.ctx.storage.put(STATE_KEY, toWireState(this.state));
		this.sendToAll({ type: 'state', state: toWireState(this.state) });
		this.sendToAll({ type: 'event', event: 'draft-started', payload: { draftId } });
	}

	/** Cube rows joined with their card data, in cube `index` order. */
	private async loadCards(draftId: string): Promise<EngineCard[]> {
		const { results } = await this.env.DB.prepare(
			`SELECT c."index" AS idx, c.card_id, c.owner, c.custom_rarity,
			        k.name, k.type, k.api_data
			   FROM cubes c JOIN cards k ON k.id = c.card_id
			  WHERE c.draft_id = ? ORDER BY c."index"`
		)
			.bind(draftId)
			.all<{
				idx: number;
				card_id: number;
				owner: string | null;
				custom_rarity: string | null;
				name: string;
				type: string;
				api_data: string;
			}>();

		return results.map((row) => {
			const api = JSON.parse(row.api_data ?? '{}') as Record<string, unknown> & {
				misc_info?: Array<{ md_rarity?: string }>;
			};
			return {
				index: row.idx,
				id: row.card_id,
				name: row.name,
				type: row.type,
				// Same projection the old client formatter used, so components render unchanged.
				apiData: {
					type: api.type,
					desc: api.desc,
					atk: api.atk,
					def: api.def,
					level: api.level,
					race: api.race,
					attribute: api.attribute,
					archetype: api.archetype,
					rarity: api.misc_info?.[0]?.md_rarity
				},
				quantity: 1,
				custom_rarity: row.custom_rarity ?? null,
				owner: row.owner,
				imageUrl: cardImageUrl(row.card_id, false),
				smallImageUrl: cardImageUrl(row.card_id, true)
			};
		});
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

/** One card body per distinct card id; the wire ref carries the per-copy `index`. */
function cardMap(cards: EngineCard[]): Record<string, EngineCard> {
	const map: Record<string, EngineCard> = {};
	for (const card of cards) map[String(card.id)] = card;
	return map;
}

/**
 * Rebuild the full-card `DraftState` from the slim wire snapshot, restoring bodies
 * from the one-time `cards` map (falling back to an `{ id, index }` ref if a body
 * is absent). The engine only keys by `index`, so this is behaviour-preserving.
 */
function hydrateState(wire: WireState, cards: Record<string, EngineCard>): DraftState {
	const full = (w: WireCard): EngineCard => {
		const body = cards[String(w.id)];
		return body ? { ...body, index: w.index } : { id: w.id, index: w.index };
	};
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

// Image URLs are derived server-side by the shared helper, so broadcast cards
// render identically to the client (`src/lib/services/cardService.ts`).
