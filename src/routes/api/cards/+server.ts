import { and, gt, inArray } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { cardMisses, cards } from '#lib/server/db/schema.ts';
import { fail, toCard } from '#lib/server/api.ts';

export const prerender = false;

const YGO_API = 'https://db.ygoprodeck.com/api/v7/cardinfo.php';
const FETCH_BATCH = 200; // YGOProDeck accepts at most ~200 ids per request.
const ID_CHUNK = 100; // D1 caps each statement at 100 bound parameters.
const ROW_CHUNK = 25; // cards has 4 cols → 4 × 25 = 100 bound params.
const MISS_READ_CHUNK = ID_CHUNK - 1; // the fetched_at predicate adds one parameter.
const MISS_WRITE_CHUNK = 50; // card_misses has 2 cols → 2 × 50 = 100 bound params.
const MAX_IDS = 500; // reject oversized requests rather than scanning them.
const PROBE_BUDGET = 20; // cap unknown-id bisection probes per request (self-DoS guard).
const MISS_TTL = 24 * 60 * 60 * 1000; // unknown ids are re-checked after a day.
// Public cards change rarely, so cache hard at the edge and in the browser. The
// Workers Cache API write below honours this max-age as its TTL.
const CACHE_HEADER = 'public, max-age=86400, stale-while-revalidate=86400';

type CardSelect = typeof cards.$inferSelect;
type YgoCard = { id: number; name: string; type: string };

const chunk = <T>(arr: T[], size: number): T[][] => {
	const out: T[][] = [];
	for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
	return out;
};

/**
 * Fetch cards from YGOProDeck, splitting a "not found" batch to isolate misses.
 * YGOProDeck 400s the *whole* batch when any id is unknown, so a failed batch is
 * bisected (sequentially, to stay under ~20 req/s) until each unknown id is alone
 * and cacheable. The bisection is capped at `PROBE_BUDGET` single-id probes per
 * request: once spent, remaining ids return unresolved (uncached) and retry next
 * request — so one client request can't fan out into hundreds of upstream calls.
 * 5xx/transient failures cache nothing, so they retry next request.
 */
async function fetchYgo(
	ids: number[],
	probes: { count: number }
): Promise<{ rows: YgoCard[]; misses: number[] }> {
	if (ids.length === 0) return { rows: [], misses: [] };
	if (probes.count >= PROBE_BUDGET) return { rows: [], misses: [] }; // budget spent
	const res = await fetch(`${YGO_API}?id=${ids.join(',')}&misc=yes`, {
		signal: AbortSignal.timeout(10_000)
	});
	if (res.ok) {
		const body = (await res.json().catch(() => null)) as { data?: YgoCard[] } | null;
		const data = Array.isArray(body?.data) ? body.data : [];
		const got = new Set(data.map((c) => c.id));
		return { rows: data, misses: ids.filter((id) => !got.has(id)) };
	}
	if (res.status < 400 || res.status >= 500) return { rows: [], misses: [] }; // transient
	if (ids.length === 1) {
		probes.count++;
		return { rows: [], misses: ids };
	}
	const mid = ids.length >> 1;
	const a = await fetchYgo(ids.slice(0, mid), probes);
	const b = await fetchYgo(ids.slice(mid), probes);
	return { rows: [...a.rows, ...b.rows], misses: [...a.misses, ...b.misses] };
}

/**
 * On-demand card populate + cache. Returns rows for the requested ids, fetching
 * any that are missing from YGOProDeck and inserting them. Public, no session.
 */
export const GET = async ({ url }) => {
	const ids = [
		...new Set(
			(url.searchParams.get('ids') ?? '')
				.split(',')
				.map((s) => Number.parseInt(s.trim(), 10))
				.filter((n) => Number.isInteger(n) && n > 0)
		)
	];
	if (ids.length === 0)
		return Response.json({ cards: [] }, { headers: { 'cache-control': CACHE_HEADER } });
	if (ids.length > MAX_IDS) return fail(413, `Too many ids (max ${MAX_IDS})`);

	// The response is a pure function of the id *set*, and cubes routinely share
	// id prefixes, so key on the set — sorted and joined — not on the request
	// path+query verbatim (a prefix must never alias a longer set). Integers hold
	// no comma, so the sorted join is unique per set. `ids` is already deduped.
	const cacheKey = `https://cards.cache/api/cards?ids=${[...ids].sort((a, b) => a - b).join(',')}`;
	// `caches.default` is Workers-only, and the DOM `CacheStorage` in svelte-check's
	// lib has no `default`, so reach it through a narrow cast. Under `vite dev`/node
	// it is simply absent and the route runs uncached.
	const cache = (
		globalThis as unknown as {
			caches?: {
				default: {
					match(url: string): Promise<Response | undefined>;
					put(url: string, res: Response): Promise<void>;
				};
			};
		}
	).caches?.default;
	const hit = await cache?.match(cacheKey);
	if (hit) return hit;

	const db = getDb();

	const existing: CardSelect[] = [];
	for (const part of chunk(ids, ID_CHUNK))
		existing.push(...(await db.select().from(cards).where(inArray(cards.id, part))));
	const found = new Set(existing.map((c) => c.id));

	// Ids known to be unknown from a recent request — skip the network for these.
	const since = new Date(Date.now() - MISS_TTL);
	const knownMissing = new Set<number>();
	for (const part of chunk(ids, MISS_READ_CHUNK)) {
		const rows = await db
			.select({ id: cardMisses.id })
			.from(cardMisses)
			.where(and(inArray(cardMisses.id, part), gt(cardMisses.fetchedAt, since)));
		for (const r of rows) knownMissing.add(r.id);
	}

	const missing = ids.filter((id) => !found.has(id) && !knownMissing.has(id));

	const probes = { count: 0 }; // shared bisection budget for this request
	for (const part of chunk(missing, FETCH_BATCH)) {
		const { rows, misses } = await fetchYgo(part, probes);
		for (const rows_chunk of chunk(rows, ROW_CHUNK))
			await db
				.insert(cards)
				.values(rows_chunk.map((c) => ({ id: c.id, name: c.name, type: c.type, apiData: c })))
				.onConflictDoNothing();
		if (misses.length)
			for (const part of chunk(misses, MISS_WRITE_CHUNK))
				await db
					.insert(cardMisses)
					.values(part.map((id) => ({ id, fetchedAt: new Date() })))
					.onConflictDoUpdate({ target: cardMisses.id, set: { fetchedAt: new Date() } });
	}

	const all: CardSelect[] = [];
	for (const part of chunk(ids, ID_CHUNK))
		all.push(...(await db.select().from(cards).where(inArray(cards.id, part))));

	const response = Response.json(
		{ cards: all.map(toCard) },
		{ headers: { 'cache-control': CACHE_HEADER } }
	);

	// Cache only a *complete* answer. An id still unresolved after the fetch pass
	// (upstream transient failure, or the probe budget was spent) means this
	// response is partial — caching it would pin the gap for the whole TTL.
	// Ids known to be unknown count as complete (absent by design).
	const present = new Set(all.map((c) => c.id));
	const settled = ids.every((id) => present.has(id) || knownMissing.has(id));
	// A cache write must never fail the request it is meant to speed up.
	if (cache && settled) await cache.put(cacheKey, response.clone()).catch(() => {});

	return response;
};
