import type { PageLoad } from './$types';
import { CUBE_PAGE_SIZE, type CubeListResponse, type PublicCubeRow } from '#lib/api/types.ts';

/**
 * The public cube library is DB-backed, so this page opts **out** of the root
 * `+layout.ts`'s `prerender = true`: SvelteKit lets a child route override a
 * parent's option, and `prerender = false` excludes it from the prerender
 * manifest so the Worker serves it dynamically (SSR) on every request.
 */
export const prerender = false;

const LOAD_ERROR = 'The cube library is unavailable right now. Please try again.';

const empty = () => ({ cubes: [] as PublicCubeRow[], favouritedIds: [] as string[], error: null });

/**
 * Server-renders the cube list so crawlers see real cube names and crawlable
 * `/cubes/{id}` links. Sort/window/search are client-side state, so the only URL
 * param this load reads is `?mine=1` — the draft screen's "My cubes" deep link.
 * `prerender = false`, so search params are available here; the canonical link
 * stays the clean `/cubes`.
 *
 * `?mine=1` needs a session, and the page's Mine switch only shows to a
 * signed-in visitor, so a 401 (no session) falls back to the public list.
 *
 * `favouritedIds` seeds the star state for a signed-in visitor: the list endpoint
 * carries no per-cube favourite flag, so the caller's favourites are fetched
 * separately (with no session that request 401s, which we treat as "none").
 */
export const load: PageLoad = async ({ fetch, url }) => {
	const mine = url.searchParams.get('mine') === '1';
	try {
		// One page only: the rest is fetched on demand ("Load more"), so the SSR
		// HTML stays bounded however many cubes are published.
		const listUrl = (params: string) => `/api/cubes?limit=${CUBE_PAGE_SIZE}${params}`;
		let res = await fetch(listUrl(mine ? '&mine=1' : ''));
		if (!res.ok && mine) res = await fetch(listUrl(''));
		if (!res.ok) return { ...empty(), error: LOAD_ERROR };
		const { cubes } = (await res.json()) as CubeListResponse;

		let favouritedIds: string[] = [];
		try {
			const favRes = await fetch('/api/cubes?favourites=1&limit=200');
			if (favRes.ok)
				favouritedIds = ((await favRes.json()) as CubeListResponse).cubes.map((c) => c.id);
		} catch {
			/* no session — no favourites */
		}

		return { cubes, favouritedIds, error: null };
	} catch {
		return { ...empty(), error: LOAD_ERROR };
	}
};
