/**
 * Pure message renderers for the bot — no I/O and no Discord calls. Each returns
 * the `data` for an interaction callback or a message PATCH/POST; the callers
 * (`handlers.ts`, `sync.ts`) own the transport.
 *
 * Legacy shape (embeds + action rows), so the caps matter: ≤5 buttons per row,
 * ≤5 rows, ≤10 embeds, button label ≤80 chars, custom_id ≤100 chars.
 */
import { cardImageUrl } from '#lib/card-image.ts';
import { ORIGIN } from '#lib/content/guides.ts';
import { rochesterPlan } from '#lib/utils/rochester.ts';
import { canDeclineWinston, type WireCard, type WireState } from '../../../worker/draft-engine.ts';
import { customId } from './commands.ts';
import type { CardMeta } from './data.ts';
import {
	ButtonStyle,
	ComponentType,
	MessageFlags,
	type DiscordActionRow,
	type DiscordButton,
	type DiscordEmbed,
	type DiscordMediaGallery,
	type InteractionCallbackData
} from './types.ts';

/**
 * What the join-link messages (room announcement, #lfg advert) say about a draft.
 * `cubeName` comes from `public_cubes` for `drafts.source_cube_id`; `name` is the
 * creator label. Callers resolve both and pass them in — the renderers do no I/O.
 */
export interface DraftSummary {
	method: string;
	players: number;
	poolSize?: number | null;
	piles?: number | null;
	packSize?: number | null;
	deckSize?: number | null;
	picksPerPack?: number | null;
	cubeName?: string | null;
	name?: string | null;
}

/** Everything the renderers need that isn't in `WireState`. */
export interface RenderCtx {
	/** Card metadata by id; a missing id falls back to `Card <id>`. */
	cardMeta: Map<number, CardMeta>;
	bundles?: WireState['bundles'];
	bundleSkipTurn?: boolean;
	/** `"<@snowflake>"` per participant index; `""` when the player is unlinked. */
	mentions: string[];
	currentMention: string;
	draftId: string;
	/** Deep link; every message carries it. */
	webUrl: string;
}

const MAX_ROWS = 5;
const MAX_BUTTONS_PER_ROW = 5;
export const MAX_EMBEDS = 10;
const MAX_BUTTON_LABEL = 80;
const MAX_EMBED_DESCRIPTION = 4096;
const MAX_FIELD_VALUE = 1024;
/** Discord code blocks wrap on mobile past roughly this many monospace columns. */
const CODE_BLOCK_WIDTH = 48;
/** Chars the code-block map may use; leaves room for the heading + link inside 2000. */
const CODE_BUDGET = 1400;
const PACK_NAME_WIDTH = 14;
const GRID_CELL_WIDTH = 12;

/**
 * Web deep link for a draft. `BETTER_AUTH_URL` comes from the Worker env in every
 * context — the Durable Object included, where `$app/env/private` is not set —
 * so it is read from `process.env`; the canonical origin is the fallback. The URL
 * must be absolute or Discord will not link it.
 */
export function webUrlFor(draftId: string, method: string): string {
	const base = process.env.BETTER_AUTH_URL || ORIGIN;
	const path = method.toLowerCase() === 'asynchronous' ? 'async-draft' : 'draft';
	return `${base}/${path}?id=${encodeURIComponent(draftId)}`;
}

/**
 * The public announcement in the invoking channel: heading + setup line, deep
 * link, a Join button and (until the draft starts) a Start button. The seat line
 * is owned here so every writer — the create/join handlers and the `DraftRoom` DO
 * — renders it identically. `started` drops the Start button once the draft has begun.
 */
export function renderAnnouncement(
	draftId: string,
	webUrl: string,
	summary: DraftSummary,
	seats: { joined: number; total: number },
	started = false
): InteractionCallbackData {
	const buttons: DiscordButton[] = [
		button('Join in Discord', customId.join(draftId), ButtonStyle.SUCCESS)
	];
	if (!started) {
		buttons.push({
			...button('Start', customId.start(draftId), ButtonStyle.PRIMARY),
			disabled: seats.joined < seats.total
		});
	}
	const plan = rochesterLine(summary);
	return {
		content: `${draftHeading(summary)}\n${setupLine(summary)}\n${plan ? `${plan}\n` : ''}Play on the web: ${webUrl}\n**${seats.joined}/${seats.total} seats filled.**`,
		components: actionRows(buttons)
	};
}

