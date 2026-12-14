/**
 * Worker entry point. The adapter only emits a `fetch` handler, so this wrapper
 * forwards requests to it. It also owns the realtime surface: draft socket
 * upgrades are verified and forwarded to the per-draft `DraftRoom` Durable
 * Object, which is otherwise unreachable (no public route, binding access only).
 */
import svelteKitWorker from '@sveltekit-worker';
import { DraftRoom } from './draft-room';
import { verifyDraftTicket } from '../src/lib/draft-ticket';
import { refreshCardData } from '../src/lib/server/card-data';
import { sweepAnonymousUsers } from '../src/lib/server/gdpr';
import { deleteExpiredDrafts } from '../src/lib/server/retention';

export { DraftRoom };

const DRAFT_SOCKET = /^\/api\/drafts\/([^/]+)\/socket$/;

// Files routed through this Worker (`assets.run_worker_first` in wrangler.jsonc) so
// their caching can be set here. A browser caches a service-worker script for up to
// 24 hours, so a stale worker would hide a deploy from every existing install; the
// manifest is included so an install/metadata change lands promptly.
const FRESH_ASSET_PATHS = new Set(['/sw.js', '/manifest.webmanifest']);

// Cron triggers, mirrored in wrangler.jsonc `triggers.crons`. Kept as literals so
// the handler branches on the exact expressions the platform dispatches.
const CARD_REFRESH_CRON = '0 3 * * *'; // daily 03:00 UTC
const GDPR_SWEEP_CRON = '0 4 * * 0'; // weekly, Sunday 04:00 UTC
const DRAFT_RETENTION_CRON = '0 5 * * 0'; // weekly, Sunday 05:00 UTC (after the sweep)

// Card-image delta (CARD_IMAGES queue). Source images are passthrough JPEGs; R2
// serves them immutably under the public custom domain.
const YGO_IMAGES = 'https://images.ygoprodeck.com/images';
const CARD_IMAGE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
// Polite per-fetch pacing: YGOProDeck bans ~20 req/s, so pause before each
// upstream GET (two sizes per card → ~8 req/s, well under the threshold).
const CARD_IMAGE_PACING_MS = 250;

// Mirror of wrangler.jsonc `consumers[].max_retries`; `message.attempts` counts
// from 1, so the last delivery is `max_retries + 1`. Needed to detect it and
// re-enqueue instead of dropping (see the `queue` handler).
const CARD_IMAGE_MAX_RETRIES = 5;
// A card id is enqueued only when *new* (`card-data.ts`), so a dropped message
// would leave that card's image permanently unhosted. On final failure, hand the
// id back to the queue with a long delay instead — the ingest is idempotent
// (`storeCardImage` skips existing R2 objects), so a late success is harmless.
const CARD_IMAGE_REDELIVER_DELAY_S = 12 * 60 * 60;

type CardImageMessage = { id: number };

/** Store one upstream JPEG in R2 under `key`, skipping objects that already exist. */
async function storeCardImage(env: Env, key: string, url: string): Promise<void> {
	if (await env.IMAGES.head(key)) return; // idempotent — re-delivery is a no-op
	await new Promise((r) => setTimeout(r, CARD_IMAGE_PACING_MS));
	const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
	if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
	await env.IMAGES.put(key, res.body, {
		httpMetadata: { contentType: 'image/jpeg', cacheControl: CARD_IMAGE_CACHE_CONTROL }
	});
}

/** Re-host both sizes of one card id (`cards/{id}` and `cards/{id}_small`). */
async function ingestCardImages(env: Env, id: number): Promise<void> {
	await Promise.all([
		storeCardImage(env, `cards/${id}`, `${YGO_IMAGES}/cards/${id}.jpg`),
		storeCardImage(env, `cards/${id}_small`, `${YGO_IMAGES}/cards_small/${id}.jpg`)
	]);
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const match = request.method === 'GET' && DRAFT_SOCKET.exec(url.pathname);
		if (match) {
			const draftId = decodeURIComponent(match[1]);
			const secret = env.LIVE_TICKET_SECRET;
			const ticket =
				secret && (await verifyDraftTicket(url.searchParams.get('ticket') ?? '', secret, draftId));
			if (!ticket) return new Response('Unauthorized', { status: 401 });
			// Hand the verified identity to the DO; it trusts this header because the
			// DO is only reachable through this Worker.
			const headers = new Headers(request.headers);
			headers.set('x-draft-user-id', ticket.userId);
			return env.DRAFT_ROOM.getByName(draftId).fetch(new Request(request, { headers }));
		}
		const response = await svelteKitWorker.fetch(request, env, ctx);
		if (!FRESH_ASSET_PATHS.has(url.pathname)) return response;
		// Clone rather than mutate: an asset response's headers may be immutable.
		const headers = new Headers(response.headers);
		headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers
		});
	},

	/**
	 * Cron entry (replaces the old Supabase pg_cron → Edge Function chain). Work
	 * rides `ctx.waitUntil` so it outlives the scheduled event; each job handles
	 * its own errors (they surface in Workers Logs via console.error).
	 */
	scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
		if (controller.cron === CARD_REFRESH_CRON) {
			ctx.waitUntil(refreshCardData(env).catch((err) => console.error(err)));
		} else if (controller.cron === GDPR_SWEEP_CRON) {
			ctx.waitUntil(sweepAnonymousUsers(env).catch((err) => console.error(err)));
		} else if (controller.cron === DRAFT_RETENTION_CRON) {
			ctx.waitUntil(deleteExpiredDrafts(env).catch((err) => console.error(err)));
		}
	},

	/**
	 * Card-image delta consumer. One message per newly-seen card id (enqueued by
	 * `refreshCardData`); each re-host is idempotent, and a failure retries only
	 * that message. The runtime owns batch sizing/delivery. A message that fails
	 * its final retry is re-enqueued (dead-lettered) rather than dropped, since the
	 * id is never re-enqueued once it exists in `cards`.
	 */
	async queue(batch: MessageBatch<CardImageMessage>, env: Env): Promise<void> {
		for (const message of batch.messages) {
			try {
				await ingestCardImages(env, message.body.id);
				message.ack();
			} catch (err) {
				console.error(
					JSON.stringify({
						event: 'card-image',
						id: message.body.id,
						attempts: message.attempts,
						error: String(err)
					})
				);
				if (message.attempts > CARD_IMAGE_MAX_RETRIES) {
					// Final delivery failed — re-enqueue with a long delay so a
					// transient upstream outage is recovered later; ack to drop
					// this exhausted message.
					await env.CARD_IMAGES.send(message.body, {
						delaySeconds: CARD_IMAGE_REDELIVER_DELAY_S
					});
					message.ack();
				} else {
					message.retry({ delaySeconds: 30 });
				}
			}
		}
	}
} satisfies ExportedHandler<Env, CardImageMessage>;
