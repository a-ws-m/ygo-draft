import type { auth } from '#lib/server/auth.ts';

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		interface Platform {
			env: Env;
			ctx: ExecutionContext;
			caches: CacheStorage;
			cf?: IncomingRequestCfProperties;
		}

		// The session shape (including the anonymous plugin's `isAnonymous`) is
		// inferred straight from the server auth instance.
		interface Locals {
			user?: typeof auth.$Infer.Session.user;
			session?: typeof auth.$Infer.Session.session;
		}

		// interface Error {}
		// interface PageData {}
		// interface PageState {}
	}

	// Secrets set with `wrangler secret put` are not in `wrangler.jsonc`, so the
	// generated Env type cannot see them. Declare the two the Discord REST client
	// reads directly; `$app/env/private` covers the SvelteKit-side names.
	interface Env {
		DISCORD_BOT_TOKEN: string;
		DISCORD_CLIENT_ID: string;
	}
	namespace Cloudflare {
		interface Env {
			DISCORD_BOT_TOKEN: string;
			DISCORD_CLIENT_ID: string;
		}
	}
}

export {};