/** The Rochester plan: per-round pick depth, cards discarded and the pool it needs. */
function rochesterLine(s: DraftSummary): string | null {
	if (s.method.toLowerCase() !== 'rochester' || s.packSize == null || s.deckSize == null)
		return null;
	const packSize = s.packSize;
	const plan = rochesterPlan(s.players, packSize, s.deckSize);
	const discards = plan.picksPerRound.map((picks) => packSize - picks);
	return `Rochester: ${plan.picksPerRound.join('/')} picks, ${discards.join('/')} discards, ${plan.poolRequired} cards needed`;
}

/**
 * One-shot discovery advert for the LFG channel: heading + setup line, the deep
 * link, and a Join button. No Start button (creator-only, and it lives in a
 * public channel) and no seat count — the DO only keeps the room announcement
 * current, so this post is deliberately static.
 */
export function renderLfgPost(
	draftId: string,
	webUrl: string,
	summary: DraftSummary
): InteractionCallbackData {
	return {
		content: `${draftHeading(summary)}\n${setupLine(summary)}\nPlay on the web: ${webUrl}`,
		components: actionRows([button('Join in Discord', customId.join(draftId), ButtonStyle.SUCCESS)])
	};
}

/** The room's turn/results message, chosen by `state.draftMethod`. */
export function renderTurn(
	state: WireState,
	ctx: RenderCtx,
	image?: { filename: string }
): InteractionCallbackData {
	// An async draft is played on the web (picks go to D1, not the engine); the DO
	// state is only the initial snapshot, so a turn message here would be a dead
	// "take pile 1" with buttons that error.
	if (state.draftMethod === 'asynchronous')
		return { content: `This draft is played on the web: ${ctx.webUrl}` };
	if (state.draftMethod === 'rochester') return rochesterTurn(state, ctx);
	if (state.draftMethod === 'grid')
		return gridTurn(state, { ...ctx, bundles: state.bundles }, image);
	return winstonTurn(state, ctx);
}

/**
 * The caller's own current pack (ephemeral): one pick button per card, as **one or
 * more** messages. A pack of ≤10 cards is a single embed-per-card message with the
 * card's image; a larger pack cannot (embeds cap at 10) and its full text exceeds a
 * components v2 message's 4000-char text cap, so it is split — card art + buttons
 * first, the full card text after. See {@link packGalleryMessages}.
 */
export function renderRochesterPack(pack: WireCard[], ctx: RenderCtx): InteractionCallbackData[] {
	// shortcut: packs larger than 25 cards lose their buttons; a paged/select
	// flow would be needed to pick beyond that.
	const buttons = pack
		.slice(0, MAX_ROWS * MAX_BUTTONS_PER_ROW)
		.map((card) =>
			button(
				pickLabel(ctx, card),
				customId.rochesterPick(card.index, ctx.draftId),
				ButtonStyle.PRIMARY
			)
		);
	if (pack.length > MAX_EMBEDS) return packGalleryMessages(pack, ctx, buttons);
	// The code block lists the cards in button order, so the numbered rows line up
	// with the pick buttons; the embeds below keep the full card text.
	const block = pack.length ? `\n${packCodeBlock(ctx, pack)}` : '';
	return [
		{
			content: `Your pack has ${pack.length} card${pack.length === 1 ? '' : 's'} — pick one.\n${ctx.webUrl}${block}`,
			embeds: packImageEmbeds(ctx, pack),
			components: actionRows(buttons)
		}
	];
}

/**
 * A >10-card pack as **two or more** components v2 messages. Discord caps one v2
 * message at 4000 chars of displayable text — which a large pack's full text blows —
 * so the first message is the card art in Media Galleries (item description = card
 * name) plus the pick buttons, and the rest carry the full card text in Text
 * Displays. Every message is ephemeral and follows the same interaction.
 */
function packGalleryMessages(
	pack: WireCard[],
	ctx: RenderCtx,
	buttons: DiscordButton[]
): InteractionCallbackData[] {
	const art: InteractionCallbackData = {
		flags: MessageFlags.IS_COMPONENTS_V2,
		components: [
			{
				type: ComponentType.TEXT_DISPLAY,
				content: `Your pack has ${pack.length} cards — pick one.\n${ctx.webUrl}\n${packCodeBlock(ctx, pack)}`
			},
			...mediaGalleries(ctx, pack),
			...actionRows(buttons)
		]
	};
	return [art, ...packTextMessages(ctx, pack)];
}

