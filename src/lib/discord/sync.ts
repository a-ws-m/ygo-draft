/**
 * Push a draft's current state into its bound Discord message (the room's single
 * turn/results message). Called from the `DraftRoom` Durable Object on every
 * state change — a *web* pick refreshes the Discord room and can @mention the
 * next player, so the bot is never the only writer.
 *
 * The body is wrapped end-to-end: a stale Discord message is cosmetic (the next
 * interaction reconciles), so a sync failure must never surface as a failed
 * draft action. No `$app/env/private` import — this runs in the DO via
 * `process.env` (see `render.webUrlFor`).
 *
 * Resolves `true` when the room has a live message afterwards (created or
 * patched), `false` when it does not — so the caller can retry a push that left
 * the room without its only controls. Never throws.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { getCardMeta, setBindingMessage, type Binding } from './data.ts';
import {
	cardIdsWithBundles,
	renderAnnouncement,
	renderResults,
	renderRochesterPack,
	renderTurn,
	renderWinstonPile,
	webUrlFor,
	type DraftSummary,
	type RenderCtx
} from './render.ts';
import { discordApi, multipartMessage } from './rest.ts';
import { GRID_FILENAME, composeDraftImage } from './grid-image.ts';
import { customId } from './commands.ts';
import { recordError } from './diagnostics.ts';
import { ButtonStyle, ComponentType, type InteractionCallbackData } from './types.ts';
import { createDb } from '../server/db/index.ts';
import { account, drafts, publicCubes, user } from '../server/db/schema.ts';
import { currentPackFor, type WireCard, type WireState } from '../../../worker/draft-engine.ts';

export async function syncDraftMessage(
	env: Env,
	binding: Binding,
	state: WireState
): Promise<boolean> {
	try {
		const db = createDb(env.DB);
		const cardMeta = await getCardMeta(db, collectCardIds(state), state.draftId);

		// One linked snowflake per participant, in order — the renderers mention by
		// index. A room has ≤10 participants, so a single `IN` query replaces a
		// per-participant lookup while preserving the order exactly.
		const snowflakes = await discordSnowflakesFor(db, state.participants);
		const mentions = state.participants.map((userId) => {
			const snowflake = snowflakes.get(userId);
			return snowflake ? `<@${snowflake}>` : '';
		});

		const ctx: RenderCtx = {
			cardMeta,
			mentions,
			// Rochester mentions everyone (it ignores this); other methods mention the actor.
			currentMention: mentions[state.currentPlayer] ?? '',
			draftId: state.draftId,
			webUrl: webUrlFor(state.draftId, state.draftMethod)
		};

		// The composed board is the turn message's only image (grid only; rochester's
		// pack is the ephemeral, winston's pile is the DM). Composing is a cache read
		// when the board is unchanged, so it always runs when a board exists.
		const target = state.finished ? null : gridTarget(state);
		const composed = target
			? await composeDraftImage(env, state.draftId, target.cardIds, target.columns)
			: null;
		const hasImage = !!composed;
		// An unchanged re-push (the ensure-on-connect path re-runs this on every
		// reload) keeps the existing attachment: a JSON PATCH listing it, no upload.
		const retain =
			hasImage &&
			binding.messageId !== null &&
			binding.attachmentId !== null &&
			binding.attachmentHash === composed.hash;
		const data = state.finished
			? renderResults(state, ctx)
			: renderTurn(state, ctx, hasImage ? { filename: GRID_FILENAME } : undefined);

		// A changed board uploads `files[0]` as slot 0; a retain lists the existing
		// attachment; a text-only message strips any stale one (`[]`), since a PATCH
		// that omits `attachments` keeps whatever the message already had.
		const uploadData = { ...data, attachments: [{ id: 0, filename: GRID_FILENAME }] };
		const retainData = {
			...data,
			attachments: [{ id: binding.attachmentId, filename: GRID_FILENAME }]
		};
		const plainData = binding.attachmentId !== null ? { ...data, attachments: [] } : data;
		const upload = () =>
			multipartMessage(uploadData, { filename: GRID_FILENAME, bytes: composed!.bytes });

		let res: Response;
		if (binding.messageId) {
			const body = !hasImage
				? JSON.stringify(plainData)
				: retain
					? JSON.stringify(retainData)
					: upload();
			res = await discordApi(env, `/channels/${binding.channelId}/messages/${binding.messageId}`, {
				method: 'PATCH',
				body
			});
			// Mod deleted the message (and its attachment): re-POST once, uploading fresh.
			if (res.status === 404) {
				res = await discordApi(env, `/channels/${binding.channelId}/messages`, {
					method: 'POST',
					body: hasImage ? upload() : JSON.stringify(plainData)
				});
			}
		} else {
			// The first turn message is created by this push, not by a handler.
			res = await discordApi(env, `/channels/${binding.channelId}/messages`, {
				method: 'POST',
				body: hasImage ? upload() : JSON.stringify(plainData)
			});
		}
		if (!res.ok) return false;

		const message = (await res.json().catch(() => null)) as {
			id?: string;
			attachments?: { id?: string }[];
		} | null;
		const messageId = message?.id ?? binding.messageId;
		// Record the live message id and the attachment it now carries, so the next
		// push can retain it instead of re-uploading.
		if (messageId) {
			await setBindingMessage(
				db,
				binding.channelId,
				messageId,
				hasImage ? (retain ? binding.attachmentId : (message?.attachments?.[0]?.id ?? null)) : null,
				hasImage ? composed!.hash : null
			);
		}
		return true;
	} catch (err) {
		console.error(
			JSON.stringify({ event: 'discord-sync-failed', draftId: state.draftId, err: String(err) })
		);
		// Persist it too: this catch is why a silent D1 failure took a live bug to find.
		try {
			await recordError(createDb(env.DB), 'sync-failed', err, { draftId: state.draftId });
		} catch {
			/* diagnostics must never throw */
		}
		return false;
	}
}

