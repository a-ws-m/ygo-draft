import { json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';
import { pushSubscriptions } from '#lib/server/db/schema.ts';
import { parseSubscription } from '#lib/server/push-subscription.ts';
import type { RequestHandler } from './$types';

export const prerender = false;

/** Per-user responses; never cached. */
const NO_STORE = { 'cache-control': 'no-store' } as const;

/**
 * Register (or refresh) this device's push subscription. Upserts on `endpoint`,
 * so a re-subscribe from the same browser replaces its row — and, since an
 * endpoint identifies one device, it is reassigned to whoever is signed in now.
 * Also the reconcile target: the client re-posts its live subscription on each
 * visit, and a known one is a no-op.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });

	const parsed = parseSubscription(await request.json().catch(() => null));
	if (!parsed) return json({ error: 'invalid subscription' }, { status: 400, headers: NO_STORE });

	await getDb()
		.insert(pushSubscriptions)
		.values({ userId: locals.user.id, ...parsed })
		.onConflictDoUpdate({
			target: pushSubscriptions.endpoint,
			set: { userId: locals.user.id, ...parsed, updatedAt: new Date() }
		});

	// Never echo the endpoint back (capability URL).
	return json({ ok: true }, { headers: NO_STORE });
};
