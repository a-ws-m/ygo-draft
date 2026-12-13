/**
 * GDPR sweep for anonymous users (run weekly). Deletes an anonymous `user` only
 * when it is provably stale and safe:
 *   - `is_anonymous = 1`, and
 *   - every session is expired by ≥ 30 days (no session still active), and
 *   - no draft references it (`created_by` or inside the `participants` JSON),
 *     and
 *   - no friendship or presence row references it (F5-5), so a stale anonymous
 *     user that somehow holds either is retained rather than swept (the
 *     `friendships`/`presence` FKs cascade on delete, but the guard keeps the
 *     decision explicit and never removes another account's friend edge).
 *
 * Deletion cascades to `session`, `account`, `friendships` and `presence` via
 * their `ON DELETE CASCADE` FKs. Batched because D1 caps a statement at 100
 * bound params (100 ids/delete).
 *
 * The draft-reference guard is built once in JS (D rows) rather than as a
 * correlated `NOT EXISTS`: the old `created_by = u.id OR participants LIKE
 * '%"id"%'` shape defeated both the `drafts_created_by_idx` (the `OR`) and the
 * `participants` JSON (a mid-string `LIKE` is unindexable), so SQLite full-scanned
 * `drafts` once per anonymous user — tens of millions of rows read at a few
 * thousand of each. Loading `created_by`/`participants` in one pass keeps the run
 * at O(anonymous users + drafts).
 *
 * Plain TS: takes the D1 binding directly, no runtime-only imports.
 */

const IDLE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const ID_CHUNK = 100; // D1 per-statement bound-parameter cap

/**
 * Account-deletion erasure for published cubes: a cube keeps its place in the
 * library, but the author name it snapshotted at publish is removed. Must run
 * **before** the `user` row is deleted: once it goes, the FK nulls
 * `public_cubes.author_id`, and the rows can no longer be attributed. The FK's
 * `SET NULL` (not `CASCADE`) is what keeps the cubes published.
 */
export async function clearPublishedCubeAuthors(d1: D1Database, userId: string): Promise<void> {
	await d1
		.prepare(`UPDATE public_cubes SET author_name = NULL WHERE author_id = ?`)
		.bind(userId)
		.run();
}

/**
 * Deletes the departing user's `verification` rows (better-auth never prunes
 * them on account deletion). The account-derived key is `value`: password-reset
 * rows store the user id there (`reset-password:<token>` -> `value = userId`).
 * The `identifier = email` clause is a safety net for a plain-address row;
 * better-auth 1.7.30 does not write one (email-verification and change-email
 * tokens are signed JWTs, never rows), so it matches nothing today.
 */
export async function clearUserVerificationTokens(
	d1: D1Database,
	userId: string,
	email: string
): Promise<void> {
	await d1
		.prepare(`DELETE FROM verification WHERE value = ?1 OR identifier = ?2`)
		.bind(userId, email)
		.run();
}

export async function sweepAnonymousUsers(env: Env): Promise<number> {
	const db = env.DB;
	const cutoff = Date.now() - IDLE_MS;

	// Every id referenced by a draft, in one pass. `created_by` is a plain id;
	// `participants` is a JSON array, so pull the quoted strings out of it — the
	// same "id appears as a quoted string" test the old `LIKE '%"id"%'` used.
	const protectedIds = new Set<string>();
	const { results: draftRows } = await db
		.prepare(`SELECT created_by AS createdBy, participants FROM drafts`)
		.all<{ createdBy: string | null; participants: string | null }>();
	for (const row of draftRows) {
		if (row.createdBy) protectedIds.add(row.createdBy);
		if (row.participants)
			for (const m of row.participants.matchAll(/"([^"]+)"/g)) protectedIds.add(m[1]);
	}

	// Stale anonymous users that pass the indexed guards; the draft guard is
	// applied in JS below from `protectedIds`.
	const { results } = await db
		.prepare(
			`SELECT u.id AS id FROM user u
			  WHERE u.is_anonymous = 1
			    AND NOT EXISTS (
			      SELECT 1 FROM session s
			       WHERE s.user_id = u.id AND s.expires_at > ?
			    )
			    AND NOT EXISTS (
			      SELECT 1 FROM friendships f
			       WHERE f.requester_id = u.id OR f.addressee_id = u.id
			    )
			    AND NOT EXISTS (
			      SELECT 1 FROM presence p WHERE p.user_id = u.id
			    )`
		)
		.bind(cutoff)
		.all<{ id: string }>();

	const ids = results.map((r) => r.id).filter((id) => !protectedIds.has(id));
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
