<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	export type BarSegment = { value: number; variant?: 'primary' | 'secondary' | 'tertiary' };

	interface Props extends HTMLAttributes<HTMLDivElement> {
		segments: BarSegment[];
	}

	let { segments, class: className = '', ...rest }: Props = $props();

	const total = $derived(segments.reduce((sum, segment) => sum + segment.value, 0) || 1);
	const fills: Record<'primary' | 'secondary' | 'tertiary', string> = {
		primary: 'bg-[var(--primary)]',
		secondary: 'bg-secondary-container',
		tertiary: 'bg-tertiary'
	};
</script>

<!-- Composition / ratio bar: one bounded track, segments sized by share. -->
<div
	class={[
		'border-ink bg-surface-low flex h-3 w-full overflow-hidden rounded-full border',
		className
	]}
	{...rest}
>
	{#each segments as segment, i (i)}
		<span
			class={['h-full', fills[segment.variant ?? 'primary']]}
			style:width="{((segment.value / total) * 100).toFixed(2)}%"
		></span>
	{/each}
</div>
