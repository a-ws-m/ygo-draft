/**
 * Worker entry point. The adapter only emits a `fetch` handler, so this wrapper
 * forwards requests to it. It also owns the realtime surface: draft socket
 * upgrades are verified and forwarded to the per-draft `DraftRoom` Durable
 * Object, which is otherwise unreachable (no public route, binding access only).
 */
import svelteKitWorker from '@sveltekit-worker';
import { DraftRoom } from './draft-room';
import { verifyDraftTicket } from '../src/lib/draft-ticket';

export { DraftRoom };

const DRAFT_SOCKET = /^\/api\/drafts\/([^/]+)\/socket$/;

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
	}
} satisfies ExportedHandler<Env>;
