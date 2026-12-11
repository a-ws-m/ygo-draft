/**
 * "Uses / rooms launched" counting for the public cube library.
 *
 * A finished draft launched from a cube records **one** `cube_launches` row, but
 * only when it looks like a real multi-account draft — the F5 scoring-integrity
 * minimums (`docs/redesign/PLAN.md`):
 *
 *   1. `source_cube_id` is set;
 *   2. **≥ 2 distinct non-anonymous accounts** among the participants (single-account
 *      self-play never counts; the cube's author may be one of them but, being a
 *      distinct participant, counts at most once);
 *   3. the draft creator has **< 3 counted launches for this cube in the last 24 h**
 *      (blunts repeat farming with a second account).
 *
 * Called from both finish paths — the `DraftRoom` DO (live drafts) and the async
 * pick route — so the rule lives here once. Analytics only: it swallows its own
 * errors and never fails or rolls back the draft.
 */
export async function recordCubeLaunch(d1: D1Database, draftId: string): Promise<void> {
	try {
		const draft = await d1
			.prepare(`SELECT source_cube_id, created_by, participants FROM drafts WHERE id = ?`)
			.bind(draftId)
			.first<{
				source_cube_id: string | null;
				created_by: string | null;
				participants: string | null;
			}>();
		if (!draft?.source_cube_id || !draft.created_by) return;
		const cubeId = draft.source_cube_id;
		const userId = draft.created_by;

		const participants = parseIds(draft.participants);
		if (participants.length < 2) return;

		// Rule 2: at least two distinct, permanent (non-anonymous) accounts.
		const placeholders = participants.map(() => '?').join(',');
		const accounts = await d1
			.prepare(`SELECT COUNT(*) AS n FROM user WHERE is_anonymous = 0 AND id IN (${placeholders})`)
			.bind(...participants)
			.first<{ n: number }>();
		if ((accounts?.n ?? 0) < 2) return;

		// Rule 3: the creator's counted launches for this cube in the last day.
		const recent = await d1
			.prepare(
				`SELECT COUNT(*) AS n FROM cube_launches
				  WHERE cube_id = ? AND user_id = ? AND created_at >= unixepoch() - 86400`
			)
			.bind(cubeId, userId)
			.first<{ n: number }>();
		if ((recent?.n ?? 0) >= 3) return;

		await d1
			.prepare(`INSERT INTO cube_launches (cube_id, user_id) VALUES (?, ?)`)
			.bind(cubeId, userId)
			.run();
	} catch (e) {
		console.error('Failed to record cube launch', e);
	}
}

/** Parse the JSON `participants` column into distinct user ids. */
function parseIds(raw: string | null): string[] {
	try {
		const parsed = JSON.parse(raw ?? '[]');
		if (!Array.isArray(parsed)) return [];
		return [...new Set(parsed.filter((id): id is string => typeof id === 'string'))];
	} catch {
		return [];
	}
}
