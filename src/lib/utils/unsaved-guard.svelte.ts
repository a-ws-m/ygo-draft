import { browser } from '$app/env';
import { beforeNavigate, goto } from '$app/navigation';
import type { ResolvedPathname } from '$app/types';

interface Options {
	/** True while leaving would discard work that exists only in memory. */
	isDirty: () => boolean;
	/**
	 * Let this one navigation through without warning — for a destination that
	 * persists the work first (e.g. `/`'s draft start, where the draft form has
	 * already saved the cube before it navigates).
	 */
	allow?: (to: { url: URL }) => boolean;
}

/**
 * The one unsaved-changes guard, shared by the cube builder and `/` so the two
 * cannot drift. `beforeunload` covers close/reload and full-page (external)
 * links; SvelteKit's router does not, so `beforeNavigate` covers in-app links.
 * `willUnload` navigations are left to `beforeunload` — never warned twice.
 */
export function createUnsavedGuard(options: Options) {
	// Set before an intentional `goto` so the guard lets exactly that one through.
	let bypassGuard = false;
	let open = $state(false);
	let pendingHref = $state<string | null>(null);

	beforeNavigate(({ to, willUnload, cancel }) => {
		if (bypassGuard) {
			bypassGuard = false;
			return;
		}
		if (willUnload || !to || !options.isDirty()) return;
		if (options.allow?.(to)) return;
		cancel();
		pendingHref = to.url.pathname + to.url.search;
		open = true;
	});

	// Attached only while dirty, so a clean page never warns.
	$effect(() => {
		if (!browser || !options.isDirty()) return;
		const handler = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener('beforeunload', handler);
		return () => window.removeEventListener('beforeunload', handler);
	});

	return {
		/** Whether the Stay/Leave confirmation is showing. */
		get open() {
			return open;
		},
		/** Dismiss and stay on the page. */
		stay() {
			open = false;
		},
		/** Dismiss and re-issue the navigation the guard cancelled. */
		leave() {
			open = false;
			const href = pendingHref;
			pendingHref = null;
			if (!href) return;
			bypassGuard = true;
			// Captured from `to.url`, so this is already a resolved in-app pathname.
			goto(href as ResolvedPathname);
		},
		/** Let exactly the next navigation through without warning. */
		bypass() {
			bypassGuard = true;
		}
	};
}
