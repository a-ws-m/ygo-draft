<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import { store as themeStore } from '#lib/stores/themeStore.svelte.ts';
	import { setContentColors } from '#lib/utils/setContentColor.svelte.ts';

	function toggleTheme() {
		themeStore.useDarkMode = !themeStore.useDarkMode;
		window.localStorage.setItem('storedUseDark', String(themeStore.useDarkMode));
		document.documentElement.classList.toggle('dark', themeStore.useDarkMode);
	}

	$effect(() => {
		document.documentElement.setAttribute(
			'data-theme',
			themeStore.useDarkMode ? 'dracula' : 'fantasy'
		);
		setContentColors();
	});
</script>

<label class="gap-gutter-sm p-gutter-sm flex cursor-pointer items-center select-none">
	<Icon name="sun" size="1rem" />
	<input
		type="checkbox"
		class="peer sr-only"
		checked={themeStore.useDarkMode}
		onchange={toggleTheme}
	/>
	<span
		aria-hidden="true"
		class="border-ink ease-state-change relative h-6 w-11 shrink-0 rounded-full border-2 transition-colors duration-100 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--primary)] {themeStore.useDarkMode
			? 'bg-[var(--primary)]'
			: 'bg-surface-high'}"
	>
		<span
			class="border-ink bg-surface-lowest motion-safe:ease-state-change absolute top-0.5 left-0.5 h-4 w-4 rounded-full border-2 motion-safe:transition-transform motion-safe:duration-100 {themeStore.useDarkMode
				? 'motion-safe:translate-x-5'
				: ''}"
		></span>
	</span>
	<Icon name="moon" size="1rem" />
</label>
