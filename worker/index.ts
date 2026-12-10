/**
 * Worker entry point. The adapter only emits a `fetch` handler, so this wrapper
 * forwards requests to it. Later migration phases add scheduled()/Durable Objects here.
 */
import svelteKitWorker from '@sveltekit-worker';

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		return svelteKitWorker.fetch(request, env, ctx);
	}
} satisfies ExportedHandler<Env>;
