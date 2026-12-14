#!/usr/bin/env node
/**
 * Post sample Discord messages to the test channel so the rendered layout can be
 * eyeballed without a deploy. Uses the **real** renderers with a fixture of real
 * cards (so the gallery images resolve) and posts to `DISCORD_TEST_CHANNEL_ID`.
 *
 *   node scripts/discord-preview.ts     (or: pnpm preview:discord)
 *
 * Reads `DISCORD_BOT_TOKEN` + `DISCORD_TEST_CHANNEL_ID` from the environment, or
 * from `.dev.vars` when those are unset. Node runs the `.ts` sources directly.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardImageUrl } from '../src/lib/card-image.ts';
import { composeCardGrid } from '../src/lib/discord/card-grid.ts';
import type { CardMeta } from '../src/lib/discord/data.ts';
import {
	renderRochesterPack,
	renderTurn,
	renderWinstonPile,
	webUrlFor,
	type RenderCtx
} from '../src/lib/discord/render.ts';
import type { InteractionCallbackData } from '../src/lib/discord/types.ts';
import type { WireCard, WireState } from '../worker/draft-engine.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Load `KEY=value` pairs from `.dev.vars` into the environment (without overriding). */
function loadDevVars(): void {
	const path = join(HERE, '..', '.dev.vars');
	if (!existsSync(path)) return;
	for (const line of readFileSync(path, 'utf8').split('\n')) {
		const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
		if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
	}
}

loadDevVars();

// A throwaway id: the buttons' custom_ids carry it, and the bot routes purely by
// custom_id — so a REAL draft id here would make these preview buttons act on that
// live draft. Keep it a UUID no draft uses.
const DRAFT_ID = '00000000-0000-4000-8000-0000000000ff';
const API = 'https://discord.com/api/v10';
const TOKEN = process.env.DISCORD_BOT_TOKEN ?? '';
const CHANNEL = process.env.DISCORD_TEST_CHANNEL_ID ?? '';

if (!TOKEN || !CHANNEL) {
	console.error('Set DISCORD_BOT_TOKEN and DISCORD_TEST_CHANNEL_ID (env or .dev.vars).');
	process.exit(1);
}

const rows: (CardMeta & { id: number })[] = JSON.parse(
	readFileSync(join(HERE, 'fixtures', 'preview-cards.json'), 'utf8')
);
const metaMap = new Map<number, CardMeta>(rows.map((r) => [r.id, r]));
const cards: WireCard[] = rows.map((r, i) => ({ id: r.id, index: i }));

function state(over: Partial<WireState> = {}): WireState {
	return {
		draftId: DRAFT_ID,
		draftMethod: 'winston',
		participants: ['u1', 'u2'],
		numberOfPlayers: 2,
		numberOfPiles: 3,
		packSize: 15,
		draftedDeckSize: 8,
		showAllDecks: true,
		started: true,
		finished: false,
		currentPlayer: 0,
		deck: [],
		piles: [],
		currentPileIndex: 0,
		lastAcceptedPile: null,
		rounds: [],
		currentRound: 0,
		currentPackIndex: { 0: 0 },
		selectedPlayers: [],
		grid: [],
		completedPlayers: [],
		draftedDecks: [],
		...over
	};
}

function ctx(method: string): RenderCtx {
	return {
		cardMeta: metaMap,
		mentions: ['<@111111111111111111>', '<@222222222222222222>'],
		currentMention: '<@111111111111111111>',
		draftId: DRAFT_ID,
		webUrl: webUrlFor(DRAFT_ID, method)
	};
}

const authHeaders = { Authorization: `Bot ${TOKEN}` };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Drop the EPHEMERAL flag so a sample stays visible in the channel. */
function clean(data: InteractionCallbackData): Record<string, unknown> {
	const out = { ...(data as Record<string, unknown>) };
	const flags = ((out.flags as number | undefined) ?? 0) & ~64;
	if (flags) out.flags = flags;
	else delete out.flags;
	return out;
}

async function post(data: unknown): Promise<void> {
	const res = await fetch(`${API}/channels/${CHANNEL}/messages`, {
		method: 'POST',
		headers: { ...authHeaders, 'content-type': 'application/json' },
		body: JSON.stringify(data)
	});
	if (!res.ok) console.error('post failed:', res.status, (await res.text()).slice(0, 300));
	await sleep(1200); // stay under the per-channel message rate limit
}

async function postImage(data: unknown, bytes: Uint8Array): Promise<void> {
	const form = new FormData();
	form.set('payload_json', JSON.stringify(data));
	form.set('files[0]', new File([bytes], 'cards.jpg', { type: 'image/jpeg' }));
	const res = await fetch(`${API}/channels/${CHANNEL}/messages`, {
		method: 'POST',
		headers: authHeaders,
		body: form
	});
	if (!res.ok) console.error('post failed:', res.status, (await res.text()).slice(0, 300));
}

const chunk = <T>(arr: T[], n: number): T[][] =>
	Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

async function main(): Promise<void> {
	// Rochester — room turn, then a 15-card pack (split) and an 8-card pack (single).
	await post({ content: '__Rochester: room turn message__' });
	await post(
		clean(
			renderTurn(
				state({
					draftMethod: 'rochester',
					currentRound: 0,
					currentPackIndex: { 0: 0, 1: 1 },
					rounds: [[cards.slice(0, 15), cards.slice(15, 20)]]
				}),
				ctx('rochester')
			)
		)
	);

	const pack15 = renderRochesterPack(cards.slice(0, 15), ctx('rochester'));
	await post({ content: '__Rochester: 15-card pack — message 1 (art + buttons)__' });
	await post(clean(pack15[0]));
	for (const [i, m] of pack15.slice(1).entries()) {
		await post({ content: `__Rochester: 15-card pack — message ${i + 2} (full card text)__` });
		await post(clean(m));
	}

	await post({ content: '__Rochester: 8-card pack (≤10 → one embed-per-card message)__' });
	await post(clean(renderRochesterPack(cards.slice(0, 8), ctx('rochester'))[0]));

	// Winston — room turn + the current player's private pile.
	await post({ content: '__Winston: room turn message__' });
	await post(
		clean(
			renderTurn(
				state({ draftMethod: 'winston', currentPileIndex: 0, piles: [cards.slice(0, 3)] }),
				ctx('winston')
			)
		)
	);
	await post({ content: "__Winston: the current player's pile (private DM)__" });
	await post(
		clean(
			renderWinstonPile(
				state({ draftMethod: 'winston', currentPileIndex: 0, piles: [cards.slice(0, 3)] }),
				ctx('winston')
			)
		)
	);

	// Grid — room turn with the composed board image.
	await post({ content: '__Grid: room turn message (composed board image)__' });
	const gridCards = cards.slice(0, 9);
	const images: Uint8Array[] = [];
	for (const c of gridCards) {
		const res = await fetch(cardImageUrl(c.id, true));
		images.push(new Uint8Array(await res.arrayBuffer()));
	}
	const bytes = await composeCardGrid({ cards: images, columns: 3 });
	await postImage(
		{
			...clean(
				renderTurn(state({ draftMethod: 'grid', grid: chunk(gridCards, 3) }), ctx('grid'), {
					filename: 'cards.jpg'
				})
			),
			attachments: [{ id: 0, filename: 'cards.jpg' }]
		},
		bytes
	);

	console.log('posted sample messages to channel', CHANNEL);
}

await main();
