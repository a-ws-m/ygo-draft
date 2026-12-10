import { createAuthClient } from 'better-auth/svelte';
import { anonymousClient } from 'better-auth/client/plugins';

/**
 * Browser-side better-auth client. Same-origin, so no `baseURL` is needed.
 * The anonymous plugin adds `authClient.signIn.anonymous()`.
 */
export const authClient = createAuthClient({
	plugins: [anonymousClient()]
});
