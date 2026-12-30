/**
 * Discord interaction handlers. The route verifies and dispatches; everything
 * domain-shaped lives here. Handlers never edit the room's turn/results message
 * — Lane E's DO-side sync push is its single writer. The `DraftRoom` DO likewise
 * owns the public announcement's seat count after create; handlers render that
 * announcement once and own every ephemeral reply.
 */
import { env, waitUntil } from 'cloudflare:workers';
import { and, eq, ne, or, sql } from 'drizzle-orm';
import { getDb, type Db } from '#lib/server/db/index.ts';
import { cubes, discordBindings, drafts, publicCubes, user } from '#lib/server/db/schema.ts';
import { createDraft, MIN_DRAFTED_DECK_SIZE } from '#lib/server/draft-create.ts';
import { startDraft } from '#lib/server/draft-start.ts';
import { ORIGIN } from '#lib/content/guides.ts';
import { convertToYdk, localTimestamp, toYdke } from '#lib/utils/ydkExporter.ts';
import { buildDraftPayload, type DraftPayloadInput } from '#lib/utils/draftCreator.ts';
import { rochesterPlan } from '#lib/utils/rochester.ts';
import type { CubeInput } from '#lib/api/types.ts';
import { currentPackFor, type DraftAction, type WireState } from '../../../worker/draft-engine.ts';
import {
	ApplicationCommandOptionType,
	ButtonStyle,
	ComponentType,
	InteractionResponseType,
	InteractionType,
	MessageFlags,
	type DiscordCommandOption,
	type DiscordInteraction,
	type InteractionCallbackData
} from './types.ts';
import {
	parseCustomId,
	createSelectId,
	type CreateSelectOptions,
	type ParsedCustomId
} from './commands.ts';
import { resolveDiscordUser, discordUserIdFor } from './identity.ts';
import { searchCubes, CUBE_CHOICE_LIMIT, type CubeChoice, type CubeSource } from './cube-search.ts';
import {
	getBinding,
	getBindingByDraft,
	getCardMeta,
	getCubeCards,
	getDraft,
	setBinding,
	setBindingAnnouncement,
	type Binding
} from './data.ts';
import {
	addChannelMember,
	createPrivateChannel,
	deleteChannel,
	removeChannelMember
} from './channels.ts';
import { announceLfg, LFG_CHANNEL_ID } from './announce.ts';
import {
	cardIdsWithBundles,
	renderAnnouncement,
	renderRochesterPack,
	webUrlFor,
	type DraftSummary,
	type RenderCtx
} from './render.ts';
import { channelMessage, deferredMessage, ephemeralMessage } from './respond.ts';
import { createFollowup, createFollowupWithFile, discordApi, editOriginal } from './rest.ts';
import { recordError, recordStage } from './diagnostics.ts';

const authBase = () => process.env.BETTER_AUTH_URL || ORIGIN;

const note = (content: string): InteractionCallbackData => ({ content });

// Idle windows, mirroring the DO's IDLE_MS / ASYNC_IDLE_MS.
const IDLE_MS = 24 * 60 * 60 * 1000;
const ASYNC_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
const idleMsFor = (method: string | null | undefined) =>
	method === 'asynchronous' ? ASYNC_IDLE_MS : IDLE_MS;

// Mirrors `DraftForm.svelte`'s grid limits. The Discord renderer caps at 25 buttons
// / 10 embeds, so a grid larger than 5 is creatable via `/draft create` but unplayable.
const MIN_GRID_SIZE = 2;
const MAX_GRID_SIZE = 5;

/** How the route should ack: inline, or one of the two deferral flavors. */
export type InteractionPlan = 'inline' | 'defer-ephemeral' | 'defer-update';

export function planInteraction(interaction: DiscordInteraction): InteractionPlan {
	const sub = subcommand(interaction);
	if (sub === 'create') return 'inline';
	if (sub === 'start') return 'defer-ephemeral';
	// `/draft join` awaits `addChannelMember`, whose 429 path sleeps — too slow for
	// the 3s ack, so defer ephemerally and finish through `handleDeferred`.
	if (sub === 'join') return 'defer-ephemeral';
	const parsed = component(interaction);
	if (parsed?.kind === 'ydk') return 'defer-ephemeral';
	if (parsed?.kind === 'start') return 'defer-ephemeral';
	// "Open your pack" awaits the room's `getState` DO RPC plus card-meta D1; when
	// the room is still settling right after `start`, that can blow the 3s ack, so
	// defer ephemerally and deliver the pack as a followup.
	if (parsed?.kind === 'rochester-open') return 'defer-ephemeral';
	// The deck code comes from D1 (no DO call), so it fits the 3s ack inline.
	if (parsed?.kind === 'deck-code') return 'inline';
	// The create picker is ephemeral, so its selection acknowledges with a message update.
	if (parsed?.kind === 'create-select') return 'defer-update';
	if (parsed?.kind === 'join') return 'defer-update';
	return 'inline';
}

/** Answer an interaction inline (returns the response the route sends). */
export async function handleInline(
	interaction: DiscordInteraction,
	applicationId: string
): Promise<Response> {
	const sub = subcommand(interaction);
	const db = getDb();
	if (sub) {
		if (sub === 'create') {
			// Refuse privately *before* deferring: a public defer would post a visible
			// placeholder, and an unlinked caller must create no draft, room or binding.
			const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
			if (!userId) return channelMessage(signInNotice(), { ephemeral: true });
			// No cube given -> the deferred reply becomes an ephemeral picker; with a
			// cube, defer publicly so the announcement can replace the placeholder.
			const hasCube = !!stringOption(commandOptions(interaction), 'cube');
			waitUntil(handleDeferred(interaction, applicationId));
			return deferredMessage(!hasCube);
		}
		if (sub === 'link') return linkCommand(db, interaction);
		if (sub === 'status') return statusCommand(db, interaction);
		return ephemeralMessage('Unknown command.');
	}

	const parsed = component(interaction);
	if (!parsed) return ephemeralMessage('Unsupported interaction.');
	if (parsed.kind === 'winston' || parsed.kind === 'grid' || parsed.kind === 'rochester-pick')
		return pick(interaction, parsed);
	if (parsed.kind === 'deck-code') return deckCodeReply(db, interaction, parsed.draftId);
	return ephemeralMessage('Unsupported interaction.');
}