/**
 * The live grid board as row-major card ids + a column count, or null when this
 * message has no board image (winston, rochester, async, or an empty grid).
 * `refillGrid` fills the board row-major, so any exhausted cells are nulls at the
 * tail — flattening and dropping them keeps every remaining card in its own cell.
 */
function gridTarget(state: WireState): { cardIds: number[]; columns: number } | null {
	if (state.draftMethod !== 'grid') return null;
	const columns = state.grid.length;
	if (columns === 0) return null;
	const cardIds = state.grid
		.flat()
		.filter((card): card is WireCard => card !== null)
		.map((c) => c.id);
	return cardIds.length ? { cardIds, columns } : null;
}

/**
 * The linked Discord snowflake per participant id, in one D1 query. A room has
 * ≤10 participants, well under D1's bound-param cap; unlinked ids are simply
 * absent from the map.
 */
async function discordSnowflakesFor(
	db: ReturnType<typeof createDb>,
	userIds: string[]
): Promise<Map<string, string>> {
	if (userIds.length === 0) return new Map();
	const rows = await db
		.select({ userId: account.userId, accountId: account.accountId })
		.from(account)
		.where(and(eq(account.providerId, 'discord'), inArray(account.userId, userIds)));
	return new Map(rows.map((r) => [r.userId, r.accountId]));
}

/**
 * Every card id the **room** renderers might name: current deck, grid and
 * results. Winston pile ids are deliberately omitted — the room turn message
 * never renders a pile (`winstonTurn` names it only), and the DM path
 * (`syncWinstonPileDm`) collects its own pile ids.
 */
function collectCardIds(state: WireState): number[] {
	const ids = new Set<number>();
	const add = (card: WireCard | null | undefined) => {
		if (card) ids.add(card.id);
	};
	state.deck.forEach(add);
	state.rounds.forEach((round) => round.forEach((pack) => pack.forEach(add)));
	state.grid.forEach((row) => row.forEach(add));
	state.draftedDecks.forEach((deck) => deck.forEach(add));
	Object.values(state.bundles ?? {}).forEach((cards) => cards.forEach(add));
	return [...ids];
}

/**
 * Refresh a **waiting** draft's public announcement (seat count) and post a join
 * notice for every newly-seen participant. `known` is the set of ids already
 * announced (persisted by the DO under `waitingJoiners`); the returned array is
 * the merged set to persist. The count unions `participants` (Discord-declared
 * joins) read from D1 with `presence` (connected sockets) — the `DraftRoom` DO is
 * the only observer of both. Never throws: a stale announcement is cosmetic.
 */
