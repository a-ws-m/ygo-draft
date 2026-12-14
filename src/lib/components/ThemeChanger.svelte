<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { store as themeStore } from '#lib/stores/themeStore.svelte.ts';
	import { setDarkMode } from '#lib/utils/theme.svelte.ts';

	function toggleTheme() {
		setDarkMode(!themeStore.useDarkMode);
	}
</script>

<!-- Sun/moon flank the track: the Switch has one leading adornment slot, so the
     moon is ordered last to trail the track. -->
<Switch
	checked={themeStore.useDarkMode}
	onchange={toggleTheme}
	aria-label="Dark mode"
	class="p-gutter-sm"
>
	<Icon name="sun" size="1rem" />
	<Icon name="moon" size="1rem" class="order-last" />
</Switch>