/**
 * Finish a deferred operation (create/start/ydk/join-button) via REST.
 * Every reply must be awaited — `void`-ed replies are cancelled when
 * `handleDeferred` resolves (and `waitUntil` stops tracking them).
 */
export async function handleDeferred(
	interaction: DiscordInteraction,
	applicationId: string
): Promise<void> {
	try {
		const sub = subcommand(interaction);
		if (sub === 'create') return await createCommand(interaction, applicationId);
		if (sub === 'start') return await startCommand(interaction, applicationId);
		if (sub === 'join') {
			const binding = await getBinding(getDb(), interaction.channel_id ?? '');
			if (!binding)
				return complete(
					interaction,
					applicationId,
					note('This channel isn’t a draft room. Use the Join button on the announcement.')
				);
			// viaButton=true routes every reply through an ephemeral followup, which is
			// the only shape available after an ephemeral defer (the `@original` placeholder
			// of a deferred command is invisible until edited).
			await join(interaction, applicationId, binding.draftId, true);
			return;
		}
		const parsed = component(interaction);
		if (parsed?.kind === 'create-select')
			return await createSelect(interaction, applicationId, parsed.options);
		if (parsed?.kind === 'ydk')
			return await ydkFollowup(interaction, applicationId, parsed.draftId);
		if (parsed?.kind === 'start')
			return await startButton(interaction, applicationId, parsed.draftId);
		if (parsed?.kind === 'rochester-open')
			return await rochesterPack(interaction, applicationId, parsed.draftId);
		if (parsed?.kind === 'join') await join(interaction, applicationId, parsed.draftId, true);
	} catch (e) {
		const kind = subcommand(interaction) ?? component(interaction)?.kind ?? 'unknown';
		console.error(`Discord deferred handler failed (${kind})`, e);
		try {
			await recordError(getDb(), kind, e, {
				subcommand: subcommand(interaction),
				customId: interaction.data?.custom_id
			});
		} catch (diag) {
			console.error('Discord diagnostics failed', diag);
		}
		// Every deferred interaction must end with an edit/followup, or Discord spins
		// "thinking" until the token dies. `@original` for a component IS the message it
		// is attached to (e.g. a Join button's public announcement), so components get
		// an ephemeral followup instead of clobbering it. Never let the fallback throw.
		const failure = note('Something went wrong. Please try again.');
		try {
			if (interaction.type === InteractionType.MESSAGE_COMPONENT)
				await createFollowup(env, applicationId, interaction.token, {
					...failure,
					flags: MessageFlags.EPHEMERAL
				});
			else await complete(interaction, applicationId, failure);
		} catch (fallback) {
			console.error('Discord deferred fallback reply failed', fallback);
		}
	}
}

/**
 * Finish a deferred interaction. A **public** defer — or a component message
 * update — is completed by editing `@original`. An **ephemeral** defer must be
 * completed with an ephemeral *followup*: editing the invisible placeholder of an
 * ephemeral defer never appears, so Discord would sit on "thinking" forever.
 */
async function complete(
	interaction: DiscordInteraction,
	applicationId: string,
	data: InteractionCallbackData
): Promise<void> {
	if (ephemeralDefer(interaction)) {
		await createFollowup(env, applicationId, interaction.token, {
			...data,
			// OR, don't overwrite: a components-v2 reply (e.g. a >10-card pack)
			// carries its own flag bit that must survive the ephemeral flag.
			flags: (data.flags ?? 0) | MessageFlags.EPHEMERAL
		});
		return;
	}
	await editOriginal(env, applicationId, interaction.token, data);
}

/**
 * Was this interaction deferred *ephemerally*? `/draft create` defers publicly
 * when a cube is given and privately (the cube picker) when it is not; every other
 * deferral matches its plan.
 */
function ephemeralDefer(interaction: DiscordInteraction): boolean {
	if (subcommand(interaction) === 'create')
		return !stringOption(commandOptions(interaction), 'cube');
	return planInteraction(interaction) === 'defer-ephemeral';
}

// ── Commands ─────────────────────────────────────────────────────────────────

/**
 * `cube` autocomplete: rank the caller's cubes and answer inline. Discord needs
 * the reply within 3s, so this is a single D1 query with no Discord REST call.
 */
export async function handleAutocomplete(interaction: DiscordInteraction): Promise<Response> {
	const db = getDb();
	const options = commandOptions(interaction);
	const focused = options.find((o) => o.focused);
	if (focused?.name !== 'cube') return autocompleteResponse([]);

	const q = typeof focused.value === 'string' ? focused.value : '';
	const source = parseSource(stringOption(options, 'source'));
	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	const choices = await searchCubes(db, userId, { q, source, limit: CUBE_CHOICE_LIMIT });
	return autocompleteResponse(choices);
}

function autocompleteResponse(choices: CubeChoice[]): Response {
	return Response.json({
		type: InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE,
		data: { choices }
	});
}

async function linkCommand(db: Db, interaction: DiscordInteraction): Promise<Response> {
	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	if (!userId) return channelMessage(signInNotice(), { ephemeral: true });
	const [row] = await db.select({ name: user.name }).from(user).where(eq(user.id, userId)).limit(1);
	return ephemeralMessage(`Linked as ${row?.name ?? 'your account'}.`);
}

async function statusCommand(db: Db, interaction: DiscordInteraction): Promise<Response> {
	const binding = await getBinding(db, interaction.channel_id ?? '');
	if (!binding) return ephemeralMessage('This channel isn’t a draft room.');
	const draft = await getDraft(db, binding.draftId);
	if (!draft) return ephemeralMessage('That draft no longer exists.');
	const seats = `${(draft.participants ?? []).length}/${draft.numberOfPlayers ?? 0}`;
	return channelMessage(
		note(
			`**${draft.name || 'Draft'}** — ${draft.draftMethod}, ${draft.status}, ${seats} players.\n` +
				webUrlFor(draft.id, draft.draftMethod ?? '')
		),
		{ ephemeral: true }
	);
}