/** Chars a v2 Text Display message may carry, with headroom under Discord's 4000 cap. */
const V2_TEXT_BUDGET = 3800;

/** The pack's full card text, split across v2 Text Display messages under the cap. */
function packTextMessages(ctx: RenderCtx, pack: WireCard[]): InteractionCallbackData[] {
	const messages: InteractionCallbackData[] = [];
	let chunk: string[] = [];
	let used = 0;
	const flush = () => {
		if (chunk.length) messages.push(textDisplayMessage(chunk));
		chunk = [];
		used = 0;
	};
	for (const card of pack) {
		// Clip one line so a single verbose card cannot overflow a message by itself.
		const line = cardLine(ctx, card, V2_TEXT_BUDGET);
		if (chunk.length && used + line.length + 1 > V2_TEXT_BUDGET) flush();
		chunk.push(line);
		used += line.length + 1;
	}
	flush();
	return messages;
}

/** One components v2 message holding a single Text Display of the joined lines. */
function textDisplayMessage(lines: string[]): InteractionCallbackData {
	return {
		flags: MessageFlags.IS_COMPONENTS_V2,
		components: [{ type: ComponentType.TEXT_DISPLAY, content: lines.join('\n') }]
	};
}

/** The pack's card art split into galleries of ≤10 (Discord's per-gallery cap). */
function mediaGalleries(ctx: RenderCtx, pack: WireCard[]): DiscordMediaGallery[] {
	const galleries: DiscordMediaGallery[] = [];
	for (let i = 0; i < pack.length; i += MAX_EMBEDS) {
		galleries.push({
			type: ComponentType.MEDIA_GALLERY,
			items: pack.slice(i, i + MAX_EMBEDS).map((card) => ({
				media: { url: cardImageUrl(card.id, true) },
				description: ctx.bundles?.[card.index]?.length
					? clipBundleHeading(ctx, card, 1024)
					: clip(nameOf(ctx, card), 1024)
			}))
		});
	}
	return galleries;
}

/** Final recap: each player's deck list, the deep link, and the deck export buttons. */
export function renderResults(state: WireState, ctx: RenderCtx): InteractionCallbackData {
	// Names only: a finished deck is 40+ cards, so full card text cannot fit the caps.
	// The recap is one shared room message, so it cannot show a *viewer's* own deck:
	// when `showAllDecks` is false every deck's contents are withheld here and each
	// player gets theirs privately via the `.ydk`/deck-code buttons below.
	const hidden = !state.showAllDecks;
	const embeds: DiscordEmbed[] = state.draftedDecks.slice(0, MAX_EMBEDS).map((deck, index) => ({
		title: `${ctx.mentions[index] || `Player ${index + 1}`} — ${deck.length} cards`,
		description: hidden
			? 'Deck hidden — use the .ydk button.'
			: clip(deck.map((card) => nameOf(ctx, card)).join('\n') || 'No cards', MAX_EMBED_DESCRIPTION)
	}));
	return {
		content: `**Draft finished!** Recap and download below.\n${ctx.webUrl}`,
		embeds,
		components: actionRows([
			button('Download my deck (.ydk)', customId.ydk(ctx.draftId), ButtonStyle.SUCCESS),
			button('Copy deck code', customId.deckCode(ctx.draftId), ButtonStyle.PRIMARY)
		])
	};
}

// ── Per-method turn messages ────────────────────────────────────────────────

/**
 * Winston **public** turn message: names the current player and pile only. The
 * pile's cards are a secret, so they are never rendered here — each player gets
 * their pile by DM (`renderWinstonPile`). The buttons stay in the room (a
 * wrong-player press is rejected by the engine and answered ephemerally), so the
 * action path does not depend on DM delivery.
 */
function winstonTurn(state: WireState, ctx: RenderCtx): InteractionCallbackData {
	const index = state.currentPileIndex;

	const buttons = [button('Accept', customId.winstonPick(index, ctx.draftId), ButtonStyle.SUCCESS)];
	if (canDeclineWinston(state)) {
		buttons.push(
			button('Decline', customId.winstonDecline(index, ctx.draftId), ButtonStyle.DANGER)
		);
	}

	return {
		content: `Waiting for ${who(ctx.currentMention)} to take pile ${index + 1}…\n${ctx.webUrl}`,
		components: actionRows(buttons)
	};
}

