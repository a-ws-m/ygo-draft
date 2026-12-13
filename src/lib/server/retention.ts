/**
 * Draft retention sweep (run weekly).
 *
 * Two rules, applied in one pass:
 *  1. Age: delete every draft older than `RETENTION_DAYS`; its cubes cascade via
 *     the `cubes.draft_id` FK. Age alone is the signal.
 *  2. Per-creator cap: keep each creator's newest `MAX_DRAFTS_PER_CREATOR` drafts
 *     and delete the rest — but only `finished` ones. A `waiting`/`active` draft
 *     is never swept, even past the cap (a live draft must not vanish mid-draft).
 *
 * `created_at` is integer unix seconds (schema default `unixepoch()`). The
 * `DraftRoom` storage alarm reclaims realtime state much sooner (~7 days after a
 * draft finishes), so this is the last-resort D1 cleanup.
 *
 * Plain TS: takes the D1 binding directly, no runtime-only imports.
 */

const RETENTION_DAYS = 90;
/** Keep at most this many drafts per creator (newest first); only `finished`
 *  drafts beyond the cap are deleted. Tune here. */
const MAX_DRAFTS_PER_CREATOR = 20;
const DELETE_CHUNK = 100; // D1 caps a statement at 100 bound params.

export async function deleteExpiredDrafts(env: Env): Promise<number> {
	const cutoff = Math.floor(Date.now() / 1000) - RETENTION_DAYS * 24 * 60 * 60;
	const ageResult = await env.DB.prepare(`DELETE FROM drafts WHERE created_at < ?`)
		.bind(cutoff)
		.run();
	let deleted = ageResult.meta.changes ?? 0;

	// One grouped read ranks each creator's drafts newest-first; only finished
	// rows past the cap are candidates. Deletes go out in chunked statements.
	const { results } = await env.DB.prepare(
		`SELECT id, created_by, status FROM drafts
		 WHERE created_by IS NOT NULL
		 ORDER BY created_by, created_at DESC`
	).all<{ id: string; created_by: string; status: string | null }>();

	const seenPerCreator = new Map<string, number>();
	const doomed: string[] = [];
	for (const row of results) {
		const rank = (seenPerCreator.get(row.created_by) ?? 0) + 1;
		seenPerCreator.set(row.created_by, rank);
		if (rank > MAX_DRAFTS_PER_CREATOR && row.status === 'finished') doomed.push(row.id);
	}

	for (let i = 0; i < doomed.length; i += DELETE_CHUNK) {
		const part = doomed.slice(i, i + DELETE_CHUNK);
		const placeholders = part.map(() => '?').join(',');
		const result = await env.DB.prepare(`DELETE FROM drafts WHERE id IN (${placeholders})`)
			.bind(...part)
			.run();
		deleted += result.meta.changes ?? 0;
	}

	console.log(JSON.stringify({ event: 'draft-retention', deleted, cutoff, capped: doomed.length }));
	return deleted;
}