/** `/draft create`: private room + public announcement in the invoking channel. */
async function createCommand(
	interaction: DiscordInteraction,
	applicationId: string
): Promise<void> {
	const db = getDb();

	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	if (!userId) return complete(interaction, applicationId, signInNotice());

	const opts = createOptions(commandOptions(interaction));
	if (!opts.method || !opts.players)
		return complete(interaction, applicationId, note('Missing required options.'));

	// No cube: show the ephemeral shortlist picker instead (this defer was ephemeral).
	if (!opts.cube) {
		const choices = await searchCubes(db, userId, {
			source: opts.source,
			limit: CUBE_CHOICE_LIMIT
		});
		return complete(interaction, applicationId, cubePicker(opts, choices));
	}
	await createFromCube(db, interaction, applicationId, userId, opts.cube, opts);
}

/** The create picker's selection: create with the chosen cube + the picker's options. */
async function createSelect(
	interaction: DiscordInteraction,
	applicationId: string,
	options: CreateSelectOptions
): Promise<void> {
	const db = getDb();
	const cubeId = interaction.data?.values?.[0];
	if (!cubeId) return complete(interaction, applicationId, note('No cube selected.'));

	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	if (!userId) return complete(interaction, applicationId, signInNotice());

	await createFromCube(db, interaction, applicationId, userId, cubeId, options);
}

/** Shared create path (command with a cube, or a picker selection). */
async function createFromCube(
	db: Db,
	interaction: DiscordInteraction,
	applicationId: string,
	userId: string,
	cubeArg: string,
	opts: CreateOptions
): Promise<void> {
	const token = interaction.token;
	const guildId = interaction.guild_id!;
	const snowflake = discordSnowflake(interaction);
	await recordStage(db, 'create:id-resolved', { userId });

	const cube = await resolveCube(db, cubeArg);
	if (!cube) return complete(interaction, applicationId, note(`No cube named “${cubeArg}”.`));
	const poolCount = cube.cards.filter(
		(card) => !card.is_free && card.bundle_parent_index == null
	).length;
	await recordStage(db, 'create:cube-resolved', { cubeId: cube.id, cards: poolCount });

	const cards = await payloadCube(db, cube.cards);
	const payload = buildDraftPayload(cards, draftPayloadInput(opts, cube.id, poolCount));
	await recordStage(db, 'create:payload-built', {
		cubes: payload.cubes.length,
		poolSize: payload.draft.pool_size
	});
	const result = await createDraft(db, payload, userId);
	if (!result.ok) return complete(interaction, applicationId, note(result.error));

	const draftId = result.id;
	await recordStage(db, 'create:draft-inserted', { draftId });
	const draft = await getDraft(db, draftId);
	if (!draft) return complete(interaction, applicationId, note('Draft creation failed.'));

	let channelId: string;
	try {
		({ channelId } = await createPrivateChannel(env, guildId, {
			name: channelName(draft.name, cube.id, draftId),
			creatorSnowflake: snowflake
		}));
	} catch (e) {
		console.error('Discord createPrivateChannel failed', e);
		return complete(
			interaction,
			applicationId,
			note(`Draft created, but its room couldn’t be opened. Play on the web: ${webUrl(draft)}`)
		);
	}
	await recordStage(db, 'create:channel-made', { channelId });

	try {
		await setBinding(db, {
			channelId,
			guildId,
			draftId,
			messageId: null,
			announcementChannelId: null,
			announcementMessageId: null,
			attachmentId: null,
			attachmentHash: null,
			createdBy: userId
		});
	} catch (e) {
		console.error('Discord setBinding failed', e);
		await deleteChannel(env, channelId); // best effort: don't leave a dangling room
		return complete(interaction, applicationId, note('Couldn’t bind the draft room.'));
	}
	await recordStage(db, 'create:bound', { channelId, draftId });

	await touchRoom(draftId, draft.draftMethod);
	await complete(
		interaction,
		applicationId,
		announcement(draft, (draft.participants ?? []).length, cube.name)
	);
	await recordStage(db, 'create:announced', { draftId });
	// Remember where the announcement lives so the DO can refresh its seat count
	// as web joiners appear. Best effort — a failed capture just disables the sync.
	await captureAnnouncement(db, channelId, applicationId, token);
	await recordStage(db, 'create:captured', { draftId });
	// A public draft also gets a one-shot discovery advert in #lfg — unless it was
	// created *in* #lfg, where the announcement already lives and the advert would
	// just duplicate it. The creator gets a private note instead.
	if (opts.public) {
		if (interaction.channel_id === LFG_CHANNEL_ID) {
			await createFollowup(env, applicationId, token, {
				content: 'Created in #lfg, so no separate advert was posted.',
				flags: MessageFlags.EPHEMERAL
			});
		} else {
			await announceLfg(env, draft.id, webUrl(draft), draftSummary(draft, cube.name));
		}
	}
}

/** `/draft start`: creator-only, run inside the room. The turn message is E's. */
async function startCommand(interaction: DiscordInteraction, applicationId: string): Promise<void> {
	const db = getDb();
	const binding = await getBinding(db, interaction.channel_id ?? '');
	if (!binding)
		return complete(interaction, applicationId, note('Run /draft start inside the draft room.'));

	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	if (!userId) return complete(interaction, applicationId, signInNotice());

	const draft = await getDraft(db, binding.draftId);
	if (!draft) return complete(interaction, applicationId, note('That draft no longer exists.'));

	await beginDraft(db, draft, userId, interaction, applicationId);
}

/**
 * The announcement's Start button: creator-only, then the same path as
 * `/draft start`. The button lives in the public channel, so the draft is
 * resolved by the `ds:` custom_id rather than the room.
 */
