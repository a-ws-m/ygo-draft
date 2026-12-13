<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLElement> {
		/** Optional heading, rendered over a 1px outline divider. */
		title?: string;
		children?: Snippet;
	}

	let { title = undefined, class: className = '', children, ...rest }: Props = $props();
</script>

<section
	class={['rounded-card border-outline-variant bg-surface-low p-gutter-lg border', className]}
	{...rest}
>
	{#if title}
		<h2
			class="mb-gutter-md border-outline-variant pb-gutter-sm font-display text-title-lg text-on-surface border-b"
		>
			{title}
		</h2>
	{/if}
	{@render children?.()}
</section>
