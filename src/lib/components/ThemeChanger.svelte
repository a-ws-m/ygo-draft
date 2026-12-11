<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { store as themeStore } from '#lib/stores/themeStore.svelte.ts';
	import { setContentColors } from '#lib/utils/setContentColor.svelte.ts';

	function toggleTheme() {
		themeStore.useDarkMode = !themeStore.useDarkMode;
		window.localStorage.setItem('storedUseDark', String(themeStore.useDarkMode));
		document.documentElement.classList.toggle('dark', themeStore.useDarkMode);
		setContentColors();
	}
</script>

<!-- Sun/moon flank the track: the Switch has one leading adornment slot, so the
     moon is ordered last to trail the track. -->
<Switch checked={themeStore.useDarkMode} onchange={toggleTheme} class="p-gutter-sm">
	<Icon name="sun" size="1rem" />
	<Icon name="moon" size="1rem" class="order-last" />
</Switch>
