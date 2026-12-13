import { error } from '@sveltejs/kit';
import type { EntryGenerator, PageLoad } from './$types';
import { ORIGIN, guides } from '#lib/content/guides.ts';

// Each guide is prerendered to its own static HTML file so crawlers get real
// copy, <title> and canonical without a server round-trip.
export const prerender = true;

export const entries: EntryGenerator = () => guides.map((guide) => ({ slug: guide.slug }));

export const load: PageLoad = ({ params }) => {
	const guide = guides.find((g) => g.slug === params.slug);
	if (!guide) error(404, 'Guide not found');

	return { guide, origin: ORIGIN };
};
