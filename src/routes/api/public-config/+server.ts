import { json } from '@sveltejs/kit';

export const prerender = false;

/**
 * Public runtime config the browser cannot get from the bundle: `.dev.vars` is
 * not inlined by `vite build`, so the Turnstile *sitekey* (a `vars` binding) is
 * only readable here at runtime. The matching secret stays server-side.
 */
export const GET = ({ platform }) =>
	json(
		{ turnstileSitekey: platform?.env?.TURNSTILE_SITEKEY ?? '' },
		{ headers: { 'cache-control': 'no-store' } }
	);