async function startButton(
	interaction: DiscordInteraction,
	applicationId: string,
	draftId: string
): Promise<void> {
	const db = getDb();
	const binding = await getBindingByDraft(db, draftId);
	if (!binding) return complete(interaction, applicationId, note('This draft has no room yet.'));

	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	if (!userId) return complete(interaction, applicationId, signInNotice());

	if (binding.createdBy && userId !== binding.createdBy)
		return complete(interaction, applicationId, note('Only the draft creator can start it.'));

	const draft = await getDraft(db, draftId);
	if (!draft) return complete(interaction, applicationId, note('That draft no longer exists.'));

	await beginDraft(db, draft, userId, interaction, applicationId);
}

/** Shared start path: `startDraft` computes the roster from D1 + live presence. */
async function beginDraft(
	db: Db,
	draft: typeof drafts.$inferSelect,
	userId: string,
	interaction: DiscordInteraction,
	applicationId: string
): Promise<void> {
	await recordStage(db, 'start:begin', { draftId: draft.id });
	const result = await startDraft(db, env.DRAFT_ROOM, draft.id, userId);
	if (!result.ok) return complete(interaction, applicationId, note(result.error));

	// The DO patched the announcement to its started state; just confirm privately.
	await complete(
		interaction,
		applicationId,
		note('Draft started — the room message will appear shortly.')
	);
}

// ── Join ─────────────────────────────────────────────────────────────────────

/**
 * Add a caller to a draft, creating its Discord room on demand. `viaButton` selects
 * how the reply is delivered: true (the Join button and the deferred `/draft join`
 * command) sends an ephemeral **followup**; false sends an inline ephemeral reply.
 * Either way the public announcement is never clobbered.
 *
 * A draft only gains a room when someone from Discord asks for one: a web-created
 * public draft advertised in #lfg has no binding until this handler runs, so this
 * is where that room is lazily created (race-safe on the draft's unique binding
 * index). A draft that already has a binding skips straight to add/append/reply.
 */
async function join(
	interaction: DiscordInteraction,
	applicationId: string,
	draftId: string,
	viaButton: boolean
): Promise<Response | null> {
	const db = getDb();
	const snowflake = discordSnowflake(interaction);
	const userId = await resolveDiscordUser(db, snowflake);
	if (!userId) return report(interaction, applicationId, viaButton, signInNotice());

	const draft = await getDraft(db, draftId);
	if (!draft)
		return report(interaction, applicationId, viaButton, note('That draft no longer exists.'));
	if (draft.status === 'finished')
		return report(
			interaction,
			applicationId,
			viaButton,
			note(`This draft has finished. Review it on the web: ${webUrl(draft)}`)
		);

	const live = draft.draftMethod !== 'asynchronous';
	const waiting = draft.status === 'waiting';

	// A joined seat must not overflow a draft that is already full on the web,
	// whether this is the first Discord join or the room already exists.
	if (waiting && live && (await waitingRoomFull(draft, userId)))
		return report(interaction, applicationId, viaButton, note('This draft is full.'));

	let binding = await getBindingByDraft(db, draftId);
	if (!binding) {
		binding = await ensureRoom(db, interaction, draft, snowflake);
		if (!binding)
			return report(
				interaction,
				applicationId,
				viaButton,
				note('Couldn’t open the draft room — please try again.')
			);
	}

	try {
		await addChannelMember(env, binding.channelId, snowflake);
	} catch (e) {
		console.error('Discord addChannelMember failed', e);
		return report(interaction, applicationId, viaButton, note('Couldn’t add you to the room.'));
	}

	// Live drafts track seats (atomic append, so a concurrent join is never lost);
	// async drafts are web-only. If a race filled the last seat after the read,
	// undo the channel membership instead of admitting a non-participant.
	if (waiting && live && !(draft.participants ?? []).includes(userId)) {
		const seated = await appendParticipant(db, draftId, userId, draft.numberOfPlayers ?? 0);
		if (!seated) {
			await removeChannelMember(env, binding.channelId, snowflake).catch((e) =>
				console.error('Discord removeChannelMember after full failed', e)
			);
			return report(interaction, applicationId, viaButton, note('This draft is full.'));
		}
	}

	await touchRoom(draftId, draft.draftMethod);
	// The DO is the single writer for the announcement: poke it to re-render the
	// seat count now that the caller is a participant (a no-op once started).
	if (waiting && live) await refreshWaitingRoom(draftId);

	return report(
		interaction,
		applicationId,
		viaButton,
		note(joinReply(draft.status, live, binding.channelId, webUrl(draft)))
	);
}

/** The ephemeral join confirmation, keyed by the draft's state. */
function joinReply(status: string | null, live: boolean, channelId: string, link: string): string {
	if (status === 'active')
		return `Draft in progress — watch in <#${channelId}> or on the web: ${link}`;
	if (live) return `You’re in — <#${channelId}>.`;
	return `Room open — claim your seat on the web: ${link}`;
}

/**
 * Lazily create the private room for a draft that has none (a web-created public
 * draft advertised in #lfg). The unique `discord_bindings.draft_id` index
 * arbitrates a race with a concurrent create/link: the loser deletes the orphan
 * channel it just made, then joins the winner's room. Returns the winning binding.
 */
