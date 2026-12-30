import { DurableObject } from 'cloudflare:workers';
import { recordCubeLaunch } from '../src/lib/server/cube-launches';
import { clearBinding, getBindingByDraft, type Binding } from '../src/lib/discord/data.ts';
import { discordApi } from '../src/lib/discord/rest.ts';
import { discordUserIdFor } from '../src/lib/discord/identity.ts';
import { recordError, recordStage } from '../src/lib/discord/diagnostics.ts';
import { picksBeforeRound, rochesterPlan } from '../src/lib/utils/rochester.ts';
import {
	syncAnnouncementStarted,
	syncDraftMessage,
	syncGridTurnDm,
	syncRochesterPackDm,
	syncWaitingRoom as syncWaitingRoomData,
	syncWinstonPileDm
} from '../src/lib/discord/sync.ts';
import type { DraftSummary } from '../src/lib/discord/render.ts';
import type { PresenceUser } from '../src/lib/types.ts';
import { createDb, type Db } from '../src/lib/server/db/index.ts';
import { pushTurnNotifications } from '../src/lib/server/draft-push.ts';
import {
	vapidFromEnv,
	type PushSubscriptionRow,
	type VapidConfig
} from '../src/lib/server/push.ts';
import {
	applyAction,
	currentPackFor,
	init,
	projectStateForViewer,
	relinkStateParticipant,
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
// A live draft's room dies this long after the last activity.
const IDLE_MS = 24 * 60 * 60 * 1000;
// An async draft idles for a week between picks.
const ASYNC_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
// The two deadlines are independent, persisted on their own keys because they
// outlive the `state` key; the single alarm slot serves whichever comes first.
const CHANNEL_DELETE_AT_KEY = 'channelDeleteAt';
const STATE_DELETE_AT_KEY = 'stateDeleteAt';
// Set once D1 has been reconciled to the finished state, so a reconnect retries a
// failed finalize without re-recording the launch.
const FINALIZED_KEY = 'finalized';
// User ids already announced in the room ("X joined the draft"), so a socket
// reconnect never re-announces. Seeded with the creator on first write.
const WAITING_JOINERS_KEY = 'waitingJoiners';
// Per-player winston DM transport state (per-draft, so it lives in DO storage, not
// D1). `dm:<userId>` holds the living DM message's { channelId, messageId };
// `dmfail:<userId>` marks a warned failure (DMs closed) so the room is warned once
// — it is retried each turn and cleared on the first success, so reopening DMs heals.
const DM_KEY = (userId: string) => `dm:${userId}`;
const DM_FAIL_KEY = (userId: string) => `dmfail:${userId}`;
// The last DM signature sent to a player, so a push that leaves their pack/pile/turn
// unchanged does not re-DM them (every pick would otherwise spam every player).
const DM_SIG_KEY = (userId: string) => `dmsig:${userId}`;
// The turn signature last pushed to a player ("it's your turn"), so a repeated
// action cannot send the same notice twice. Cleared with the room's storage.
const PUSH_SIG_KEY = (userId: string) => `pushsig:${userId}`;
// The draft's human label (name, else cube name), stored at start so the push
// body can name the draft after a hibernation.
const DRAFT_NAME_KEY = 'draftName';
// A failed room-message push arms a short retry so a transient Discord/D1 blip
// heals itself with no user action. Bounded by `PUSH_MAX_ATTEMPTS` so it can
// never loop forever; both keys are cleared on the next success.
const PUSH_RETRY_AT_KEY = 'pushRetryAt';
const PUSH_RETRY_ATTEMPTS_KEY = 'pushRetryAttempts';
const PUSH_RETRY_MS = 30 * 1000;
const PUSH_MAX_ATTEMPTS = 3;

/**
 * One instance per draft (`getByName(draftId)`), reached only through the Worker
 * (see `worker/index.ts`), never by a public route. It is the **single source of
 * truth** for a live draft: the server-side engine (`./draft-engine`) produces
 * every state change, the DO persists the snapshot and broadcasts the *full*
 * authoritative state after each change.
 *
 * Two distinct notions, never conflated:
 *   - **Membership (roster)** = `drafts.participants` (D1, authoritative, socket-
 *     independent), surfaced in the waiting room as `participants ∪ sockets`.
 *     A Discord-only player has membership and may have no web socket at all —
 *     that is correct, and presence is never synthesised for them.
 *   - **Presence (watchers)** = live web sockets, display-only, in both phases.
 *     Presence is the socket tag list (`acceptWebSocket(ws, [userId])`), so it
 *     survives hibernation with no extra storage.
 *
 * SQLite KV backs only the *slim* wire snapshot (card ids + indexes), so storage
 * matches the ~KB the socket already sends; an evicted/restarted object reloads
 * it lazily from `this.currentState()`.
 *
 * Protocol (JSON text frames) — servers send `state` to *every* socket; clients
 * MUST render from `state` and treat `event` as informational only:
 *   client -> DO  { type: 'action', action: 'pick' | 'decline' | 'grid-select',
 *                   cardIndex?, selectionType?, index? }
 *                 { type: 'snapshot-request' }
 *   DO -> client  { type: 'roster', users: PresenceUser[] }    (waiting only: participants ∪ sockets)
 *                 { type: 'presence', users: PresenceUser[] }  (always: connected sockets only)
 *                 { type: 'names', users: PresenceUser[] }     (every stored participant)
 *                 { type: 'state', state: WireState | null }   (cards are { id, index }, hydrated client-side)
 *                 { type: 'event', event, payload }
 *                 { type: 'error', message }        (acting socket only)
 *
 * Start (also an RPC, called by the SvelteKit start route):
 *   connectedUserIds() -> connected user ids, to union into `participants`.
 *   start(draftId) -> read cubes from D1, init the engine, persist, and
 *                     broadcast `state` + `draft-started`.
 */
export class DraftRoom extends DurableObject {
	private state?: DraftState;
	private db?: Db;
	/** This draft's Discord binding, read once per DO lifetime (one DO = one draft). */
	private discordBinding?: Binding | null;
	/** The draft's message summary (cube name + setup fields), filled by `start`. */
	private draftSummary?: DraftSummary;
	/** VAPID keys, read once per DO lifetime (null = push disabled here). */
	private vapidConfig?: VapidConfig | null;
	/** The draft's label for push copy, loaded lazily after a hibernation. */
	private draftName?: string;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// Hibernated sockets answer ping without waking the object.
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	private bindingDb(): Db {
		return (this.db ??= createDb(this.env.DB));
	}

	/** The live window for a draft's method: async drafts idle far longer. */
	private idleMs(method: string | undefined): number {
		return (method ?? '').toLowerCase() === 'asynchronous' ? ASYNC_IDLE_MS : IDLE_MS;
	}

	/** The draft's binding, read once and cached for this DO's lifetime. */
	private async getBinding(draftId: string): Promise<Binding | null> {
		if (this.discordBinding === undefined) {
			this.discordBinding = await getBindingByDraft(this.bindingDb(), draftId);
		}
		return this.discordBinding;
	}

	/** Fire-and-forget Discord refresh — a sync bug must never fail a draft action. */
	private pushSync(state: WireState): void {
		this.pushRoomMessage(state);
		// The private per-turn DMs ride the same hook, next to the room push.
		this.ctx.waitUntil(this.pushWinstonDm(state));
		this.ctx.waitUntil(this.pushRochesterPacks(state));
		this.ctx.waitUntil(this.pushGridTurnDm(state));
	}

	/**
	 * Fire-and-forget "it's your turn" Web Push, for the players of this transition
	 * who are away. Rides `waitUntil` so a push service's latency (or a VAPID
	 * misconfiguration) can never delay or fail the draft action. `exclude` drops one
	 * socket from the presence check — used on close, where the dying socket is not a
	 * watcher anymore even if the runtime still lists it.
	 */
	private pushTurn(state: WireState, actorId: string, exclude?: WebSocket): void {
		this.ctx.waitUntil(this.runTurnPush(state, actorId, exclude));
	}

	/** Never throws: a push failure is logged (counts only) and otherwise ignored. */
	private async runTurnPush(state: WireState, actorId: string, exclude?: WebSocket): Promise<void> {
		try {
			if (!state.started || state.finished) return;
			// A connected socket means the tab is open somewhere — hidden or not. A
			// hidden tab gets the page's own chime, so pushing on top of it would
			// double-notify; only a truly absent player is worth a push.
			const watching = new Set(this.users(exclude));
			await this.loadDraftName(state.draftId);
			const summary = await pushTurnNotifications(state, {
				actorId,
				active: (userId) => watching.has(userId),
				subscriptions: (userId) => this.subscriptionsFor(userId),
				lastSignature: (userId) => this.ctx.storage.get<string>(PUSH_SIG_KEY(userId)),
				claim: (userId, signature) => this.ctx.storage.put(PUSH_SIG_KEY(userId), signature),
				prune: async (subscriptionId) => {
					await this.env.DB.prepare(`DELETE FROM push_subscriptions WHERE id = ?`)
						.bind(subscriptionId)
						.run();
				},
				notice: (s) => ({
					title: 'Your turn',
					body: `${this.draftLabel(s)} is waiting for your pick.`,
					url: `/draft?id=${encodeURIComponent(s.draftId)}`,
					// Display dedupe only: the service worker replaces a pending notice with
					// the same tag. Not the push Topic header (32-char RFC limit).
					tag: `draft-${s.draftId}`
				}),
				vapid: this.vapid()
			});
			// Counts and typed reasons only — an endpoint is a capability URL.
			if (summary.pushed || summary.failed || summary.pruned) {
				console.log(JSON.stringify({ event: 'turn-push', draftId: state.draftId, ...summary }));
			}
		} catch (err) {
			console.error(
				JSON.stringify({ event: 'turn-push-failed', draftId: state.draftId, err: String(err) })
			);
		}
	}

	/** VAPID config from this Worker's environment; null disables sending. */
	private vapid(): VapidConfig | null {
		if (this.vapidConfig === undefined) {
			this.vapidConfig = vapidFromEnv(this.env as unknown as Record<string, unknown>);
		}
		return this.vapidConfig;
	}

	/** The stored devices for one user (the sender only needs the four fields). */
	private async subscriptionsFor(userId: string): Promise<PushSubscriptionRow[]> {
		const { results } = await this.env.DB.prepare(
			`SELECT id, endpoint, p256dh, auth, expiration_time
			   FROM push_subscriptions WHERE user_id = ?`
		)
			.bind(userId)
			.all<{
				id: number;
				endpoint: string;
				p256dh: string;
				auth: string;
				expiration_time: number | null;
			}>();
		return results.map((row) => ({
			id: row.id,
			endpoint: row.endpoint,
			p256dh: row.p256dh,
			auth: row.auth,
			expirationTime: row.expiration_time ? new Date(row.expiration_time * 1000) : null
		}));
	}

	/** A human label for the draft, read once per room: its name, else the cube's. */
	private draftLabel(state: WireState): string {
		return this.draftName ?? state.draftId;
	}

	/**
	 * Load the push copy's draft label once: the stored one (written at `start`),
	 * else the draft/cube name from D1 (a room started before this feature), else
	 * the id. Kept out of `draftSummary`, which `start` alone fills.
	 */
	private async loadDraftName(draftId: string): Promise<void> {
		if (this.draftName) return;
		const stored = await this.ctx.storage.get<string>(DRAFT_NAME_KEY);
		const row =
			stored ||
			(
				await this.env.DB.prepare(
					`SELECT COALESCE(d.name, c.name, '') AS name
					   FROM drafts d LEFT JOIN public_cubes c ON c.id = d.source_cube_id
					  WHERE d.id = ?`
				)
					.bind(draftId)
					.first<{ name: string }>()
			)?.name;
		if (row) this.draftName = row;
	}

	/**
	 * Fire-and-forget room-message refresh. A failure (missing message, transient
	 * Discord/D1 error) arms a bounded retry via {@link onPushResult} instead of
	 * giving up — the room's only controls live on that message, so leaving it
	 * unposted is a permanent deadlock. Never throws into the caller.
	 */
	private pushRoomMessage(state: WireState): void {
		this.ctx.waitUntil(this.runRoomPush(state));
	}

	/** Push the room message, then clear or arm the retry deadline. Never throws. */
	private async runRoomPush(state: WireState): Promise<void> {
		const binding = this.discordBinding;
		if (!binding) return;
		let ok = false;
		try {
			ok = await syncDraftMessage(this.env, binding, state);
		} catch (err) {
			// `syncDraftMessage` never throws, but a bug here must not kill the action.
			console.error(
				JSON.stringify({
					event: 'discord-push-sync-failed',
					draftId: state.draftId,
					err: String(err)
				})
			);
			await recordStage(this.bindingDb(), 'push:sync-failed', { draftId: state.draftId });
		}
		await this.onPushResult(ok);
	}

	/**
	 * A live message clears the retry deadline; a failed push arms the next one
	 * (now + 30s) until `PUSH_MAX_ATTEMPTS` is reached, then stops. The deadline
	 * folds into the single alarm slot via {@link scheduleAlarm}.
	 */
	private async onPushResult(ok: boolean): Promise<void> {
		if (ok) {
			const pending = await this.ctx.storage.get(PUSH_RETRY_AT_KEY);
			const attempts = await this.ctx.storage.get(PUSH_RETRY_ATTEMPTS_KEY);
			// Nothing to clear on the common path; reset the budget after a recovery.
			if (pending === undefined && attempts === undefined) return;
			await this.ctx.storage.delete(PUSH_RETRY_AT_KEY);
			await this.ctx.storage.delete(PUSH_RETRY_ATTEMPTS_KEY);
		} else {
			const attempts = (await this.ctx.storage.get<number>(PUSH_RETRY_ATTEMPTS_KEY)) ?? 0;
			if (attempts >= PUSH_MAX_ATTEMPTS) {
				// Exhausted: the failure is already persisted to diagnostics.
				await this.ctx.storage.delete(PUSH_RETRY_AT_KEY);
			} else {
				await this.ctx.storage.put(PUSH_RETRY_ATTEMPTS_KEY, attempts + 1);
				await this.ctx.storage.put(PUSH_RETRY_AT_KEY, Date.now() + PUSH_RETRY_MS);
			}
		}
		await this.scheduleAlarm();
	}

	/**
	 * Re-run the room push on connect so a room left without its message (a failed
	 * push) is repaired on any reload — no game action needed. Non-blocking and
	 * never throws into the socket-upgrade path.
	 */
	private async ensureRoomMessage(state: DraftState): Promise<void> {
		try {
			// The push writes the message id + attachment, so re-read the binding here:
			// a reload's re-push must see the current attachment and retain it (a plain
			// JSON PATCH) instead of re-uploading a duplicate.
			this.discordBinding = undefined;
			await this.getBinding(state.draftId);
			await this.runRoomPush(toWireState(state));
		} catch (err) {
			console.error(
				JSON.stringify({
					event: 'discord-connect-ensure-failed',
					draftId: state.draftId,
					err: String(err)
				})
			);
		}
	}

	/**
	 * DM the current winston player their pile as soon as it is their turn (and on
	 * every later pile change), as a fresh message per turn so Discord notifies.
	 * Only for a live winston draft. Wrapped so it can never throw into an action.
	 */
	private async pushWinstonDm(state: WireState): Promise<void> {
		try {
			if (state.draftMethod !== 'winston' || !state.started || state.finished) return;
			const index = state.currentPlayer;
			const userId = state.participants[index];
			if (!userId) return;

			const pile = state.piles[state.currentPileIndex] ?? [];
			// Key on the pile's *cards*, not its length: an accepted pile is refilled to
			// the same length, so length alone would never change and dedupe every turn.
			const signature = `${state.currentPlayer}:${state.currentPileIndex}:${pile
				.map((card) => card.index)
				.join(',')}`;
			await this.pushPrivateDm(userId, signature, (snowflake, prev) =>
				syncWinstonPileDm(this.env, state, snowflake, prev)
			);
		} catch (err) {
			console.error(JSON.stringify({ event: 'discord-dm-failed', err: String(err) }));
		}
	}

	/**
	 * DM every rochester player their current pack when it changes (the initial deal
	 * and each rotation), as a fresh message so Discord notifies. A player who has
	 * already picked this rotation is skipped — they are DM'd only at the deal and
	 * when a rotation hands them a new pack — and a player whose pack signature is
	 * unchanged is skipped too. Never throws.
	 */
	private async pushRochesterPacks(state: WireState): Promise<void> {
		try {
			if (state.draftMethod !== 'rochester' || !state.started || state.finished) return;
			for (let i = 0; i < state.participants.length; i++) {
				if (state.selectedPlayers.includes(i)) continue; // already picked this rotation
				const userId = state.participants[i];
				if (!userId) continue;
				const pack = currentPackFor(state, i) ?? [];
				const signature = `${state.currentRound}:${state.currentPackIndex[i]}:${pack.length}`;
				await this.pushPrivateDm(userId, signature, (snowflake, prev) =>
					syncRochesterPackDm(this.env, state, i, snowflake, prev)
				);
			}
		} catch (err) {
			console.error(JSON.stringify({ event: 'discord-pack-dm-failed', err: String(err) }));
		}
	}

	/**
	 * DM whoever's turn it is in a grid draft (the board stays in the room). The
	 * signature includes the player's drafted count, so it changes on *every* turn —
	 * a bare `currentPlayer` would repeat (0,1,0,1…) and suppress the nudge. Never throws.
	 */
	private async pushGridTurnDm(state: WireState): Promise<void> {
		try {
			if (state.draftMethod !== 'grid' || !state.started || state.finished) return;
			const player = state.currentPlayer;
			const userId = state.participants[player];
			if (!userId) return;
			const signature = `${player}:${state.draftedDecks[player]?.length ?? 0}`;
			await this.pushPrivateDm(userId, signature, (snowflake, prev) =>
				syncGridTurnDm(this.env, state, snowflake, prev)
			);
		} catch (err) {
			console.error(JSON.stringify({ event: 'discord-grid-dm-failed', err: String(err) }));
		}
	}

	/**
	 * Send (or refresh) one player's private DM when its `signature` changed, storing
	 * the new ids. An unlinked player is skipped (nowhere private to send it). A
	 * permanent failure (DMs closed / no mutual guild) warns the room once; a later
	 * successful send clears it so a player who reopened DMs recovers. Never throws.
	 */
	private async pushPrivateDm(
		userId: string,
		signature: string,
		send: (
			snowflake: string,
			prev: { channelId?: string; messageIds?: string[] }
		) => Promise<
			{ ok: true; channelId: string; messageIds: string[] } | { ok: false; reason: string }
		>
	): Promise<void> {
		// Dedupe first: an unchanged signature skips the D1 lookup and the send.
		if ((await this.ctx.storage.get<string>(DM_SIG_KEY(userId))) === signature) return;

		const snowflake = await discordUserIdFor(this.bindingDb(), userId);
		if (!snowflake) return; // unlinked: there is nowhere private to send it

		const prev =
			(await this.ctx.storage.get<{ channelId: string; messageIds: string[] }>(DM_KEY(userId))) ??
			{};
		const result = await send(snowflake, prev);
		if (result.ok) {
			// A send that works clears any earlier failure, so a player who reopened
			// their DMs recovers instead of staying DM-broken for the whole draft.
			await this.ctx.storage.delete(DM_FAIL_KEY(userId));
			await this.ctx.storage.put(DM_KEY(userId), {
				channelId: result.channelId,
				messageIds: result.messageIds
			});
			await this.ctx.storage.put(DM_SIG_KEY(userId), signature);
			return;
		}
		// Warn the room once per player; the buttons above still work. Kept set so we
		// do not spam, but retried on the next signature change in case DMs reopened.
		const warned = await this.ctx.storage.get<boolean>(DM_FAIL_KEY(userId));
		await this.ctx.storage.put(DM_FAIL_KEY(userId), true);
		if (!warned) await this.warnDmFailed(snowflake);
	}

	/** One room note when a player's DM is unreachable — the buttons above still work. */
	private async warnDmFailed(snowflake: string): Promise<void> {
		const binding = this.discordBinding;
		if (!binding) return;
		await discordApi(this.env, `/channels/${binding.channelId}/messages`, {
			method: 'POST',
			body: JSON.stringify({
				content: `I couldn’t DM <@${snowflake}> — press the buttons above.`
			})
		});
	}

	/** Patch the public announcement to its started state (drops the Start button). */
	private pushAnnouncementStarted(): void {
		const binding = this.discordBinding;
		const state = this.state;
		const summary = this.draftSummary;
		if (!binding || !state || !summary) return;
		this.ctx.waitUntil(
			syncAnnouncementStarted(this.env, binding, toWireState(state), summary).catch((err) => {
				// `syncAnnouncementStarted` never throws; this guard covers future edits.
				console.error(
					JSON.stringify({
						event: 'discord-announcement-start-failed',
						draftId: state.draftId,
						err: String(err)
					})
				);
				return recordError(this.bindingDb(), 'announcement-start-failed', err, {
					draftId: state.draftId
				});
			})
		);
	}

	/**
	 * Refresh the waiting room: PATCH the public announcement's seat count and post
	 * a join notice for every newly-seen participant (web presence ∪ D1
	 * participants — this DO observes both). Only while the draft has not started
	 * and the announcement was captured at create. The dedupe set lives in DO
	 * storage (`waitingJoiners`), seeded with the creator. Never throws.
	 */
	private async syncWaitingRoom(): Promise<void> {
		try {
			const draftId = this.ctx.id.name;
			if (!draftId) return;
			if (await this.currentState()) return; // started: the room message owns it
			const binding = await getBindingByDraft(this.bindingDb(), draftId);
			this.discordBinding = binding;
			if (!binding?.announcementChannelId || !binding.announcementMessageId) return;
			const known =
				(await this.ctx.storage.get<string[]>(WAITING_JOINERS_KEY)) ??
				(binding.createdBy ? [binding.createdBy] : []);
			const next = await syncWaitingRoomData(this.env, binding, this.users(), known);
			if (next.length !== known.length) await this.ctx.storage.put(WAITING_JOINERS_KEY, next);
		} catch (err) {
			console.error(
				JSON.stringify({ event: 'discord-waiting-room-sync-failed', err: String(err) })
			);
		}
	}

	/**
	 * Point the single alarm slot at the earliest persisted deadline (or clear it
	 * when none remains). A deadline already in the past fires immediately.
	 */
	private async scheduleAlarm(): Promise<void> {
		const [channelAt, stateAt, retryAt] = await Promise.all([
			this.ctx.storage.get<number>(CHANNEL_DELETE_AT_KEY),
			this.ctx.storage.get<number>(STATE_DELETE_AT_KEY),
			this.ctx.storage.get<number>(PUSH_RETRY_AT_KEY)
		]);
		const deadlines = [channelAt, stateAt, retryAt].filter(
			(t): t is number => typeof t === 'number'
		);
		if (deadlines.length === 0) {
			await this.ctx.storage.deleteAlarm();
			return;
		}
		await this.ctx.storage.setAlarm(Math.max(Math.min(...deadlines), Date.now()));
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

	/** Send one state frame projected for each socket's own viewer. */
	private sendStateToAll(state: DraftState, except?: WebSocket): void {
		for (const ws of this.ctx.getWebSockets()) {
			if (ws === except) continue;
			this.sendState(ws, state);
		}
	}

	private sendState(socket: WebSocket, state: DraftState | null): void {
		const viewer = this.ctx.getTags(socket)[0] ?? '';
		try {
			socket.send(
				JSON.stringify({
					type: 'state',
					state: state ? projectStateForViewer(state, viewer) : null
				})
			);
		} catch {
			// Socket died between listing and send; the close handler fixes presence.
		}
	}

	/**
	 * Presence frame: the connected sockets only, in **both** phases. Display-only —
	 * never a membership signal (a Discord-only member legitimately has none).
	 */
	private async broadcastPresence(exclude?: WebSocket): Promise<void> {
		this.sendToAll({ type: 'presence', users: await this.namesFor(this.users(exclude)) });
	}

	/**
	 * Roster frame (**waiting room only**): stored D1 participants first (stable
	 * order, creator at seat 0 — a Discord-created draft's creator never has a
	 * socket), then connected sockets not already listed. This is the membership
	 * model; once the draft has started, D1 `participants` is the fixed roster and
	 * this frame is no longer sent.
	 */
	private async broadcastRoster(exclude?: WebSocket): Promise<void> {
		const sockets = this.users(exclude);
		const participants = await this.participantIds();
		const roster = [...participants, ...sockets.filter((id) => !participants.includes(id))];
		this.sendToAll({ type: 'roster', users: await this.namesFor(roster) });
	}

	/**
	 * The frame the current phase must carry: the waiting room broadcasts the
	 * membership roster; a started draft only its live watchers.
	 */
	private async broadcastRosterOrPresence(exclude?: WebSocket): Promise<void> {
		if (await this.currentState()) await this.broadcastPresence(exclude);
		else await this.broadcastRoster(exclude);
	}

	/** Resolve user ids to their display profile from D1, preserving the given order. */
	private async namesFor(ids: string[]): Promise<PresenceUser[]> {
		if (ids.length === 0) return [];
		const placeholders = ids.map(() => '?').join(',');
		const { results } = await this.env.DB.prepare(
			`SELECT id, name, pfp_card_id, pfp_crop FROM user WHERE id IN (${placeholders})`
		)
			.bind(...ids)
			.all<{
				id: string;
				name: string;
				pfp_card_id: number | null;
				pfp_crop: string | null;
			}>();
		const byId = new Map(results.map((r) => [r.id, r]));
		return ids.map((id) => {
			const row = byId.get(id);
			return row
				? { id, name: row.name, pfp_card_id: row.pfp_card_id, pfp_crop: row.pfp_crop }
				: { id, name: id };
		});
	}

	/** The draft's stored participant ids (Discord-declared joins), in D1 order. */
	private async participantIds(): Promise<string[]> {
		const draftId = this.ctx.id.name;
		if (!draftId) return [];
		const row = await this.env.DB.prepare(`SELECT participants FROM drafts WHERE id = ?`)
			.bind(draftId)
			.first<{ participants: string | null }>();
		return parseParticipants(row?.participants ?? null);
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
		if (!state) return; // waiting room: the lobby renders the roster
		const users = (await this.namesFor(state.participants)).filter((u) => u.name !== u.id);
		this.sendToAll({ type: 'names', users });
	}

	/** Current authoritative state, reloading from storage after hibernation. */
	private async currentState(): Promise<DraftState | null> {
		if (this.state) {
			if (this.state.finished) this.ctx.waitUntil(this.finalizeDraft(this.state.draftId));
			return this.state;
		}
		const wire = await this.ctx.storage.get<WireState>(STATE_KEY);
		if (!wire) return null;
		this.state = hydrateState(wire);
		if (this.state.finished) this.ctx.waitUntil(this.finalizeDraft(this.state.draftId));
		return this.state;
	}

	/**
	 * Reconcile a finished engine state into D1. Idempotent: the status update is
	 * conditional, the launch is recorded only by the attempt that flipped the row,
	 * and a successful pass sets a storage marker. A failure leaves the marker unset
	 * so `currentState` retries on the next read/connect.
	 */
	private async finalizeDraft(draftId: string): Promise<boolean> {
		if (await this.ctx.storage.get<boolean>(FINALIZED_KEY)) return true;
		try {
			const result = await this.env.DB.prepare(
				`UPDATE drafts SET status = 'finished',
				        finished_at = coalesce(finished_at, unixepoch())
				  WHERE id = ? AND status <> 'finished'`
			)
				.bind(draftId)
				.run();
			// Analytics: one launch row per finished draft (guarded + never throws).
			if ((result.meta.changes ?? 0) > 0) await recordCubeLaunch(this.env.DB, draftId);
			await this.ctx.storage.put(FINALIZED_KEY, true);
			return true;
		} catch (e) {
			console.error('Failed to finalize draft', e);
			return false;
		}
	}

	// ── RPC (called by the SvelteKit start route) ──────────────────────────────

	/** Connected user ids, in connection order — the source for `participants`. */
	async connectedUserIds(): Promise<string[]> {
		return this.users();
	}

	/**
	 * RPC: migrate one live seat from an anonymous id to its permanent account.
	 * Returns false when the destination already holds a seat in this draft, so the
	 * linker can abort instead of creating two seats for one person.
	 */
	async relinkParticipant(from: string, to: string): Promise<boolean> {
		if (!from || !to || from === to) return true;
		const state = await this.currentState();
		if (!state) return true; // waiting room roster lives in D1
		if (!relinkStateParticipant(state, from, to)) return false;
		await this.ctx.storage.put(STATE_KEY, toWireState(state));
		this.sendStateToAll(state);
		await this.broadcastNames();
		return true;
	}

	/** Current authoritative wire state, or null if the draft has not started. */
	async getState(draftId: string): Promise<WireState | null> {
		void draftId; // the DO is per-draft; the id is documentation only
		const state = await this.currentState();
		return state ? toWireState(state) : null;
	}

	/**
	 * RPC: (re)arm the room's idle deadline. The bot calls this on create and join;
	 * `start` arms it itself (and `start` runs for **every** method, async included),
	 * so this is how a room is reclaimed after silence.
	 */
	async touch(_draftId: string, idleMs: number): Promise<void> {
		// Bust the cached binding: the bot calls `touch` right after create/join, so
		// a draft that acquired its binding *after* this DO first looked (lazy room
		// creation) refreshes the cache and will receive turn messages.
		this.discordBinding = undefined;
		await this.ctx.storage.put(CHANNEL_DELETE_AT_KEY, Date.now() + idleMs);
		await this.scheduleAlarm();
	}

	/** RPC: refresh the public announcement + post join notices while waiting. */
	async refreshWaitingRoom(): Promise<void> {
		await this.syncWaitingRoom();
		// A Discord join appended to D1 `participants`; push the new roster to any
		// connected web clients so the joiner appears without a refresh.
		await this.broadcastRoster();
	}

	/** Initialize the draft from D1 and broadcast the first authoritative state. */
	async start(draftId: string): Promise<void> {
		// Idempotent: a second start (or a wake after hibernation) must not reset.
		if (await this.currentState()) return;

		const draft = await this.env.DB.prepare(
			`SELECT d.draft_method, d.number_of_players, d.number_of_piles, d.pack_size,
			        d.drafted_deck_size, d.pool_size, d.participants, d.picks_per_pack,
			        d.bundle_skip_turn, d.show_all_decks, d.name, c.name AS cube_name
			   FROM drafts d
			   LEFT JOIN public_cubes c ON c.id = d.source_cube_id
			  WHERE d.id = ?`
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
				picks_per_pack: number | null;
				bundle_skip_turn: number | null;
				show_all_decks: number | null;
				name: string | null;
				cube_name: string | null;
			}>();
		if (!draft) throw new Error('Draft not found');
		if (draft.draft_method === 'asynchronous')
			throw new Error('Async drafts do not use the live engine');
		if ((draft.draft_method ?? '') === 'grid') {
			const gridSize = draft.number_of_piles ?? 3;
			if (!Number.isInteger(gridSize) || gridSize < 2 || gridSize > 5)
				throw new Error('Invalid grid size');
		}

		// The message summary for the started-announcement patch (reuses this read).
		this.draftSummary = {
			method: draft.draft_method ?? '',
			players: draft.number_of_players ?? 0,
			poolSize: draft.pool_size,
			piles: draft.number_of_piles,
			packSize: draft.pack_size,
			deckSize: draft.drafted_deck_size,
			picksPerPack: draft.picks_per_pack,
			cubeName: draft.cube_name,
			name: draft.name
		};

		const participants = parseParticipants(draft.participants);
		const numberOfPlayers = participants.length;
		if (numberOfPlayers === 0) throw new Error('No players connected');

		const cards = await this.loadCards(draftId);

		// Creation validates the pool, but a legacy row, an owner-flagged cube or a
		// direct SQL seed can still be short. Dealing short packs would leave every
		// later pick unauthorised (a round can never reach its depth) and deadlock the
		// room until the idle reaper, so refuse to start instead. PLAN §6.3 prunes the
		// remaining legacy rows.
		if ((draft.draft_method ?? '') === 'rochester') {
			const packSize = draft.pack_size ?? 15;
			const deckSize =
				draft.drafted_deck_size ?? Math.floor((draft.pool_size ?? 0) / numberOfPlayers);
			const plan = rochesterPlan(numberOfPlayers, packSize, deckSize);
			const unowned = cards.filter(
				(c) => !c.owner && c.bundleParentIndex == null && !c.isFree
			).length;
			if (unowned < plan.poolRequired) {
				console.error(
					JSON.stringify({
						event: 'rochester-supply-short',
						draftId,
						required: plan.poolRequired,
						available: unowned
					})
				);
				throw new Error('Rochester supply is short');
			}
		}

		const state = init(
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
				bundleSkipTurn: !!draft.bundle_skip_turn,
				showAllDecks: !!draft.show_all_decks
			},
			cards
		);
		this.state = state;

		// Persist before broadcasting (a broadcast must never outrun storage).
		await this.ctx.storage.put(STATE_KEY, toWireState(state));
		// The push copy names the draft; keep it across hibernation.
		this.draftName = draft.name || draft.cube_name || undefined;
		if (this.draftName) await this.ctx.storage.put(DRAFT_NAME_KEY, this.draftName);
		// Arm the room's idle deadline (async drafts idle far longer than live ones).
		await this.ctx.storage.put(
			CHANNEL_DELETE_AT_KEY,
			Date.now() + this.idleMs(draft.draft_method ?? undefined)
		);
		await this.scheduleAlarm();
		this.sendStateToAll(state);
		this.sendToAll({ type: 'event', event: 'draft-started', payload: { draftId } });
		await this.broadcastNames();
		// Refresh the room's Discord message (creates it on the first turn).
		await this.getBinding(draftId);
		this.pushSync(toWireState(state));
		// Seat 0 is on the clock from the start; notify them if they are not here.
		this.pushTurn(toWireState(state), '');
		// The public announcement loses its Start button now that the draft began.
		this.pushAnnouncementStarted();
	}

	/**
	 * Cube rows for this draft, in cube `index` order. The engine keys only by
	 * `index`; `owner` decides which cubes start on the deck. Card bodies are not
	 * needed server-side, so there is no JOIN against `cards`.
	 */
	private async loadCards(draftId: string): Promise<EngineCard[]> {
		const { results } = await this.env.DB.prepare(
			`SELECT c."index" AS idx, c.card_id, c.owner, c.bundle_parent_index, c.is_free
			   FROM cubes c
			  WHERE c.draft_id = ? ORDER BY c."index"`
		)
			.bind(draftId)
			.all<{
				idx: number;
				card_id: number;
				owner: string | null;
				bundle_parent_index: number | null;
				is_free: number | null;
			}>();

		return results.map((row) => ({
			index: row.idx,
			id: row.card_id,
			owner: row.owner,
			bundleParentIndex: row.bundle_parent_index,
			isFree: !!row.is_free
		}));
	}

	/**
	 * Shared action core: apply, persist, finish handling, broadcast. Used by both
	 * the socket path (`webSocketMessage`) and the `act` RPC (Discord bot).
	 */
	private async applyActionCore(
		userId: string,
		action: DraftAction
	): Promise<{ ok: true; state: WireState } | { ok: false; error: string }> {
		const state = await this.currentState();
		if (!state) return { ok: false, error: 'Draft has not started' };

		const result: ApplyResult = applyAction(state, action, userId);
		if (!result.ok) return { ok: false, error: result.error };

		await this.ctx.storage.put(STATE_KEY, toWireState(state));
		// A finished draft must not stay `active` in D1. The first attempt runs here;
		// if it fails, the state is still finished and `currentState` retries on the
		// next connect/read instead of leaving the draft stuck active.
		if (state.finished) {
			await this.finalizeDraft(state.draftId);
			// Reclaim this DO's storage ~7 days after the draft ends. Reconnect
			// (see your deck) keeps working inside the window.
			await this.ctx.storage.put(STATE_DELETE_AT_KEY, Date.now() + STATE_TTL_MS);
		}
		// Every successful action is activity: push the room's idle deadline out.
		await this.touch(state.draftId, this.idleMs(state.draftMethod));
		// The authoritative state is persisted once; each socket gets its own projection.
		this.sendStateToAll(state);
		for (const event of result.events) {
			this.sendToAll({ type: 'event', event: event.event, payload: event.payload });
		}
		// Non-blocking Discord refresh (the finish path included).
		await this.getBinding(state.draftId);
		this.pushSync(toWireState(state));
		// "It's your turn" push for the players of this transition who are away.
		this.pushTurn(toWireState(state), userId);
		return { ok: true, state: toWireState(state) };
	}

	/**
	 * Apply an action on behalf of a Discord user (no socket). Same core as the
	 * socket path: apply, persist, set the finish alarm, broadcast to any web
	 * sockets in the room. `draftId` is the room's own id (per-draft DO).
	 */
	async act(
		draftId: string,
		userId: string,
		action: DraftAction
	): Promise<{ ok: true; state: WireState } | { ok: false; error: string }> {
		return this.applyActionCore(userId, action);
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
				? await this.env.DB.prepare(
						`SELECT status, number_of_players, participants, draft_method FROM drafts WHERE id = ?`
					)
						.bind(draftId)
						.first<AdmissionRow>()
				: null;
			if (!draft) return new Response('Draft not found', { status: 404 });
			if (draft.draft_method === 'asynchronous')
				return new Response('Async drafts are web-only', { status: 400 });

			// Waiting room: capacity-capped by the distinct set of connected sockets ∪
			// stored participants — a seat claimed on the web (or via the bot's Join) is
			// already spoken for even while its holder is offline. A seat-holder only
			// reconnects — no extra seat. Once active/finished, any signed-in user may
			// connect read-only: the engine's participant check is the write guard and
			// the connect route mints nothing for an anonymous visitor.
			const connected = this.users();
			const admitted = new Set([...parseParticipants(draft.participants), ...connected]);
			if (
				draft.status === 'waiting' &&
				!admitted.has(userId) &&
				admitted.size >= (draft.number_of_players ?? 0)
			)
				return new Response('Draft room is full', { status: 403 });

			const { 0: client, 1: server } = new WebSocketPair();
			this.ctx.acceptWebSocket(server, [userId]);
			await this.broadcastRosterOrPresence();
			this.ctx.waitUntil(this.syncWaitingRoom());
			await this.broadcastNames();
			const state = await this.currentState();
			this.sendState(server, state);
			// A reload repairs a room left without its message: re-run the push on
			// connect. Non-blocking; never throws into the upgrade.
			if (state) this.ctx.waitUntil(this.ensureRoomMessage(state));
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
			const result = await this.applyActionCore(userId, parsed);
			if (!result.ok) {
				// Illegal action: tell only the acting socket; state is untouched.
				socket.send(JSON.stringify({ type: 'error', message: result.error }));
			}
		} else if (parsed.type === 'snapshot-request') {
			this.sendState(socket, await this.currentState());
		}
	}

	async webSocketClose(socket: WebSocket): Promise<void> {
		socket.close(1000, 'Closed');
		await this.broadcastRosterOrPresence(socket);
		this.ctx.waitUntil(this.syncWaitingRoom());
		// A tab that dies on its owner's turn must still reach them: re-run the turn
		// push now that the socket is gone (excluded explicitly — the runtime may not
		// have dropped it from `getWebSockets()` yet). The signature claim makes this
		// a no-op when that turn was already pushed.
		const state = await this.currentState();
		if (state) this.pushTurn(toWireState(state), '', socket);
	}

	webSocketError(socket: WebSocket): void {
		socket.close(1011, 'Reconnect');
	}

	/**
	 * Fired when the earliest persisted deadline passes. Idempotent and ordered:
	 * reclaim the Discord room, then the persisted state, then schedule whatever
	 * deadline is left. Channel expiry is channel cleanup only: it must never
	 * declare an unfinished draft finished. Draft completion is owned by the
	 * engine/finish paths; retention owns abandoned rows.
	 */
	async alarm(): Promise<void> {
		const now = Date.now();
		const draftId = this.ctx.id.name ?? '';
		const channelAt = await this.ctx.storage.get<number>(CHANNEL_DELETE_AT_KEY);
		const stateAt = await this.ctx.storage.get<number>(STATE_DELETE_AT_KEY);
		const retryAt = await this.ctx.storage.get<number>(PUSH_RETRY_AT_KEY);

		let bindingCleared = false;
		if (channelAt !== undefined && now >= channelAt) {
			bindingCleared = await this.expireChannel(draftId);
			await this.ctx.storage.delete(CHANNEL_DELETE_AT_KEY);
		}
		if (stateAt !== undefined && now >= stateAt) {
			await this.ctx.storage.deleteAll();
			this.state = undefined;
		}
		// A push failed earlier: retry it now that its deadline has elapsed. A
		// second failure re-arms (until `PUSH_MAX_ATTEMPTS`); the binding is reloaded
		// in case this DO hibernated since the failure.
		if (retryAt !== undefined && now >= retryAt) {
			await this.ctx.storage.delete(PUSH_RETRY_AT_KEY);
			const state = await this.currentState();
			if (state && !bindingCleared) {
				await this.getBinding(draftId);
				await this.runRoomPush(toWireState(state));
			}
		}
		await this.scheduleAlarm();
	}

	/**
	 * Delete the bound Discord channel (if any) and drop its binding row. Returns
	 * whether a binding existed. 2xx/404 = done; 403 = bot lost access, give up but
	 * still drop the row; anything else throws so the alarm retries the whole reap.
	 */
	private async expireChannel(draftId: string): Promise<boolean> {
		const binding = await getBindingByDraft(this.bindingDb(), draftId);
		if (!binding) return false;
		const res = await discordApi(this.env, `/channels/${binding.channelId}`, {
			method: 'DELETE'
		});
		if (!res.ok && res.status !== 404 && res.status !== 403) {
			throw new Error(`Discord deleteChannel ${binding.channelId} → ${res.status}`);
		}
		if (res.status === 403) {
			console.error(
				JSON.stringify({ event: 'discord-channel-delete-forbidden', channelId: binding.channelId })
			);
		}
		await clearBinding(this.bindingDb(), binding.channelId);
		this.discordBinding = null;
		return true;
	}
}

