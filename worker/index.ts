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

export { DraftRoom };

const DRAFT_SOCKET = /^\/api\/drafts\/([^/]+)\/socket$/;

// Cron triggers, mirrored in wrangler.jsonc `triggers.crons`. Kept as literals so
// the handler branches on the exact expressions the platform dispatches.
const CARD_REFRESH_CRON = '0 3 * * *'; // daily 03:00 UTC
const GDPR_SWEEP_CRON = '0 4 * * 0'; // weekly, Sunday 04:00 UTC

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
		return svelteKitWorker.fetch(request, env, ctx);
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
		}
	}
} satisfies ExportedHandler<Env>;