async function ensureRoom(
	db: Db,
	interaction: DiscordInteraction,
	draft: typeof drafts.$inferSelect,
	snowflake: string
): Promise<Binding | null> {
	await recordStage(db, 'join:ensure-room-start', { draftId: draft.id });
	let channelId: string;
	try {
		({ channelId } = await createPrivateChannel(env, interaction.guild_id ?? '', {
			name: channelName(draft.name, draft.sourceCubeId ?? '', draft.id),
			creatorSnowflake: snowflake
		}));
	} catch (e) {
		console.error('Discord createPrivateChannel failed', e);
		return null;
	}
	await recordStage(db, 'join:channel-made', { draftId: draft.id, channelId });

	// Race-safe: the draft_id unique index means exactly one concurrent insert wins
	// (returns a row); the rest get an empty `returning` and adopt that room.
	const inserted = await db
		.insert(discordBindings)
		.values({
			channelId,
			guildId: interaction.guild_id ?? null,
			draftId: draft.id,
			messageId: null,
			announcementChannelId: null,
			announcementMessageId: null,
			createdBy: draft.createdBy
		})
		.onConflictDoNothing({ target: discordBindings.draftId })
		.returning({ channelId: discordBindings.channelId });
	await recordStage(db, 'join:inserted', { draftId: draft.id, winner: inserted.length > 0 });

	if (inserted.length === 0) {
		// Loser: drop our room, join the winner's.
		await deleteChannel(env, channelId);
		const winner = await getBindingByDraft(db, draft.id);
		if (!winner) return null;
		await addChannelMember(env, winner.channelId, snowflake);
		return winner;
	}

	// Winner: give every already-seated participant access, then post the room's own
	// announcement and record where it lives so the DO can refresh the seat count.
	await grantParticipants(db, draft, channelId);
	await postRoomAnnouncement(db, draft, channelId);
	await recordStage(db, 'join:announced', { draftId: draft.id, channelId });
	return getBindingByDraft(db, draft.id);
}

/** Grant every already-linked seat in `draft.participants` access to the room. Best effort. */
async function grantParticipants(
	db: Db,
	draft: typeof drafts.$inferSelect,
	channelId: string
): Promise<void> {
	for (const participant of draft.participants ?? []) {
		const linked = await discordUserIdFor(db, participant);
		if (!linked) continue;
		try {
			await addChannelMember(env, channelId, linked);
		} catch (e) {
			console.error('Discord participant overwrite failed', e);
		}
	}
}

/**
 * Post the room's announcement (the in-room twin of the #lfg advert — deep link +
 * Join/Start buttons + seat count) and record its channel + message id on the
 * binding, so the DO can PATCH the seat count. Best effort: a failed post just
 * disables the live seat sync.
 */
async function postRoomAnnouncement(
	db: Db,
	draft: typeof drafts.$inferSelect,
	channelId: string
): Promise<void> {
	try {
		const cubeName = await publishedCubeName(db, draft.sourceCubeId ?? '');
		const res = await discordApi(env, `/channels/${channelId}/messages`, {
			method: 'POST',
			body: JSON.stringify(announcement(draft, (draft.participants ?? []).length, cubeName))
		});
		if (!res.ok) return;
		const message = (await res.json()) as { id?: string };
		if (message.id) await setBindingAnnouncement(db, channelId, channelId, message.id);
	} catch (e) {
		console.error('Discord room announcement failed', e);
	}
}

/** True when a waiting draft's seats (web participants ∪ live presence) are all taken. */
async function waitingRoomFull(
	draft: typeof drafts.$inferSelect,
	userId: string
): Promise<boolean> {
	let presence: string[] = [];
	try {
		presence = (await env.DRAFT_ROOM?.getByName(draft.id).connectedUserIds()) ?? [];
	} catch (e) {
		console.error('Discord connectedUserIds failed', e);
	}
	const seated = new Set([...(draft.participants ?? []), ...presence]);
	return seated.size >= (draft.numberOfPlayers ?? 0) && !seated.has(userId);
}

/**
 * Atomic seat claim: append the caller to `drafts.participants` only while the row
 * is still `waiting`, under capacity, and not already present. Unlike the web join
 * route this never flips the draft active — a live draft starts explicitly via the
 * Start button, so the seat count may reach the cap and wait for the creator.
 */
async function appendParticipant(
	db: Db,
	draftId: string,
	userId: string,
	cap: number
): Promise<boolean> {
	const updated = await db
		.update(drafts)
		.set({ participants: sql`json_insert(${drafts.participants}, '$[#]', ${userId})` })
		.where(
			and(
				eq(drafts.id, draftId),
				eq(drafts.status, 'waiting'),
				sql`json_array_length(${drafts.participants}) < ${cap}`,
				sql`not exists (select 1 from json_each(${drafts.participants}) where value = ${userId})`
			)
		)
		.returning({ id: drafts.id });
	return updated.length > 0;
}

/** Private reply for a deferred interaction: followup when a message was updated. */
async function report(
	interaction: DiscordInteraction,
	applicationId: string,
	viaButton: boolean,
	data: InteractionCallbackData
): Promise<Response | null> {
	if (viaButton) {
		await createFollowup(env, applicationId, interaction.token, {
			...data,
			flags: MessageFlags.EPHEMERAL
		});
		return null;
	}
	return channelMessage(data, { ephemeral: true });
}

// ── In-channel pick components ────────────────────────────────────────────────

/** Winston/Grid/Rochester pick: apply on the room, then let E's push render. */
async function pick(interaction: DiscordInteraction, parsed: ParsedCustomId): Promise<Response> {
	const db = getDb();
	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	if (!userId) return channelMessage(signInNotice(), { ephemeral: true });

	const room = env.DRAFT_ROOM?.getByName(draftIdOf(parsed));
	if (!room) return ephemeralMessage('The draft room is unavailable.');

	const result = await room.act(draftIdOf(parsed), userId, actionFor(parsed));
	if (!result.ok) return ephemeralMessage(result.error);
	// A winston/grid pick is on the room message, which the DO re-pushes, so that
	// update is the feedback. A rochester pick is on the caller's *ephemeral* pack,
	// which nothing re-pushes — so confirm it here, naming the card picked.
	if (parsed?.kind === 'rochester-pick') {
		const seat = result.state.participants.indexOf(userId);
		const picked =
			seat === -1
				? undefined
				: result.state.draftedDecks[seat]?.find((card) => card.index === parsed.cardIndex);
		const name = picked
			? (await getCardMeta(db, [picked.id], result.state.draftId)).get(picked.id)?.name
			: undefined;
		// The next pack now arrives by DM automatically, so there is nothing to
		// re-open — just confirm the pick.
		return ephemeralMessage(`Picked${name ? ` **${name}**` : ''}.`);
	}
	// Success: acknowledge without touching the message — E's sync push rewrites it.
	return Response.json({ type: InteractionResponseType.DEFERRED_UPDATE_MESSAGE });
}

