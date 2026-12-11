import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';
import type { CubeDetailResponse } from '#lib/api/types.ts';

/**
 * Cube detail pages are DB-backed, so this route opts **out** of the root
 * `+layout.ts`'s `prerender = true`: SvelteKit lets a child route override a
 * parent's option, and `prerender = false` excludes it from the prerender
 * manifest so the Worker SSRs each cube on request — crawlers get the cube's
 * real name and description, not an empty shell.
 */
export const prerender = false;

/**
 * Server-renders the cube by calling the internal `/api/cubes/{id}` endpoint, so
 * the page's `<svelte:head>` (title, description, canonical, OG) and header
 * carry real content. The API 404s a missing or removed cube, which becomes the
 * route's 404 page; anything else is a server error.
 *
 * The returned `cube` includes the `cards` blob (`card_id` + `custom_rarity`),
 * which the page hydrates into card bodies on the client.
 */
export const load: PageLoad = async ({ fetch, params }) => {
	const res = await fetch(`/api/cubes/${params.id}`);
	if (res.status === 404) error(404, 'Cube not found');
	if (!res.ok) error(500, 'The cube library is unavailable right now. Please try again.');

	const { cube } = (await res.json()) as CubeDetailResponse;
	return { cube };
};
