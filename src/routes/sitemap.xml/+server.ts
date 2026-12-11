import type { RequestHandler } from './$types';
import { ORIGIN, guides } from '#lib/content/guides.ts';

// Prerendered to a static asset at build time: `.svelte-kit/cloudflare/sitemap.xml`.
export const prerender = true;

const ROUTES = ['/', '/create', '/guides', ...guides.map((g) => `/guides/${g.slug}`)];

export const GET: RequestHandler = () => {
	const urls = ROUTES.map((route) => `\t<url>\n\t\t<loc>${ORIGIN}${route}</loc>\n\t</url>`).join(
		'\n'
	);
	const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;

	return new Response(body, { headers: { 'Content-Type': 'application/xml' } });
};
