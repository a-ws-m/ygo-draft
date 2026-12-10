/**
 * GDPR sweep for anonymous users (run weekly). Deletes an anonymous `user` only
 * when it is provably stale and safe:
 *   - `is_anonymous = 1`, and
 *   - every session is expired by ≥ 30 days (no session still active), and
 *   - no draft references it (`created_by` or inside the `participants` JSON).
 *
 * Deletion cascades to `session` and `account` via their `ON DELETE CASCADE`
 * FKs. Batched because D1 caps a statement at 100 bound params (100 ids/delete).
 *
 * Plain TS: takes the D1 binding directly, no runtime-only imports.
 */

const IDLE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const ID_CHUNK = 100; // D1 per-statement bound-parameter cap

export async function sweepAnonymousUsers(env: Env): Promise<number> {
	const db = env.DB;
	const cutoff = Date.now() - IDLE_MS;

	const { results } = await db
		.prepare(
			`SELECT u.id AS id FROM user u
			  WHERE u.is_anonymous = 1
			    AND NOT EXISTS (
			      SELECT 1 FROM session s
			       WHERE s.user_id = u.id AND s.expires_at > ?
			    )
			    AND NOT EXISTS (
			      SELECT 1 FROM drafts d
			       WHERE d.created_by = u.id
			          OR d.participants LIKE '%"' || u.id || '"%'
			    )`
		)
		.bind(cutoff)
		.all<{ id: string }>();

	const ids = results.map((r) => r.id);
	for (let i = 0; i < ids.length; i += ID_CHUNK) {
		const part = ids.slice(i, i + ID_CHUNK);
		const placeholders = part.map(() => '?').join(',');
		await db
			.prepare(`DELETE FROM user WHERE id IN (${placeholders})`)
			.bind(...part)
			.run();
	}

	console.log(JSON.stringify({ event: 'gdpr-sweep', deleted: ids.length }));
	return ids.length;
}