/** Rochester "Open your pack": the caller's pack, delivered as an ephemeral followup. */
async function rochesterPack(
	interaction: DiscordInteraction,
	applicationId: string,
	draftId: string
): Promise<void> {
	const db = getDb();
	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	if (!userId) return complete(interaction, applicationId, signInNotice());

	const state = await roomState(draftId);
	if (!state)
		return complete(
			interaction,
			applicationId,
			note('Couldn’t load your pack — try again in a moment.')
		);
	const index = state.participants.indexOf(userId);
	if (index === -1)
		return complete(interaction, applicationId, note('You’re not a participant in this draft.'));

	if (state.skippingPlayers?.includes(index))
		return complete(
			interaction,
			applicationId,
			note('You took a bundle — you sit out this rotation.')
		);

	const pack = currentPackFor(state, index) ?? [];
	const cardMeta = await getCardMeta(db, cardIdsWithBundles(pack, state.bundles), draftId);
	const ctx: RenderCtx = {
		cardMeta,
		bundles: state.bundles,
		bundleSkipTurn: state.bundleSkipTurn,
		mentions: [],
		currentMention: '',
		draftId,
		webUrl: webUrlFor(draftId, state.draftMethod)
	};
	const [first, ...rest] = renderRochesterPack(pack, ctx);
	if (!first) return complete(interaction, applicationId, note('Your pack is empty.'));
	// The first message completes the defer; any further card-text messages follow
	// it, each ephemeral so only the caller ever sees the pack.
	await complete(interaction, applicationId, first);
	for (const extra of rest)
		await createFollowup(env, applicationId, interaction.token, {
			...extra,
			flags: (extra.flags ?? 0) | MessageFlags.EPHEMERAL
		});
}

// ── .ydk download ────────────────────────────────────────────────────────────

/** `dy:<draftId>`: attach the caller's deck as a `.ydk`, ephemeral followup. */
async function ydkFollowup(
	interaction: DiscordInteraction,
	applicationId: string,
	draftId: string
): Promise<void> {
	const db = getDb();
	const token = interaction.token;
	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	if (!userId) return complete(interaction, applicationId, signInNotice());

	const draft = await getDraft(db, draftId);
	if (!draft) return complete(interaction, applicationId, note('That draft no longer exists.'));

	const ids = await deckCardIds(
		db,
		draftId,
		userId,
		draft.draftMethod ?? '',
		draft.participants ?? []
	);
	if (ids.length === 0)
		return complete(interaction, applicationId, note('No deck found for this draft yet.'));

	const meta = await getCardMeta(db, ids);
	const ydk = convertToYdk(ids.map((id) => ({ id, apiData: { type: meta.get(id)?.type ?? '' } })));
	const name = slug(draft.name ?? draftId.slice(0, 8));
	await createFollowupWithFile(
		env,
		applicationId,
		token,
		{ content: 'Here’s your deck.', flags: MessageFlags.EPHEMERAL },
		{ filename: `draft-${name}-${localTimestamp()}.ydk`, content: ydk }
	);
}

/**
 * `dk:<draftId>`: the caller's `ydke://` deck code, answered inline and ephemerally
 * (a deck is private by default). Reads D1/room state only — no DO action, no file —
 * so it fits the 3s ack.
 */
async function deckCodeReply(
	db: Db,
	interaction: DiscordInteraction,
	draftId: string
): Promise<Response> {
	const userId = await resolveDiscordUser(db, discordSnowflake(interaction));
	if (!userId) return channelMessage(signInNotice(), { ephemeral: true });

	const draft = await getDraft(db, draftId);
	if (!draft) return ephemeralMessage('That draft no longer exists.');

	const ids = await deckCardIds(
		db,
		draftId,
		userId,
		draft.draftMethod ?? '',
		draft.participants ?? []
	);
	if (ids.length === 0) return ephemeralMessage('No deck found for this draft yet.');

	const meta = await getCardMeta(db, ids);
	const ydke = toYdke(ids.map((id) => ({ id, apiData: { type: meta.get(id)?.type ?? '' } })));
	return ephemeralMessage(
		'Here’s your deck code — paste it into Dueling Nexus, YGO Lab, EDOPro or Dueling Book:\n' +
			'```\n' +
			ydke +
			'\n```'
	);
}

/**
 * The caller's card ids: the room state for a live draft, else the D1 picks. An
 * async draft's picks live in D1 (`cubes.picked`) and never enter the engine, so
 * its room state — the initial snapshot with empty decks — must be ignored; the
 * D1 fallback is the only correct source there.
 */
