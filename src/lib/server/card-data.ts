/**
 * Scheduled YGOProDeck card-data refresh. Plain TS — it takes the D1 binding
 * directly and imports nothing runtime-only, so the Worker entry can call it
 * from a `scheduled` handler (no SvelteKit request context exists there).
 *
 * Flow (runs daily):
 *   1. `checkDBVer.php` → cheap version check; unchanged means one request, done.
 *   2. Changed → page through `cardinfo.php?misc=yes` with `num`/`offset`.
 *      One page is parsed, upserted, then discarded, so memory stays flat —
 *      parsing the whole ~25 MB dump at once risks OOM in a 128 MB isolate.
 *   3. Diff the fetched ids against the pre-existing `cards` ids and enqueue the
 *      new ones onto `CARD_IMAGES` (the image-delta consumer re-hosts their
 *      images into R2).
 *   4. Persist the new version to `meta` only after the whole run succeeds.
 *
 * Insert-only: cards are upserted, never deleted — `cubes` FK old ids.
 */

const YGO_API = 'https://db.ygoprodeck.com/api/v7';
// 14 contiguous pages of ≤1000, last 714, zero overlap. A 1000-row page is
// ~1.7 MB — safe to parse in one go. See the empirical check in the PR.
const PAGE_SIZE = 1000;
// `cards` has 4 columns → 4 × 25 = 100 bound params, D1's per-statement cap.
const ROW_CHUNK = 25;

type YgoCard = { id: number; name: string; type: string; [key: string]: unknown };

export interface RefreshResult {
	/** YGOProDeck version now seen (new on a successful run, unchanged otherwise). */
	version: string;
	/** False when the version matched `meta` and no cards were touched. */
	changed: boolean;
	/** Cards upserted this run. */
	upserted: number;
	/** Ids present upstream but not in `cards` before this run. */
	newIds: number[];
}

const chunk = <T>(arr: T[], size: number): T[][] => {
	const out: T[][] = [];
	for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
	return out;
};

/** `INSERT … ON CONFLICT(id) DO UPDATE`, ≤25 rows (100 params) per statement. */
function upsertStatements(db: D1Database, rows: YgoCard[]): D1PreparedStatement[] {
	const statements: D1PreparedStatement[] = [];
	for (const part of chunk(rows, ROW_CHUNK)) {
		const placeholders = part.map(() => '(?, ?, ?, ?)').join(',');
		const params = part.flatMap((c) => [c.id, c.name, c.type, JSON.stringify(c)]);
		statements.push(
			db
				.prepare(
					`INSERT INTO cards (id, name, type, api_data) VALUES ${placeholders}
					 ON CONFLICT(id) DO UPDATE SET
					   name = excluded.name, type = excluded.type, api_data = excluded.api_data`
				)
				.bind(...params)
		);
	}
	return statements;
}

/** Fetch and upsert the whole card DB, one paginated page at a time. */
async function fetchAllPages(db: D1Database): Promise<{ upserted: number; newIds: number[] }> {
	const { results } = await db.prepare('SELECT id FROM cards').all<{ id: number }>();
	const existing = new Set(results.map((r) => r.id));

	const newIds: number[] = [];
	const seenNew = new Set<number>();
	let upserted = 0;
	let offset = 0;

	for (;;) {
		const res = await fetch(
			`${YGO_API}/cardinfo.php?misc=yes&num=${PAGE_SIZE}&offset=${offset}`
		);
		if (!res.ok) throw new Error(`cardinfo page failed: HTTP ${res.status}`);
		const body = (await res.json().catch(() => null)) as {
			data?: YgoCard[];
			meta?: { rows_remaining?: number };
		} | null;
		const data = Array.isArray(body?.data) ? body.data : [];
		if (data.length === 0) break;

		for (const card of data) {
			if (!existing.has(card.id) && !seenNew.has(card.id)) {
				seenNew.add(card.id);
				newIds.push(card.id);
			}
		}
		await db.batch(upsertStatements(db, data));
		upserted += data.length;

		const remaining = body?.meta?.rows_remaining;
		if (typeof remaining === 'number') {
			if (remaining <= 0) break;
		} else if (data.length < PAGE_SIZE) {
			break; // no meta (fallback): a short page is the last one.
		}
		offset += PAGE_SIZE;
	}

	return { upserted, newIds };
}

export async function refreshCardData(env: Env): Promise<RefreshResult> {
	const db = env.DB;

	const verRes = await fetch(`${YGO_API}/checkDBVer.php`);
	if (!verRes.ok) throw new Error(`checkDBVer failed: HTTP ${verRes.status}`);
	const verBody = (await verRes.json().catch(() => null)) as
		| Array<{ database_version?: string }>
		| null;
	const version = verBody?.[0]?.database_version;
	if (!version) throw new Error('checkDBVer returned no database_version');

	const current = await db
		.prepare('SELECT value FROM meta WHERE key = ?')
		.bind('database_version')
		.first<{ value: string | null }>();
	if (current?.value === version) {
		console.log(JSON.stringify({ event: 'card-refresh', skipped: true, version }));
		return { version, changed: false, upserted: 0, newIds: [] };
	}

	const { upserted, newIds } = await fetchAllPages(db);

	// Enqueue one image-delta message per new card id; the `CARD_IMAGES` consumer
	// re-hosts the passthrough JPEGs into R2. Chunked to the 100-message sendBatch cap.
	for (const part of chunk(newIds, 100)) {
		await env.CARD_IMAGES.sendBatch(part.map((id) => ({ body: { id } })));
	}

	// Only record the version once the whole run is done, so a mid-run failure
	// retries next time instead of silently marking a partial refresh complete.
	await db
		.prepare(
			`INSERT INTO meta (key, value) VALUES ('database_version', ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value`
		)
		.bind(version)
		.run();

	console.log(
		JSON.stringify({ event: 'card-refresh', skipped: false, version, upserted, newIds })
	);
	return { version, changed: true, upserted, newIds };
}