export async function syncWaitingRoom(
	env: Env,
	binding: Binding,
	presence: string[],
	known: string[]
): Promise<string[]> {
	const next = [...known];
	try {
		const db = createDb(env.DB);
		const [draft] = await db
			.select({
				participants: drafts.participants,
				numberOfPlayers: drafts.numberOfPlayers,
				draftMethod: drafts.draftMethod,
				poolSize: drafts.poolSize,
				numberOfPiles: drafts.numberOfPiles,
				packSize: drafts.packSize,
				draftedDeckSize: drafts.draftedDeckSize,
				picksPerPack: drafts.picksPerPack,
				name: drafts.name,
				cubeName: publicCubes.name
			})
			.from(drafts)
			.leftJoin(publicCubes, eq(drafts.sourceCubeId, publicCubes.id))
			.where(eq(drafts.id, binding.draftId))
			.limit(1);
		if (!draft) return next;

		const joined = [...new Set([...(draft.participants ?? []), ...presence])];
		const method = draft.draftMethod ?? '';
		const summary: DraftSummary = {
			method,
			players: draft.numberOfPlayers ?? 0,
			poolSize: draft.poolSize,
			piles: draft.numberOfPiles,
			packSize: draft.packSize,
			deckSize: draft.draftedDeckSize,
			picksPerPack: draft.picksPerPack,
			cubeName: draft.cubeName,
			name: draft.name
		};

		if (binding.announcementChannelId && binding.announcementMessageId) {
			await discordApi(
				env,
				`/channels/${binding.announcementChannelId}/messages/${binding.announcementMessageId}`,
				{
					method: 'PATCH',
					body: JSON.stringify(
						renderAnnouncement(binding.draftId, webUrlFor(binding.draftId, method), summary, {
							joined: joined.length,
							total: draft.numberOfPlayers ?? 0
						})
					)
				}
			);
		}

		// Announce anyone the DO has not seen before — deduped across reconnects.
		const seats = { joined: joined.length, total: draft.numberOfPlayers ?? 0 };
		const seen = new Set(next);
		for (const id of joined) {
			if (seen.has(id)) continue;
			await announceJoin(env, db, binding, id, seats);
			next.push(id);
		}
	} catch (err) {
		console.error(
			JSON.stringify({
				event: 'discord-waiting-sync-failed',
				draftId: binding.draftId,
				err: String(err)
			})
		);
		try {
			await recordError(createDb(env.DB), 'waiting-sync-failed', err, {
				draftId: binding.draftId
			});
		} catch {
			/* diagnostics must never throw */
		}
	}
	return next;
}

/**
 * Post `**<display name>** joined the draft — **joined/total players**.` into the
 * room. When the room is full the notice also carries a Start button, so the
 * room itself offers the action; the handler still refuses non-creators privately.
 */
async function announceJoin(
	env: Env,
	db: ReturnType<typeof createDb>,
	binding: Binding,
	userId: string,
	seats: { joined: number; total: number }
): Promise<void> {
	const [row] = await db.select({ name: user.name }).from(user).where(eq(user.id, userId)).limit(1);
	const body: InteractionCallbackData = {
		content: `**${row?.name || 'A player'}** joined the draft — **${seats.joined}/${seats.total} players**.`
	};
	if (seats.total > 0 && seats.joined >= seats.total) {
		body.components = [
			{
				type: ComponentType.ACTION_ROW,
				components: [
					{
						type: ComponentType.BUTTON,
						style: ButtonStyle.PRIMARY,
						label: 'Start',
						custom_id: customId.start(binding.draftId)
					}
				]
			}
		];
	}
	await discordApi(env, `/channels/${binding.channelId}/messages`, {
		method: 'POST',
		body: JSON.stringify(body)
	});
}

/**
 * POST a fresh DM message set and drop the previous one. A fresh POST is what
 * makes Discord **notify** — a PATCH is silent — so every private DM uses this.
 * `prev` is the player's stored channel/message ids; `ok` carries the new ids.
 */
async function postFreshDmSet(
	env: Env,
	snowflake: string,
	prev: { channelId?: string; messageIds?: string[] },
	payloads: InteractionCallbackData[]
): Promise<{ ok: true; channelId: string; messageIds: string[] } | { ok: false; reason: string }> {
	const channelId = prev.channelId ?? (await ensureDmChannel(env, snowflake));
	if (!channelId) return { ok: false, reason: 'no dm channel' };

	const messageIds: string[] = [];
	for (const payload of payloads) {
		const posted = await postDm(env, channelId, JSON.stringify(payload));
		if (!posted) return { ok: false, reason: 'post failed' };
		messageIds.push(posted.messageId);
	}
	// Best-effort: drop the previous set so the DM shows only the newest one.
	for (const messageId of prev.messageIds ?? []) {
		await discordApi(env, `/channels/${channelId}/messages/${messageId}`, { method: 'DELETE' });
	}
	return { ok: true, channelId, messageIds };
}

/**
 * Push the current winston player their pile by **DM** as a fresh message (so
 * Discord notifies). `prev` is the player's stored DM channel/message ids; `ok`
 * carries the new ids. Any failure — DMs closed (`50007`, a 403), no mutual guild
 * (`50278`) — is returned so the caller can warn in the room. Never throws.
 */
