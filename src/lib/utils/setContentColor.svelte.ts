import { store as themeStore } from '#lib/stores/themeStore.svelte.ts';

function getCSSVariable(variableName: string): string {
	// Get the value of a CSS variable
	return getComputedStyle(document.documentElement).getPropertyValue(variableName).trim();
}

export function setContentColors() {
	// F3: daisyUI's `--color-base-content` / `--color-neutral-content` are gone.
	// Chart.js's axis/legend/border colour now comes from the F1 semantic tokens,
	// which the `.dark` block swaps — so the charts recolour with the theme.
	themeStore.baseContentColor = getCSSVariable('--on-surface') || themeStore.baseContentColor;
	themeStore.neutralContentColor = getCSSVariable('--on-primary') || themeStore.baseContentColor;
}
