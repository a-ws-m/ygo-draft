import { json } from '@sveltejs/kit';
import { inArray } from 'drizzle-orm';
import { getDb } from '$lib/server/db';
import { cards } from '$lib/server/db/schema';
import { toCard } from '$lib/server/api';

export const prerender = false;

const YGO_API = 'https://db.ygoprodeck.com/api/v7/cardinfo.php';
const BATCH = 200; // YGOProDeck accepts at most ~200 ids per request.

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
	if (ids.length === 0) return json({ cards: [] });

	const db = getDb();
	const existing = await db.select().from(cards).where(inArray(cards.id, ids));
	const found = new Set(existing.map((c) => c.id));
	const missing = ids.filter((id) => !found.has(id));

	// Sequential batches keep us well under YGOProDeck's ~20 req/s.
	for (let i = 0; i < missing.length; i += BATCH) {
		const batch = missing.slice(i, i + BATCH);
		const res = await fetch(`${YGO_API}?id=${batch.join(',')}&misc=yes`);
		if (!res.ok) continue; // an unknown id makes the whole batch 400; skip it rather than fail.
		const body = (await res.json()) as { data?: Array<{ id: number; name: string; type: string }> };
		if (!Array.isArray(body.data) || body.data.length === 0) continue;
		const rows = body.data.map((c) => ({ id: c.id, name: c.name, type: c.type, apiData: c }));
		await db.insert(cards).values(rows).onConflictDoNothing();
	}

	const all = await db.select().from(cards).where(inArray(cards.id, ids));
	return json({ cards: all.map(toCard) });
};