/**
 * Winston **private** DM: the current player's pile with the full per-card text
 * (the same lines the public embed used to carry, mirrors `WinstonDraftView`), a
 * heading naming the pile, and the Accept/Decline buttons. Sent only to that
 * player; the caller (`sync.ts`) owns the DM channel/message.
 */
export function renderWinstonPile(state: WireState, ctx: RenderCtx): InteractionCallbackData {
	const index = state.currentPileIndex;
	const pile = state.piles[index] ?? [];

	// One embed per card, each with the card's own image — a pile is 1–3 cards, well
	// under the 10-image limit, so the old single top-card image hid the rest.
	const embeds: DiscordEmbed[] = pile.map((card) => ({
		description: cardLine(
			{ ...ctx, bundles: state.bundles },
			card,
			Math.min(MAX_EMBED_DESCRIPTION, Math.floor(5900 / Math.max(1, pile.length)))
		),
		image: { url: cardImageUrl(card.id, true) }
	}));

	const buttons = [button('Accept', customId.winstonPick(index, ctx.draftId), ButtonStyle.SUCCESS)];
	if (canDeclineWinston(state)) {
		buttons.push(
			button('Decline', customId.winstonDecline(index, ctx.draftId), ButtonStyle.DANGER)
		);
	}

	return {
		content: `Your pile ${index + 1} — ${pile.length} card${pile.length === 1 ? '' : 's'}.${pile.some((card) => state.bundles?.[card.index]?.length) ? `\n${ctx.webUrl}` : ''}`,
		embeds,
		components: actionRows(buttons)
	};
}

/** Grid: one embed per row + a Take button per row and per column. */
function gridTurn(
	state: WireState,
	ctx: RenderCtx,
	image?: { filename: string }
): InteractionCallbackData {
	const size = state.grid.length;
	const fieldBudget = Math.min(MAX_FIELD_VALUE, Math.floor(5500 / Math.max(1, size * size)));
	const embeds: DiscordEmbed[] = state.grid.slice(0, MAX_EMBEDS).map((row, r) => ({
		title: `Row ${r + 1}`,
		fields: row.map((card, c) => ({
			name: `Col ${c + 1}`,
			value: card ? cardLine(ctx, card, fieldBudget) : '—',
			inline: true
		}))
	}));
	// The composed board is the message's only image; the per-row embeds stay text.
	if (image) embeds.unshift({ image: { url: `attachment://${image.filename}` } });

	const buttons: DiscordButton[] = [];
	for (let r = 0; r < size; r++) {
		buttons.push(
			button(`Row ${r + 1}`, customId.gridSelect('row', r, ctx.draftId), ButtonStyle.SECONDARY)
		);
	}
	for (let c = 0; c < size; c++) {
		buttons.push(
			button(`Col ${c + 1}`, customId.gridSelect('col', c, ctx.draftId), ButtonStyle.SECONDARY)
		);
	}

	return {
		content: `${who(ctx.currentMention)}, take a row or a column.\n${ctx.webUrl}\n${gridCodeBlock(ctx, state)}`,
		embeds,
		components: actionRows(buttons)
	};
}

