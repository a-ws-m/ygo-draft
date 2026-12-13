import type { RequestHandler } from './$types';
import { ORIGIN, guides } from '#lib/content/guides.ts';
import { getDb } from '#lib/server/db/index.ts';
import { listPublicCubeUrls } from '#lib/server/cubes.ts';

// Dynamic, not prerendered: the public cube library is DB-backed, so a
// build-time sitemap can never see published cubes. `prerender = false` (a
// child route overrides the root `+layout.ts`'s `prerender = true`) makes the
// Worker query D1 per request.
export const prerender = false;

const STATIC_ROUTES = [
	'/',
	'/create',
	'/cubes',
	'/guides',
	...guides.map((g) => `/guides/${g.slug}`)
];

// Hard ceiling on the URL set (static + cubes). 5,000 is far beyond today's
// corpus, well under the 50,000-URL/50 MB sitemap limits, and bounds the D1 read
// and response size. Newest-updated cubes win when the cap is hit.
const MAX_URLS = 5000;

export const GET: RequestHandler = async () => {
	const cubes = await listPublicCubeUrls(getDb(), Math.max(0, MAX_URLS - STATIC_ROUTES.length));

	const urls = [
		...STATIC_ROUTES.map((route) => `\t<url>\n\t\t<loc>${ORIGIN}${route}</loc>\n\t</url>`),
		...cubes.map(
			(c) =>
				`\t<url>\n\t\t<loc>${ORIGIN}/cubes/${c.id}</loc>\n\t\t<lastmod>${c.updatedAt.toISOString()}</lastmod>\n\t</url>`
		)
	].join('\n');
	const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;

	return new Response(body, {
		headers: {
			'Content-Type': 'application/xml',
			'Cache-Control': 'public, max-age=3600'
		}
	});
};
