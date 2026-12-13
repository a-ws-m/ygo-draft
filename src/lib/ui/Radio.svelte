<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';

	interface Props extends Omit<HTMLInputAttributes, 'type'> {
		/** Shared, two-way value across the group (`bind:group`). */
		group?: string | number | undefined;
		/** This radio's own value within the group. */
		value?: string | number;
		label?: string;
		children?: Snippet;
	}

	let {
		group = $bindable(),
		value = undefined,
		label = undefined,
		class: className = '',
		children,
		...rest
	}: Props = $props();
</script>

<label
	class={[
		'gap-gutter-sm font-body text-body-md text-on-surface inline-flex items-center',
		className
	]}
>
	<input
		type="radio"
		bind:group
		{value}
		class="border-ink bg-surface-lowest h-5 w-5 shrink-0 rounded-full border-2 accent-[var(--primary)] focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none"
		{...rest}
	/>
	{#if label}<span>{label}</span>{/if}
	{@render children?.()}
</label>
