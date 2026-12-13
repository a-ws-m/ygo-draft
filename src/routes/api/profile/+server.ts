import { and, eq, ne } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { cards, user } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { isDisplayNameAllowed } from '#lib/server/profanity.ts';

export const prerender = false;

const NAME_MAX = 40;
const HANDLE_MIN = 3;
const HANDLE_MAX = 24;
const HANDLE_RE = /^[a-z0-9-]+$/;
// svelte-easy-crop gives pixel offsets and a zoom factor. These bounds are a
// sanity guard, not a crop engine: finite, non-absurd numbers only.
const CROP_COORD_MAX = 10_000;
const CROP_SCALE_MAX = 10;

type Crop = { x: number; y: number; scale: number };

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Parse+validate a `{ x, y, scale }` crop. `zoom` is accepted as an alias for `scale`. */
const parseCrop = (value: unknown): Crop | null | string => {
	if (value === null) return null; // caller treats null as "clear"
	if (typeof value !== 'object' || Array.isArray(value)) return 'pfp_crop must be an object';
	const { x, y } = value as Record<string, unknown>;
	const scale = (value as Record<string, unknown>).scale ?? (value as Record<string, unknown>).zoom;
	if (!isFiniteNumber(x) || Math.abs(x) > CROP_COORD_MAX) return 'pfp_crop.x is out of range';
	if (!isFiniteNumber(y) || Math.abs(y) > CROP_COORD_MAX) return 'pfp_crop.y is out of range';
	if (!isFiniteNumber(scale) || scale <= 0 || scale > CROP_SCALE_MAX)
		return 'pfp_crop.scale is out of range';
	return { x, y, scale };
};

/** PATCH the caller's own profile. Writes through Drizzle, never better-auth. */
export const PATCH = async ({ request, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body || typeof body !== 'object') return fail(400, 'Expected a JSON object');

	const set: Partial<typeof user.$inferInsert> = {};
	let touched = false;

	if ('name' in body) {
		const name = typeof body.name === 'string' ? body.name.trim() : '';
		if (name.length < 1 || name.length > NAME_MAX)
			return fail(400, `name must be 1..${NAME_MAX} characters`);
		if (!isDisplayNameAllowed(name)) return fail(400, 'name contains disallowed language');
		set.name = name;
		touched = true;
	}

	if ('handle' in body) {
		if (body.handle === null) {
			set.handle = null;
			touched = true;
		} else {
			const handle = typeof body.handle === 'string' ? body.handle.toLowerCase() : '';
			if (handle.length < HANDLE_MIN || handle.length > HANDLE_MAX)
				return fail(400, `handle must be ${HANDLE_MIN}..${HANDLE_MAX} characters`);
			if (!HANDLE_RE.test(handle)) return fail(400, 'handle may only contain a-z, 0-9 and -');
			if (!isDisplayNameAllowed(handle)) return fail(400, 'handle contains disallowed language');
			set.handle = handle;
			touched = true;
		}
	}

	if ('pfp_card_id' in body) {
		if (body.pfp_card_id === null) {
			set.pfp_card_id = null;
			touched = true;
		} else {
			const id = body.pfp_card_id;
			if (!Number.isInteger(id) || (id as number) <= 0)
				return fail(400, 'pfp_card_id must be a positive integer');
			touched = true;
			set.pfp_card_id = id as number;
		}
	}

	if ('pfp_crop' in body) {
		const crop = parseCrop(body.pfp_crop);
		if (typeof crop === 'string') return fail(400, crop);
		set.pfp_crop = crop ? JSON.stringify(crop) : null;
		touched = true;
	}

	if (!touched) return fail(400, 'No profile fields to update');

	const db = getDb();

	// `cards` is the avatar source; a stale id would render a broken crop.
	if (set.pfp_card_id != null) {
		const [card] = await db
			.select({ id: cards.id })
			.from(cards)
			.where(eq(cards.id, set.pfp_card_id));
		if (!card) return fail(400, `card_id ${set.pfp_card_id} does not exist`);
	}

	// Display names are unique too (a unique index backs `user.name`). Claim it
	// only if no other user holds it (409, not 500), mirroring the handle check.
	if (set.name != null) {
		const [taken] = await db
			.select({ id: user.id })
			.from(user)
			.where(and(eq(user.name, set.name), ne(user.id, locals.user.id)));
		if (taken) return fail(409, 'That display name is already taken');
	}

	// Claim the handle only if no other user holds it (409, not 500). The unique
	// index is the real guard; this just makes the normal clash a clean error.
	if (set.handle != null) {
		const [taken] = await db
			.select({ id: user.id })
			.from(user)
			.where(and(eq(user.handle, set.handle), ne(user.id, locals.user.id)));
		if (taken) return fail(409, 'That handle is already taken');
	}

	try {
		await db.update(user).set(set).where(eq(user.id, locals.user.id));
	} catch (e) {
		// Unique-index violation raced past the checks above. Tell the two unique
		// columns apart by the constraint the DB names in the error.
		const message = String(e);
		if (message.includes('UNIQUE')) {
			return fail(
				409,
				message.includes('user.name')
					? 'That display name is already taken'
					: 'That handle is already taken'
			);
		}
		console.error('Failed to update profile', e);
		return fail(500, 'Failed to update profile');
	}

	const [row] = await db
		.select({
			id: user.id,
			name: user.name,
			email: user.email,
			handle: user.handle,
			pfp_card_id: user.pfp_card_id,
			pfp_crop: user.pfp_crop
		})
		.from(user)
		.where(eq(user.id, locals.user.id));

	return Response.json({
		...row,
		pfp_crop: row.pfp_crop ? JSON.parse(row.pfp_crop) : null
	});
};
