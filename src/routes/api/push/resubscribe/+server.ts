import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { pushSubscriptions } from '#lib/server/db/schema.ts';
import { asHttpsUrl, parseSubscription } from '#lib/server/push-subscription.ts';
import type { RequestHandler } from './$types';

export const prerender = false;

const NO_STORE = { 'cache-control': 'no-store' } as const;

/**
 * Handle `pushsubscriptionchange`: replace a device's row with its new endpoint
 * so the device is not silently lost (`static/sw.js` posts here).
 *
 * Two ways to authorise, because a service worker cannot refresh a session:
 *  - a valid session — upsert for that user, exactly like `/api/push/subscribe`;
 *  - no session — when `oldEndpoint` matches a stored row. The old endpoint is a
 *    capability only the device and the server hold, so matching it authorises
 *    replacing *that* row. A request matching nothing is always refused.
 *
 * This is the backstop, not the main path: the browser also fires
 * `pushsubscriptionchange` unreliably (notably Safari), so the settings panel
 * re-posts the live subscription on each visit.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const body = (await request.json().catch(() => null)) as { oldEndpoint?: unknown } | null;
	const parsed = parseSubscription(body);
	if (!parsed) return json({ error: 'invalid subscription' }, { status: 400, headers: NO_STORE });

	const oldEndpoint = asHttpsUrl(body?.oldEndpoint);
	const userId = locals.user?.id ?? (await storedUserIdFor(oldEndpoint));
	if (!userId) return json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });

	await getDb()
		.insert(pushSubscriptions)
		.values({ userId, ...parsed })
		.onConflictDoUpdate({
			target: pushSubscriptions.endpoint,
			set: { userId, ...parsed, updatedAt: new Date() }
		});

	// Drop the superseded row once the replacement is stored.
	if (oldEndpoint && oldEndpoint !== parsed.endpoint) {
		await getDb().delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, oldEndpoint));
	}

	return json({ ok: true }, { headers: NO_STORE });
};

/** The owner of a stored `oldEndpoint`, or null when nothing matches (or none was given). */
async function storedUserIdFor(oldEndpoint: string | null): Promise<string | null> {
	if (!oldEndpoint) return null;
	const [row] = await getDb()
		.select({ userId: pushSubscriptions.userId })
		.from(pushSubscriptions)
		.where(eq(pushSubscriptions.endpoint, oldEndpoint));
	return row?.userId ?? null;
}