/** Rochester: simultaneous — mention everyone and offer the per-user pack opener. */
function rochesterTurn(state: WireState, ctx: RenderCtx): InteractionCallbackData {
	const mentions = ctx.mentions.filter(Boolean).join(' ') || 'Players';
	return {
		content: `**Round ${state.currentRound + 1}** — ${mentions}, open your pack and pick.\n${ctx.webUrl}`,
		components: actionRows([
			button('Open your pack', customId.rochesterOpen(ctx.draftId), ButtonStyle.PRIMARY)
		])
	};
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function methodLabel(method: string): string {
	const name = method.toLowerCase();
	return name === 'asynchronous' ? 'Async' : `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

/** `**<cube name or creator label> — <Method> draft**`, or `**<Method> draft**` with neither. */
function draftHeading(s: DraftSummary): string {
	const label = s.cubeName?.trim() || s.name?.trim() || '';
	return `**${label ? `${label} — ` : ''}${methodLabel(s.method)} draft**`;
}

/** Compact ` · `-joined setup line; each part appears only when its value is present. */
function setupLine(s: DraftSummary): string {
	const parts = [`${s.players} player${s.players === 1 ? '' : 's'}`];
	if (s.poolSize != null) parts.push(`${s.poolSize} card${s.poolSize === 1 ? '' : 's'}`);
	const method = s.method.toLowerCase();
	if (method === 'winston' && s.piles != null)
		parts.push(`${s.piles} pile${s.piles === 1 ? '' : 's'}`);
	if (method === 'grid' && s.piles != null) parts.push(`${s.piles}×${s.piles} grid`);
	if (method === 'rochester') {
		if (s.packSize != null) parts.push(`${s.packSize}-card packs`);
		if (s.deckSize != null) parts.push(`deck ${s.deckSize}`);
	}
	if (method === 'asynchronous') {
		if (s.packSize != null) parts.push(`${s.packSize}-card packs`);
		if (s.deckSize != null) parts.push(`deck ${s.deckSize}`);
	}
	return parts.join(' · ');
}

function nameOf(ctx: RenderCtx, card: WireCard): string {
	return ctx.cardMeta.get(card.id)?.name ?? `Card ${card.id}`;
}

/** Include attached card IDs in metadata requests for the visible parents only. */
export function cardIdsWithBundles(cards: WireCard[], bundles: WireState['bundles']): number[] {
	return [
		...new Set(
			cards.flatMap((card) => [card.id, ...(bundles?.[card.index] ?? []).map((child) => child.id)])
		)
	];
}

function pickLabel(ctx: RenderCtx, card: WireCard): string {
	const children = ctx.bundles?.[card.index];
	if (!children?.length) return nameOf(ctx, card);
	return `${ctx.bundleSkipTurn ? 'Bundle (skip next): ' : 'Bundle: '}${nameOf(ctx, card)}`;
}

function bundleHeading(ctx: RenderCtx, card: WireCard): string {
	const name = `**${nameOf(ctx, card)}**`;
	const children = ctx.bundles?.[card.index];
	if (!children?.length) return name;
	const penalty = ctx.bundleSkipTurn ? ' — costs your next pick' : '';
	return `${name} — Bundle (+${children.length} cards)${penalty}: ${children.map((child) => nameOf(ctx, child)).join(', ')}`;
}

function clipBundleHeading(ctx: RenderCtx, card: WireCard, max: number): string {
	const heading = bundleHeading(ctx, card);
	if (!ctx.bundles?.[card.index]?.length || heading.length <= max) return clip(heading, max);
	const hint = ' (full bundle on web)';
	return clip(heading, max - hint.length) + hint;
}

/**
 * One line per card: `**Name** — <type/stats/rarity> · <effect text>`. The effect
 * is dropped rather than shown as a dangling separator when it is empty, and the
 * whole line is clipped to `max` so one verbose card cannot starve the others.
 */
function cardLine(ctx: RenderCtx, card: WireCard, max: number): string {
	const meta = ctx.cardMeta.get(card.id);
	const name = clipBundleHeading(ctx, card, max);
	const info = meta ? cardInfo(meta) : '';
	const prefix = info ? `${name} — ${info}` : name;
	const desc = meta?.desc.trim();
	if (!desc) return clip(prefix, max);
	const room = max - prefix.length - 3; // " · "
	return room >= 20 ? `${prefix} · ${clip(desc, room)}` : clip(prefix, max);
}

/**
 * One embed per card with the card's full image — the ≤10-card path, where every
 * card can have its own image under Discord's per-message image limit.
 */
function packImageEmbeds(ctx: RenderCtx, pack: WireCard[]): DiscordEmbed[] {
	return pack.slice(0, MAX_EMBEDS).map((card) => ({
		description: cardLine(
			ctx,
			card,
			Math.min(MAX_EMBED_DESCRIPTION, Math.floor(5900 / Math.max(1, pack.length)))
		),
		image: { url: cardImageUrl(card.id, true) }
	}));
}

/**
 * A fenced code block listing `pack`'s cards in button order, two numbered columns
 * of fixed-width names so each row lines up under its pick button. Capped at the
 * 25 cards that get a button.
 */
function packCodeBlock(ctx: RenderCtx, pack: WireCard[]): string {
	const shown = pack.slice(0, MAX_ROWS * MAX_BUTTONS_PER_ROW);
	const cell = (card: WireCard, n: number) =>
		`${String(n).padStart(2)} ${clip(nameOf(ctx, card), PACK_NAME_WIDTH).padEnd(PACK_NAME_WIDTH)}`;
	const lines: string[] = [];
	for (let i = 0; i < shown.length; i += 2) {
		const pair = [cell(shown[i], i + 1)];
		if (shown[i + 1]) pair.push(cell(shown[i + 1], i + 2));
		lines.push(pair.join('   ').trimEnd());
	}
	return ['```', ...lines, '```'].join('\n');
}

/**
 * A fenced code block mirroring the grid buttons: `Col N` across the top and
 * `Row N` down the left. A matrix only stays under `CODE_BLOCK_WIDTH` for ≤3
 * columns, so wider boards fall back to one `Row N: …` line each. Every line is
 * fixed-width so the columns align, and the block stops at `CODE_BUDGET` chars
 * (marking the cut with `…`) so the message content stays under 2000.
 */
function gridCodeBlock(ctx: RenderCtx, state: WireState): string {
	const size = state.grid.length;
	const gutter = `Row ${size}`.length + 1; // gutter + one space before the cells
	const gap = 2;
	const matrix = gutter + size * GRID_CELL_WIDTH + (size - 1) * gap <= CODE_BLOCK_WIDTH;
	const cell = (card: WireCard | null) =>
		(card ? clip(nameOf(ctx, card), GRID_CELL_WIDTH) : '—').padEnd(GRID_CELL_WIDTH);

	const lines: string[] = [];
	if (matrix) {
		lines.push(
			(
				' '.repeat(gutter) +
				Array.from({ length: size }, (_, c) => `Col ${c + 1}`.padEnd(GRID_CELL_WIDTH)).join(
					' '.repeat(gap)
				)
			).trimEnd()
		);
	}
	for (let r = 0; r < size; r++) {
		const cells = state.grid[r].map(cell);
		lines.push(
			(matrix
				? `Row ${r + 1}`.padEnd(gutter) + cells.join(' '.repeat(gap))
				: `Row ${r + 1}: ` + cells.join(' · ')
			).trimEnd()
		);
	}

	const kept: string[] = [];
	let used = 0;
	for (const line of lines) {
		if (used + line.length + 1 > CODE_BUDGET) break;
		kept.push(line);
		used += line.length + 1;
	}
	if (kept.length < lines.length) kept.push('…');
	return ['```', ...kept, '```'].join('\n');
}

/** The web tooltip's ` · `-joined stat line (type, monster stats, archetype, rarity). */
function cardInfo(meta: CardMeta): string {
	const parts: string[] = [];
	const type = typeLabel(meta);
	if (type) parts.push(type);
	if (type.toLowerCase().includes('monster')) {
		const stats: string[] = [];
		if (meta.atk != null) stats.push(`ATK ${meta.atk}`);
		if (meta.def != null) stats.push(`DEF ${meta.def}`);
		if (stats.length) parts.push(stats.join(' / '));
		if (meta.level != null) parts.push(`LVL ${meta.level}`);
		if (meta.attribute) parts.push(meta.attribute);
		if (meta.race) parts.push(meta.race);
	}
	if (meta.archetype) parts.push(meta.archetype);
	if (meta.rarity) parts.push(meta.rarity);
	return parts.join(' · ');
}

/** Monsters show their type; a Spell/Trap shows its race, matching the web tooltip. */
function typeLabel(meta: CardMeta): string {
	const type = meta.type.toLowerCase();
	if (type.includes('spell')) return `${meta.race ?? ''} Spell`.trim();
	if (type.includes('trap')) return `${meta.race ?? ''} Trap`.trim();
	return meta.type;
}

/** Mentions the acting player, or a neutral phrase when they are not linked. */
function who(mention: string): string {
	return mention || 'Next player';
}

function clip(text: string, max: number): string {
	return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function button(label: string, id: string, style: number): DiscordButton {
	return {
		type: ComponentType.BUTTON,
		style,
		label: clip(label, MAX_BUTTON_LABEL),
		custom_id: id
	};
}

/** Chunk buttons into action rows of ≤5, capped at 5 rows (25 buttons). */
function actionRows(buttons: DiscordButton[]): DiscordActionRow[] {
	const rows: DiscordActionRow[] = [];
	for (let i = 0; i < buttons.length && rows.length < MAX_ROWS; i += MAX_BUTTONS_PER_ROW) {
		rows.push({
			type: ComponentType.ACTION_ROW,
			components: buttons.slice(i, i + MAX_BUTTONS_PER_ROW)
		});
	}
	return rows;
}