export async function syncWinstonPileDm(
	env: Env,
	state: WireState,
	snowflake: string,
	prev: { channelId?: string; messageIds?: string[] }
): Promise<{ ok: true; channelId: string; messageIds: string[] } | { ok: false; reason: string }> {
	try {
		const db = createDb(env.DB);
		const pile = state.piles[state.currentPileIndex] ?? [];
		const cardMeta = await getCardMeta(db, cardIdsWithBundles(pile, state.bundles), state.draftId);
		const ctx: RenderCtx = {
			cardMeta,
			bundles: state.bundles,
			bundleSkipTurn: state.draftMethod === 'rochester' && state.bundleSkipTurn,
			mentions: [],
			currentMention: '',
			draftId: state.draftId,
			webUrl: webUrlFor(state.draftId, state.draftMethod)
		};
		return await postFreshDmSet(env, snowflake, prev, [renderWinstonPile(state, ctx)]);
	} catch (err) {
		return { ok: false, reason: String(err) };
	}
}

/**
 * Deliver a rochester player their current pack by **DM** as a fresh message set
 * (the point is a notification). Every message the renderer returns is POSTed (a
 * >10-card pack is split). `prev` is the player's stored DM channel/message ids;
 * `ok` carries the new ids. Never throws.
 */
export async function syncRochesterPackDm(
	env: Env,
	state: WireState,
	playerIndex: number,
	snowflake: string,
	prev: { channelId?: string; messageIds?: string[] }
): Promise<{ ok: true; channelId: string; messageIds: string[] } | { ok: false; reason: string }> {
	try {
		const db = createDb(env.DB);
		const pack = currentPackFor(state, playerIndex) ?? [];
		const cardMeta = await getCardMeta(db, cardIdsWithBundles(pack, state.bundles), state.draftId);
		const ctx: RenderCtx = {
			cardMeta,
			bundles: state.bundles,
			bundleSkipTurn: state.draftMethod === 'rochester' && state.bundleSkipTurn,
			mentions: [],
			currentMention: '',
			draftId: state.draftId,
			webUrl: webUrlFor(state.draftId, state.draftMethod)
		};
		return await postFreshDmSet(env, snowflake, prev, renderRochesterPack(pack, ctx));
	} catch (err) {
		return { ok: false, reason: String(err) };
	}
}

/**
 * Nudge whoever's turn it is in a grid draft by **DM** — the board stays in the
 * room; the DM is just "it's your turn" + a deep link. Fresh message set. Never throws.
 */
export async function syncGridTurnDm(
	env: Env,
	state: WireState,
	snowflake: string,
	prev: { channelId?: string; messageIds?: string[] }
): Promise<{ ok: true; channelId: string; messageIds: string[] } | { ok: false; reason: string }> {
	try {
		const payload: InteractionCallbackData = {
			content: `It’s your turn — take a row or column: ${webUrlFor(state.draftId, state.draftMethod)}`
		};
		return await postFreshDmSet(env, snowflake, prev, [payload]);
	} catch (err) {
		return { ok: false, reason: String(err) };
	}
}

/** Create (or return, idempotently) the bot↔user DM channel. */
async function ensureDmChannel(env: Env, snowflake: string): Promise<string | null> {
	const res = await discordApi(env, '/users/@me/channels', {
		method: 'POST',
		body: JSON.stringify({ recipient_id: snowflake })
	});
	if (!res.ok) return null;
	const channel = (await res.json()) as { id?: string };
	return channel.id ?? null;
}

/** POST a message into a DM channel, returning the new ids or null on failure. */
async function postDm(
	env: Env,
	channelId: string,
	payload: string
): Promise<{ ok: true; channelId: string; messageId: string } | null> {
	const res = await discordApi(env, `/channels/${channelId}/messages`, {
		method: 'POST',
		body: payload
	});
	if (!res.ok) return null;
	const message = (await res.json()) as { id?: string };
	return message.id ? { ok: true, channelId, messageId: message.id } : null;
}

/**
 * PATCH the public announcement into its *started* state (Start button dropped).
 * Called by the `DraftRoom` DO once `start` has run; `summary` is resolved from the
 * same D1 read that `start` already does. Never throws.
 */
export async function syncAnnouncementStarted(
	env: Env,
	binding: Binding,
	state: WireState,
	summary: DraftSummary
): Promise<void> {
	try {
		if (!binding.announcementChannelId || !binding.announcementMessageId) return;
		await discordApi(
			env,
			`/channels/${binding.announcementChannelId}/messages/${binding.announcementMessageId}`,
			{
				method: 'PATCH',
				body: JSON.stringify(
					renderAnnouncement(
						binding.draftId,
						webUrlFor(binding.draftId, state.draftMethod),
						summary,
						{ joined: state.participants.length, total: state.numberOfPlayers },
						true
					)
				)
			}
		);
	} catch (err) {
		console.error(
			JSON.stringify({
				event: 'discord-announcement-start-failed',
				draftId: binding.draftId,
				err: String(err)
			})
		);
		try {
			await recordError(createDb(env.DB), 'announcement-start-failed', err, {
				draftId: binding.draftId
			});
		} catch {
			/* diagnostics must never throw */
		}
	}
}
