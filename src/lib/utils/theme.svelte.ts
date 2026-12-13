import { store as themeStore } from '#lib/stores/themeStore.svelte.ts';
import { setContentColors } from '#lib/utils/setContentColor.svelte.ts';
import { resolveDarkMode, THEME_STORAGE_KEY } from '#lib/utils/theme.ts';

/** Applies `dark` to the store, `<html>`, and the Chart.js colours. */
function applyDarkMode(dark: boolean) {
	themeStore.useDarkMode = dark;
	document.documentElement.classList.toggle('dark', dark);
	setContentColors();
}

/** Persists the user's explicit choice (so it survives a refresh) and applies it. */
export function setDarkMode(dark: boolean) {
	window.localStorage.setItem(THEME_STORAGE_KEY, String(dark));
	applyDarkMode(dark);
}

/**
 * Boot: resolve stored-vs-OS and apply, then follow the OS live until the user
 * makes an explicit choice. Runs from the layout, so it is independent of the
 * header (and of whether a switcher is even rendered).
 */
export function initDarkMode() {
	const media = window.matchMedia('(prefers-color-scheme: dark)');
	applyDarkMode(resolveDarkMode(window.localStorage.getItem(THEME_STORAGE_KEY), media.matches));
	media.addEventListener('change', () => {
		if (window.localStorage.getItem(THEME_STORAGE_KEY) === null) applyDarkMode(media.matches);
	});
}