async function deckCardIds(
	db: Db,
	draftId: string,
	userId: string,
	method: string,
	participants: string[]
): Promise<number[]> {
	if (method !== 'asynchronous') {
		const state = await roomState(draftId);
		if (!state) return [];
		const index = state.participants.indexOf(userId);
		return index === -1 ? [] : (state.draftedDecks[index] ?? []).map((card) => card.id);
	}
	if (!participants.includes(userId)) return [];
	const rows = await db
		.select({ cardId: cubes.cardId })
		.from(cubes)
		.where(
			and(
				eq(cubes.draftId, draftId),
				or(and(eq(cubes.owner, userId), eq(cubes.picked, true)), eq(cubes.isFree, true))
			)
		);
	return rows.map((row) => row.cardId).filter((id): id is number => id != null);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function subcommand(interaction: DiscordInteraction): string | null {
	if (interaction.type !== InteractionType.APPLICATION_COMMAND) return null;
	const first = interaction.data?.options?.[0];
	return first?.type === ApplicationCommandOptionType.SUB_COMMAND ? (first.name ?? null) : null;
}

function component(interaction: DiscordInteraction): ParsedCustomId {
	if (interaction.type !== InteractionType.MESSAGE_COMPONENT) return null;
	const id = interaction.data?.custom_id;
	return id ? parseCustomId(id) : null;
}

function draftIdOf(parsed: ParsedCustomId): string {
	if (
		!parsed ||
		parsed.kind === 'join' ||
		parsed.kind === 'rochester-open' ||
		parsed.kind === 'create-select' ||
		parsed.kind === 'ydk'
	)
		return '';
	return parsed.draftId;
}

function actionFor(parsed: ParsedCustomId): DraftAction {
	if (parsed?.kind === 'grid')
		return {
			action: 'grid-select',
			selectionType: parsed.axis === 'row' ? 'row' : 'column',
			index: parsed.index
		};
	if (parsed?.kind === 'rochester-pick') return { action: 'pick', cardIndex: parsed.cardIndex };
	if (parsed?.kind === 'winston') return { action: parsed.action, expectedPile: parsed.pile };
	return { action: 'pick' };
}

function commandOptions(interaction: DiscordInteraction): DiscordCommandOption[] {
	return interaction.data?.options?.[0]?.options ?? [];
}

function stringOption(options: DiscordCommandOption[], name: string): string | undefined {
	const value = options.find((o) => o.name === name)?.value;
	return typeof value === 'string' ? value : undefined;
}

function numberOption(options: DiscordCommandOption[], name: string): number | undefined {
	const value = options.find((o) => o.name === name)?.value;
	return typeof value === 'number' ? value : undefined;
}

function booleanOption(options: DiscordCommandOption[], name: string): boolean | undefined {
	const value = options.find((o) => o.name === name)?.value;
	return typeof value === 'boolean' ? value : undefined;
}

function discordSnowflake(interaction: DiscordInteraction): string {
	return interaction.member?.user.id ?? interaction.user?.id ?? '';
}

/** A published cube's cards by id or by name, plus its display name for the announcement. */
async function resolveCube(
	db: Db,
	idOrName: string
): Promise<{ id: string; name: string | null; cards: CubeInput[] } | null> {
	const byId = await getCubeCards(db, idOrName);
	if (byId) return { id: idOrName, name: await publishedCubeName(db, idOrName), cards: byId };
	const [row] = await db
		.select({ id: publicCubes.id, name: publicCubes.name })
		.from(publicCubes)
		.where(and(eq(publicCubes.name, idOrName), ne(publicCubes.status, 'removed')))
		.limit(1);
	if (!row) return null;
	const cards = await getCubeCards(db, row.id);
	return cards ? { id: row.id, name: row.name, cards } : null;
}

/** A published cube's display name, or null when it has no row. */
async function publishedCubeName(db: Db, cubeId: string): Promise<string | null> {
	const [row] = await db
		.select({ name: publicCubes.name })
		.from(publicCubes)
		.where(eq(publicCubes.id, cubeId))
		.limit(1);
	return row?.name ?? null;
}

/** Parsed `/draft create` options. `source` only ranks the shortlist; it has no draft effect. */
interface CreateOptions extends CreateSelectOptions {
	cube?: string;
	source?: CubeSource;
}

function createOptions(options: DiscordCommandOption[]): CreateOptions {
	return {
		method: stringOption(options, 'method') ?? '',
		players: numberOption(options, 'players') ?? 0,
		cube: stringOption(options, 'cube'),
		name: stringOption(options, 'name'),
		piles: numberOption(options, 'piles'),
		packSize: numberOption(options, 'pack_size'),
		deckSize: numberOption(options, 'deck_size'),
		picksPerPack: numberOption(options, 'picks_per_pack'),
		showAllDecks: booleanOption(options, 'show_all_decks'),
		extraDeck: booleanOption(options, 'extra_deck'),
		allowOverlap: booleanOption(options, 'allow_overlap'),
		bundleSkipTurn: booleanOption(options, 'bundle_skip_turn'),
		public: booleanOption(options, 'public'),
		source: parseSource(stringOption(options, 'source'))
	};
}

function parseSource(value: string | undefined): CubeSource | undefined {
	return value === 'favourites' || value === 'mine' || value === 'popular' ? value : undefined;
}

/** The ephemeral shortlist picker: one String Select over the ranked cubes. */
function cubePicker(opts: CreateOptions, choices: CubeChoice[]): InteractionCallbackData {
	if (choices.length === 0)
		return { content: 'No cubes match. Try a name, or set `source` to widen the list.' };
	return {
		content: 'Pick a cube for this draft:',
		components: [
			{
				type: ComponentType.ACTION_ROW,
				components: [
					{
						type: ComponentType.STRING_SELECT,
						custom_id: createSelectId(opts),
						placeholder: 'Choose a cube',
						options: choices.map((choice) => ({ label: choice.name, value: choice.value }))
					}
				]
			}
		]
	};
}

/**
 * Map the resolved public cube onto `buildDraftPayload`'s input: one entry per
 * card (`quantity: 1`). `apiData` carries the D1 card meta the builder reads:
 * `type` for extra-deck ordering, `archetype` for archetype collation.
 */
async function payloadCube(
	db: Db,
	cards: CubeInput[]
): Promise<
	{
		id: number;
		quantity: number;
		apiData?: { type: string; archetype?: string };
		custom_rarity?: string | null;
		index?: number;
		bundle_parent_index?: number | null;
		is_free?: boolean;
	}[]
> {
	const meta = await getCardMeta(db, [...new Set(cards.map((c) => c.card_id))]);
	return cards.map((card) => ({
		id: card.card_id,
		quantity: 1,
		apiData: {
			type: meta.get(card.card_id)?.type ?? '',
			archetype: meta.get(card.card_id)?.archetype
		},
		custom_rarity: card.custom_rarity ?? null,
		index: card.index,
		bundle_parent_index: card.bundle_parent_index ?? null,
		is_free: card.is_free === true
	}));
}

/** The bot's `CreateOptions` mapped onto the shared payload builder's input. */
function draftPayloadInput(o: CreateOptions, cubeId: string, cardCount: number): DraftPayloadInput {
	const input: DraftPayloadInput = {
		draftMethod: o.method,
		poolSize: cardCount,
		numberOfPlayers: o.players,
		// Clamp the grid size to what the web form and the renderer support (2..5);
		// the slash option accepts up to 15000, which would be unplayable.
		numberOfPiles:
			o.method === 'grid'
				? Math.min(MAX_GRID_SIZE, Math.max(MIN_GRID_SIZE, o.piles ?? 3))
				: o.piles,
		extraDeckAtEnd: !!o.extraDeck,
		draftedDeckSize: o.deckSize,
		allowOverlap: !!o.allowOverlap,
		showAllDecks: o.showAllDecks,
		bundleSkipTurn: o.bundleSkipTurn,
		name: o.name,
		sourceCubeId: cubeId
	};
	if (o.method === 'rochester') {
		// Full packs every round, so the pool is `players × pack_size × rounds`.
		// An omitted target takes the largest whole-round deck the cube supports.
		const packSize = o.packSize ?? 15;
		const deckSize =
			o.deckSize ??
			Math.max(MIN_DRAFTED_DECK_SIZE, packSize * Math.floor(cardCount / (o.players * packSize)));
		const plan = rochesterPlan(o.players, packSize, deckSize);
		input.packSize = packSize;
		input.draftedDeckSize = deckSize;
		input.poolSize = plan.poolRequired;
	} else if (o.method === 'asynchronous') {
		const packSize = o.packSize ?? 20;
		const picksPerPack = o.picksPerPack ?? 1;
		const deckSize = o.deckSize ?? Math.max(1, Math.floor(cardCount / (o.players * packSize)));
		input.packSize = packSize;
		input.picksPerPack = picksPerPack;
		input.draftedDeckSize = deckSize;
		// Overlap repeats one per-player stride, so the pool spans stride × players.
		if (o.allowOverlap) input.poolSize = o.players * packSize * Math.ceil(deckSize / picksPerPack);
	}
	return input;
}

/** The public announcement: heading + setup line, deep link, Join/Start buttons, live seat count. */
function announcement(
	draft: typeof drafts.$inferSelect,
	joined: number,
	cubeName: string | null
): InteractionCallbackData {
	const method = draft.draftMethod ?? '';
	return renderAnnouncement(draft.id, webUrlFor(draft.id, method), draftSummary(draft, cubeName), {
		joined,
		total: draft.numberOfPlayers ?? 0
	});
}

/** A draft row (+ its source cube's name) mapped onto the shared message summary. */
function draftSummary(draft: typeof drafts.$inferSelect, cubeName: string | null): DraftSummary {
	return {
		method: draft.draftMethod ?? '',
		players: draft.numberOfPlayers ?? 0,
		poolSize: draft.poolSize,
		piles: draft.numberOfPiles,
		packSize: draft.packSize,
		deckSize: draft.draftedDeckSize,
		picksPerPack: draft.picksPerPack,
		cubeName,
		name: draft.name
	};
}

function webUrl(draft: typeof drafts.$inferSelect): string {
	return webUrlFor(draft.id, draft.draftMethod ?? '');
}

function signInNotice(): InteractionCallbackData {
	return {
		content:
			'Your Discord account isn’t linked yet. Sign in with Discord on the site, then try again.',
		components: [
			{
				type: ComponentType.ACTION_ROW,
				components: [
					{
						type: ComponentType.BUTTON,
						style: ButtonStyle.LINK,
						label: 'Sign in with Discord',
						url: `${authBase()}/my?connect=discord`
					}
				]
			}
		]
	};
}

function channelName(name: string | null, cubeId: string, draftId: string): string {
	const label = name?.trim() || cubeId || draftId.slice(0, 8);
	// A short id suffix keeps two same-named drafts distinguishable (both would
	// otherwise be `draft-goat-cube`). Capped with the suffix so the name stays
	// within Discord's 100-char limit.
	const suffix = draftId.replace(/[^a-z0-9]/gi, '').slice(0, 4) || '0';
	return `draft-${slug(label).slice(0, 85)}-${suffix}`;
}

/** Lowercase, dash-separated, filesystem/channel-safe. */
function slug(value: string): string {
	return (
		value
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 90) || 'draft'
	);
}

