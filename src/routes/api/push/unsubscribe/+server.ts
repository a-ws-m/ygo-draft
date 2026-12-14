import { json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { pushSubscriptions } from '#lib/server/db/schema.ts';
import type { RequestHandler } from './$types';

export const prerender = false;

const NO_STORE = { 'cache-control': 'no-store' } as const;

/**
 * Drop this user's stored row for one endpoint (they turned notifications off on
 * this device, or the browser invalidated the subscription). Scoped to the
 * signed-in user so it can never delete another user's row, and idempotent.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) return json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });

	const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
	const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
	if (!endpoint) return json({ error: 'endpoint required' }, { status: 400, headers: NO_STORE });

	await getDb()
		.delete(pushSubscriptions)
		.where(
			and(eq(pushSubscriptions.userId, locals.user.id), eq(pushSubscriptions.endpoint, endpoint))
		);

	return json({ ok: true }, { headers: NO_STORE });
};
