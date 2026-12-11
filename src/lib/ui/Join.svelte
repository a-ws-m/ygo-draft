<script lang="ts">
	import type { Snippet } from 'svelte';
	import ButtonGroup from './ButtonGroup.svelte';

	interface Props {
		vertical?: boolean;
		class?: string;
		children?: Snippet;
	}

	let { vertical = false, class: className = '', children }: Props = $props();
</script>

<!-- Name alias: the daisy `join` family. Delegates to `ButtonGroup`. -->
<ButtonGroup {vertical} class={className}>{@render children?.()}</ButtonGroup>
