/**
 * Draft retention sweep (run weekly). Deletes drafts older than `RETENTION_DAYS`;
 * their cubes cascade via the `cubes.draft_id` FK. Age is the only signal: an old
 * draft is gone whether it finished or was abandoned.
 *
 * `created_at` is integer unix seconds (schema default `unixepoch()`). The
 * `DraftRoom` storage alarm reclaims realtime state much sooner (~7 days after a
 * draft finishes), so this is the last-resort D1 cleanup.
 *
 * Plain TS: takes the D1 binding directly, no runtime-only imports.
 */

const RETENTION_DAYS = 90;

export async function deleteExpiredDrafts(env: Env): Promise<number> {
	const cutoff = Math.floor(Date.now() / 1000) - RETENTION_DAYS * 24 * 60 * 60;
	const result = await env.DB.prepare(`DELETE FROM drafts WHERE created_at < ?`).bind(cutoff).run();
	const deleted = result.meta.changes ?? 0;
	console.log(JSON.stringify({ event: 'draft-retention', deleted, cutoff }));
	return deleted;
}
