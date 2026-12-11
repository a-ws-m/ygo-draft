<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLElement> {
		title?: string;
		description?: string;
		children?: Snippet;
	}

	let {
		title = undefined,
		description = undefined,
		class: className = '',
		children,
		...rest
	}: Props = $props();
</script>

<section class={['gap-gutter-md flex flex-col', className]} {...rest}>
	{#if title || description}
		<header class="gap-gutter-xs flex flex-col">
			{#if title}<h2 class="font-display text-headline-md text-on-surface">{title}</h2>{/if}
			{#if description}
				<p class="font-body text-body-md text-on-surface-variant">{description}</p>
			{/if}
		</header>
	{/if}
	{@render children?.()}
</section>
