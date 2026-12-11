import type { PageLoad } from './$types';

// Public, crawlable guide index — prerendered to a static HTML file.
export const prerender = true;

export const load: PageLoad = async () => {
	return {};
};
