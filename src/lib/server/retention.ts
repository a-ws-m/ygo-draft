/**
 * Draft retention sweep (run weekly).
 *
 * Rules, applied in one pass:
 *  1. Age: delete every draft older than `RETENTION_DAYS`; its cubes cascade via
 *     the `cubes.draft_id` FK. Age alone is the signal.
 *  2. Per-creator cap: keep each creator's newest `MAX_DRAFTS_PER_CREATOR` drafts
 *     and delete the rest — but only `finished` ones. A `waiting`/`active` draft
 *     is never swept, even past the cap (a live draft must not vanish mid-draft).
 *  3. Discord backstop: drop the private channel of any binding whose draft has
 *     long outlived its alarm windows — a safety net for bindings whose DO alarm
 *     never armed or fired.
 *
 * Deleting a draft row cascades to its `discord_bindings`, so every channel is
 * deleted *before* its draft (channels → binding → draft) — otherwise the cascade
 * would orphan a live channel in Discord.
 *
 * `created_at`/`finished_at` are integer unix seconds (schema default `unixepoch()`).
 * The `DraftRoom` storage alarm reclaims realtime state much sooner (~7 days after
 * a draft finishes), so this is the last-resort D1 cleanup.
 *
 * Plain TS: takes the D1 binding directly, no runtime-only imports.
 */

import { deleteChannel } from '../discord/channels.ts';

const RETENTION_DAYS = 90;
/** Keep at most this many drafts per creator (newest first); only `finished`
 *  drafts beyond the cap are deleted. Tune here. */
const MAX_DRAFTS_PER_CREATOR = 20;
const DELETE_CHUNK = 100; // D1 caps a statement at 100 bound params.

// Backstop windows (seconds), ≥2× the DO alarm windows (24 h live / 7 d async).
// Only true orphans — a binding whose alarm never fired — reach these.
const BACKSTOP_FINISHED_S = 14 * 24 * 60 * 60;
const BACKSTOP_WAITING_S = 14 * 24 * 60 * 60;
const BACKSTOP_ACTIVE_S = 30 * 24 * 60 * 60;

export async function deleteExpiredDrafts(env: Env): Promise<number> {
	const cutoff = Math.floor(Date.now() / 1000) - RETENTION_DAYS * 24 * 60 * 60;

	const { results: aged } = await env.DB.prepare(`SELECT id FROM drafts WHERE created_at < ?`)
		.bind(cutoff)
		.all<{ id: string }>();

	// One grouped read ranks each creator's drafts newest-first; only finished
	// rows past the cap are candidates.
	const { results } = await env.DB.prepare(
		`SELECT id, created_by, status FROM drafts
		 WHERE created_by IS NOT NULL
		 ORDER BY created_by, created_at DESC`
	).all<{ id: string; created_by: string; status: string | null }>();

	const seenPerCreator = new Map<string, number>();
	const doomed = new Set<string>(aged.map((row) => row.id));
	let capped = 0;
	for (const row of results) {
		const rank = (seenPerCreator.get(row.created_by) ?? 0) + 1;
		seenPerCreator.set(row.created_by, rank);
		if (rank > MAX_DRAFTS_PER_CREATOR && row.status === 'finished') {
			doomed.add(row.id);
			capped++;
		}
	}

	const ids = [...doomed];
	// Channels first: the draft delete below cascades to `discord_bindings`, so a
	// still-bound channel has to go before its row disappears.
	await deleteChannelsForDrafts(env, ids);

	let deleted = 0;
	for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
		const part = ids.slice(i, i + DELETE_CHUNK);
		const placeholders = part.map(() => '?').join(',');
		const result = await env.DB.prepare(`DELETE FROM drafts WHERE id IN (${placeholders})`)
			.bind(...part)
			.run();
		deleted += result.meta.changes ?? 0;
	}

	const sweptChannels = await sweepOrphanBindings(env);

	console.log(JSON.stringify({ event: 'draft-retention', deleted, sweptChannels, cutoff, capped }));
	return deleted;
}

/** Delete the Discord channel behind every binding of the given drafts, then the rows. */
async function deleteChannelsForDrafts(env: Env, draftIds: string[]): Promise<void> {
	for (let i = 0; i < draftIds.length; i += DELETE_CHUNK) {
		const part = draftIds.slice(i, i + DELETE_CHUNK);
		const placeholders = part.map(() => '?').join(',');
		const { results } = await env.DB.prepare(
			`SELECT channel_id FROM discord_bindings WHERE draft_id IN (${placeholders})`
		)
			.bind(...part)
			.all<{ channel_id: string }>();
		for (const row of results) await safeDeleteChannel(env, row.channel_id);
		await env.DB.prepare(`DELETE FROM discord_bindings WHERE draft_id IN (${placeholders})`)
			.bind(...part)
			.run();
	}
}

/**
 * Backstop: drop channels whose draft has outlived its alarm window many times
 * over. Conservative — only bindings that look like true orphans match. Best
 * effort; a failed channel delete still drops the binding row.
 */
async function sweepOrphanBindings(env: Env): Promise<number> {
	const now = Math.floor(Date.now() / 1000);
	const { results } = await env.DB.prepare(
		`SELECT b.channel_id AS channel_id
		   FROM discord_bindings b
		   JOIN drafts d ON d.id = b.draft_id
		  WHERE (d.status = 'finished' AND d.finished_at IS NOT NULL AND d.finished_at < ?)
		     OR (d.status = 'waiting' AND d.created_at < ?)
		     OR (d.status = 'active' AND d.created_at < ?)`
	)
		.bind(now - BACKSTOP_FINISHED_S, now - BACKSTOP_WAITING_S, now - BACKSTOP_ACTIVE_S)
		.all<{ channel_id: string }>();

	const channels = results.map((row) => row.channel_id);
	for (const channelId of channels) await safeDeleteChannel(env, channelId);
	for (let i = 0; i < channels.length; i += DELETE_CHUNK) {
		const part = channels.slice(i, i + DELETE_CHUNK);
		const placeholders = part.map(() => '?').join(',');
		await env.DB.prepare(`DELETE FROM discord_bindings WHERE channel_id IN (${placeholders})`)
			.bind(...part)
			.run();
	}
	return channels.length;
}

/** A channel delete failure must not abort the sweep; the binding row still goes. */
async function safeDeleteChannel(env: Env, channelId: string): Promise<void> {
	try {
		const ok = await deleteChannel(env, channelId);
		if (!ok) console.error(JSON.stringify({ event: 'draft-retention-channel', channelId }));
	} catch (err) {
		console.error(
			JSON.stringify({ event: 'draft-retention-channel', channelId, error: String(err) })
		);
	}
}
