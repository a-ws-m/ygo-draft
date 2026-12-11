import { sql } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { cards } from '#lib/server/db/schema.ts';

export const prerender = false;

const LIMIT = 20;
// D1 rejects a LIKE pattern over 50 bytes. The '%' || term || '%' pattern adds
// one byte per side, so clamp the *term* to 40 bytes (UTF-8) to stay clear.
const MAX_TERM_BYTES = 40;

/** Public card-name search for the avatar picker: `{ id, name, type }`, max 20. */
export const GET = async ({ url }) => {
	const q = (url.searchParams.get('q') ?? '').trim();
	if (!q) return Response.json({ cards: [] });

	let term = q;
	while (new TextEncoder().encode(term).length > MAX_TERM_BYTES) term = term.slice(0, -1);

	const db = getDb();
	const rows = await db
		.select({ id: cards.id, name: cards.name, type: cards.type })
		.from(cards)
		.where(sql`${cards.name} LIKE '%' || ${term} || '%'`)
		.limit(LIMIT);

	return Response.json({ cards: rows });
};