/**
 * The room's authoritative wire state via the DO's `getState` RPC. It exists for
 * every started draft — async included, since `startDraft` calls `stub.start` for
 * all methods — so callers that must read D1 for async (its picks never reach the
 * engine) decide that themselves rather than treating a null state as "async".
 */
async function roomState(draftId: string): Promise<WireState | null> {
	try {
		return (await env.DRAFT_ROOM.getByName(draftId).getState(draftId)) ?? null;
	} catch {
		return null;
	}
}

/** Re-arm the room's idle deadline on create/join: 24h live, 7d async. `start()` arms itself. */
async function touchRoom(draftId: string, method: string | null | undefined): Promise<void> {
	try {
		await env.DRAFT_ROOM.getByName(draftId).touch(draftId, idleMsFor(method));
	} catch (e) {
		console.error('Discord room touch failed', e);
	}
}

/**
 * Ask the room's DO to refresh the public announcement (seat count). The DO is
 * the single writer for it; tolerate it being unavailable (a stale count is
 * cosmetic, and the next presence change reconciles).
 */
async function refreshWaitingRoom(draftId: string): Promise<void> {
	try {
		await env.DRAFT_ROOM.getByName(draftId).refreshWaitingRoom();
	} catch (e) {
		console.error('Discord refreshWaitingRoom failed', e);
	}
}

/**
 * Read the interaction's original message back and record its channel + message
 * id on the binding, so the DO can PATCH the announcement as seats fill. Best
 * effort: a failure leaves the columns null and simply disables the seat sync.
 */
async function captureAnnouncement(
	db: Db,
	channelId: string,
	applicationId: string,
	token: string
): Promise<void> {
	try {
		const res = await discordApi(env, `/webhooks/${applicationId}/${token}/messages/@original`);
		if (!res.ok) return;
		const message = (await res.json()) as { id?: string; channel_id?: string };
		if (message.id && message.channel_id)
			await setBindingAnnouncement(db, channelId, message.channel_id, message.id);
	} catch (e) {
		console.error('Discord capture announcement failed', e);
	}
}
