import type { Handle } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { auth } from '#lib/server/auth.ts';
import { svelteKitHandler } from 'better-auth/svelte-kit';

/**
 * Populate `locals` from the better-auth session, then let `svelteKitHandler`
 * serve the auth endpoints. This app is public, so there is no route guard or
 * redirect to a login page — an anonymous session is a valid visitor.
 */
export const handle: Handle = async ({ event, resolve }) => {
	// Prerendering runs this hook inside the Node build (no Worker bindings, no
	// runtime secrets) and better-auth needs both. Skip auth while building — the
	// static HTML carries no session and the client hydrates normally.
	if (building) return resolve(event);

	const session = await auth.api.getSession({ headers: event.request.headers });
	if (session) {
		event.locals.user = session.user;
		event.locals.session = session.session;
	}

	const response = await svelteKitHandler({ event, resolve, auth, building });

	// Cloudflare `_headers` don't apply to Worker-generated responses, so keep the
	// API out of the index here.
	if (event.url.pathname.startsWith('/api/')) {
		// Clone rather than mutate: a response served from `caches.default` has
		// immutable headers, and setting one throws at runtime.
		const headers = new Headers(response.headers);
		headers.set('X-Robots-Tag', 'noindex');
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers
		});
	}

	return response;
};
