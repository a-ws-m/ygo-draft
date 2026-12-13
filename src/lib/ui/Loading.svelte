<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	type Size = 'sm' | 'md' | 'lg';

	interface Props extends HTMLAttributes<HTMLSpanElement> {
		size?: Size;
		/** Optional visible text; when present the spinner reads as a status. */
		label?: string;
	}

	let { size = 'md', label = undefined, class: className = '', ...rest }: Props = $props();

	const sizes: Record<Size, string> = {
		sm: 'h-4 w-4',
		md: 'h-6 w-6',
		lg: 'h-8 w-8'
	};
</script>

<span
	role="status"
	aria-label={label ? undefined : 'Loading'}
	class={['gap-gutter-sm inline-flex items-center', className]}
	{...rest}
>
	<span
		class={[
			'border-outline-variant inline-block shrink-0 rounded-full border-2 border-t-[var(--primary)] motion-safe:animate-spin',
			sizes[size]
		]}
	></span>
	{#if label}<span class="font-body text-body-md">{label}</span>{/if}
</span>
