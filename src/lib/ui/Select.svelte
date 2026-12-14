<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLSelectAttributes } from 'svelte/elements';
	import Icon from '#lib/components/Icon.svelte';

	type Size = 'sm' | 'md' | 'lg';

	interface Props extends Omit<HTMLSelectAttributes, 'size'> {
		value?: string;
		size?: Size;
		children?: Snippet;
	}

	let {
		value = $bindable(''),
		size = 'md',
		class: className = '',
		children,
		...rest
	}: Props = $props();

	const sizes: Record<Size, string> = {
		sm: 'h-9',
		md: 'h-10',
		lg: 'h-11'
	};
</script>

<div class="relative w-full">
	<select
		bind:value
		class={[
			'rounded-base border-ink bg-surface-lowest px-gutter-md font-body text-body-md text-on-surface w-full appearance-none border-2 pr-10 focus:ring-2 focus:ring-[var(--primary)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
			sizes[size],
			className
		]}
		{...rest}
	>
		{@render children?.()}
	</select>
	<span
		class="right-gutter-sm text-on-surface-variant pointer-events-none absolute top-1/2 -translate-y-1/2"
		aria-hidden="true"
	>
		<Icon name="arrow-down" size="1em" />
	</span>
</div>
