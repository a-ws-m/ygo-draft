import { env } from 'cloudflare:workers';

export const prerender = false;

/**
 * Public runtime config the browser cannot get from the bundle: `.dev.vars` is
 * not inlined by `vite build`, so the Turnstile *sitekey* (a `vars` binding) is
 * only readable here at runtime. The matching secret stays server-side.
 */
export const GET = () =>
	Response.json(
		{ turnstileSitekey: env.TURNSTILE_SITEKEY ?? '' },
		{ headers: { 'cache-control': 'no-store' } }
	);
