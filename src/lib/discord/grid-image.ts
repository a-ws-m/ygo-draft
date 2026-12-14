/**
 * Compose a whole pack/board into one image and cache it in R2, for the Discord
 * turn messages. `card-grid.ts` does the pixels; this owns the I/O around it:
 * read the `cards/{id}_small` JPEGs from R2 (in-account, no egress), compose, and
 * cache the result at `grids/<hash>.jpg` so an unchanged board is a cache read
 * rather than a recompose.
 *
 * Composition is deliberately capped: the measured wasm peak grows ~11.45 B/px
 * against workerd's 128 MB isolate, and 49 cards (7×7, ~5.6 Mpx) peaks at 67 MB.
 * Above {@link MAX_CARDS} this returns null and the caller posts text only — a
 * turn must never become unplayable because the image was too big to draw.
 */
import { composeCardGrid } from './card-grid.ts';

/** The attachment's filename; the embed references it as `attachment://cards.jpg`. */
export const GRID_FILENAME = 'cards.jpg';

/** Measured-safe ceiling (7×7). A pack is 15–25 and a grid board ≤25, so this is headroom. */
export const MAX_CARDS = 49;

/** R2 key prefix for composed grids; the hash makes it stable and non-enumerable. */
const CACHE_PREFIX = 'grids/';
const CACHE_META = {
	contentType: 'image/jpeg',
	cacheControl: 'public, max-age=31536000, immutable'
} as const;

/** The stable composition identity: draft + ordered card ids + columns, SHA-256 hex. */
export async function gridHash(
	draftId: string,
	cardIds: number[],
	columns: number
): Promise<string> {
	const input = `${draftId}|${columns}|${cardIds.join(',')}`;
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ComposedImage {
	bytes: Uint8Array;
	/** The composition hash, stored on the binding to skip re-uploads when unchanged. */
	hash: string;
}

/**
 * Compose `cardIds` (row-major) into a JPEG, reading the R2 cache first. Returns
 * null when the set is empty/over {@link MAX_CARDS}, a source image is missing, or
 * composition throws — the caller then posts without the image. Never throws.
 */
export async function composeDraftImage(
	env: Env,
	draftId: string,
	cardIds: number[],
	columns: number
): Promise<ComposedImage | null> {
	if (cardIds.length === 0 || cardIds.length > MAX_CARDS) return null;
	const hash = await gridHash(draftId, cardIds, columns);
	const key = `${CACHE_PREFIX}${hash}.jpg`;
	try {
		const cached = await env.IMAGES.get(key);
		if (cached) return { bytes: new Uint8Array(await cached.arrayBuffer()), hash };

		const cards: Uint8Array[] = [];
		for (const id of cardIds) {
			const obj = await env.IMAGES.get(`cards/${id}_small`);
			if (!obj) return null; // a missing source would leave a hole in the board
			cards.push(new Uint8Array(await obj.arrayBuffer()));
		}
		const bytes = await composeCardGrid({ cards, columns });
		await env.IMAGES.put(key, bytes, { httpMetadata: CACHE_META });
		return { bytes, hash };
	} catch (err) {
		console.error(JSON.stringify({ event: 'card-grid-compose-failed', draftId, err: String(err) }));
		return null;
	}
}