/** Columns needed by the socket-admission rule (`fetch`). */
interface AdmissionRow {
	status: string | null;
	number_of_players: number | null;
	participants: string | null;
	draft_method: string | null;
}

/**
 * Rebuild the full-card `DraftState` from the slim wire snapshot. Card bodies are
 * never persisted, so every entry hydrates to an `{ id, index }` ref — the engine
 * only keys by `index`, so this is behaviour-preserving.
 */
function hydrateState(wire: WireState): DraftState {
	const full = (w: WireCard): EngineCard =>
		w.isFree ? { id: w.id, index: w.index, isFree: true } : { id: w.id, index: w.index };
	const draftedDecks = wire.draftedDecks.map((deck) => deck.map(full));
	const picksMade = wire.picksMade ?? draftedDecks.map((deck) => deck.length);
	let roundPicks = wire.roundPicks ?? 0;
	if (wire.roundPicks === undefined && wire.draftMethod === 'rochester') {
		const plan = rochesterPlan(wire.numberOfPlayers, wire.packSize, wire.draftedDeckSize);
		const before = picksBeforeRound(plan, wire.currentRound ?? 0);
		const completed = picksMade.length > 0 ? Math.min(...picksMade) - before : 0;
		roundPicks = Math.max(0, Math.min(plan.picksPerRound[wire.currentRound ?? 0] ?? 0, completed));
	}
	return {
		...wire,
		deck: wire.deck.map(full),
		piles: wire.piles.map((pile) => pile.map(full)),
		rounds: wire.rounds.map((round) => round.map((pack) => pack.map(full))),
		grid: wire.grid.map((row) => row.map((card) => (card ? full(card) : null))),
		draftedDecks,
		bundles: Object.fromEntries(
			Object.entries(wire.bundles ?? {}).map(([index, cards]) => [index, cards.map(full)])
		) as Record<number, EngineCard[]>,
		freeCards: (wire.freeCards ?? []).map(full),
		picksMade,
		roundPicks,
		skipNext: wire.skipNext ?? wire.participants.map(() => false),
		skippingPlayers: wire.skippingPlayers ?? []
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
