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

<label class="flex cursor-pointer items-center space-x-1 p-2">
	<Icon name="sun" size="1rem" />
	<input
		type="checkbox"
		class="toggle theme-controller"
		checked={themeStore.useDarkMode}
		onchange={toggleTheme}
	/>
	<Icon name="moon" size="1rem" />
</label>
