import { BETTER_AUTH_URL, BETTER_AUTH_SECRET, TURNSTILE_SECRET_KEY } from '$app/env/private';
import { building } from '$app/env';
import { waitUntil } from 'cloudflare:workers';
import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous, captcha } from 'better-auth/plugins';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { getRequestEvent } from '$app/server';
import { db } from '#lib/server/db/index.ts';
import * as schema from '#lib/server/db/schema.ts';

/**
 * Cloudflare's always-passing Turnstile *test* secret. Used only when no real
 * secret is configured (local dev). Production MUST set the real secret with
 * `npx wrangler secret put TURNSTILE_SECRET_KEY`.
 */
const TURNSTILE_TEST_SECRET = '1x0000000000000000000000000000000AA';

/**
 * Server-side better-auth instance. The app is anonymous-only for now: the
 * `anonymous()` plugin mints a real `user` row (`isAnonymous: true`) plus a
 * session, and the captcha plugin keeps bots off the sign-in endpoint.
 *
 * `baseURL` has to match the request origin exactly — `svelteKitHandler`
 * compares origins and drops every auth request on a mismatch. Dev gets
 * `http://localhost:4173` from `.dev.vars`; production sets the real URL.
 * Secrets live in the Worker env (`$app/env/private`), never in the repo.
 */
export const auth = betterAuth({
	baseURL: BETTER_AUTH_URL,
	// Prerendering imports this module in Node with no runtime secrets. A
	// throwaway secret keeps `init()` from failing during the build; at runtime
	// `building` is false, so a missing secret still fails closed in production.
	secret: BETTER_AUTH_SECRET || (building ? 'prerender-only-placeholder-secret' : undefined),
	// D1 rejects `BEGIN`, so the adapter's per-operation transactions stay off.
	// `db` is the lazy D1 proxy from `./db` — it resolves the per-request binding
	// on use, so nothing touches D1 at module load (build/CLI generate).
	database: drizzleAdapter(db, { provider: 'sqlite', schema, transaction: false }),
	user: {
		// Self-serve account deletion (GDPR). Anonymous users also have the
		// built-in `/api/auth/delete-anonymous-user`; this gives real accounts the
		// same right through `/api/auth/delete-user` (with a password/token later).
		deleteUser: { enabled: true }
	},
	advanced: {
		// Workers don't set X-Forwarded-For; the runtime reports the client IP on
		// `cf-connecting-ip`.
		ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
		// Deferred work must ride the request's ExecutionContext or it is dropped.
		backgroundTasks: { handler: (promise) => waitUntil(promise) }
	},
	experimental: {
		// better-auth lazily imports `@opentelemetry/api` for spans, but that
		// package is not installed and Vite resolves the dynamic import to an empty
		// stub — the tracer is then undefined and crashes the first auth call. We
		// collect no spans, so turn instrumentation off.
		instrumentation: { enabled: false }
	},
	plugins: [
		anonymous(),
		// Bot protection for the anonymous sign-in endpoint. The browser sends the
		// Turnstile token in the `x-captcha-response` header.
		captcha({
			provider: 'cloudflare-turnstile',
			secretKey: TURNSTILE_SECRET_KEY || TURNSTILE_TEST_SECRET,
			endpoints: ['/sign-in/anonymous']
		}),
		sveltekitCookies(getRequestEvent) // make sure this is the last plugin in the array
	]
});
