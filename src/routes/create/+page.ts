import { redirect } from '@sveltejs/kit';

// `/create` is retired: the cube creator now lives on the prerendered landing
// page (`/`). Not prerendered, so the Worker answers with a real 308 and any
// inbound link (or bookmark) keeps its equity. (Untyped load on purpose: a
// redirect-only load takes no inputs, and `./$types` only exists post-sync.)
export const prerender = false;

export const load = () => {
	redirect(308, '/');
};
