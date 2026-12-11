<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';

	type Size = 'sm' | 'md' | 'lg';

	interface Props extends Omit<HTMLInputAttributes, 'size'> {
		/** `string | number` so numeric state binds without a cast. */
		value?: string | number;
		size?: Size;
		invalid?: boolean;
	}

	let {
		value = $bindable(''),
		size = 'md',
		invalid = false,
		class: className = '',
		...rest
	}: Props = $props();

	// Button-height alignment: the export's h-[44px] / h-10 / h-9.
	const sizes: Record<Size, string> = {
		sm: 'h-9',
		md: 'h-10',
		lg: 'h-11'
	};
</script>

<input
	bind:value
	class={[
		'rounded-base bg-surface-lowest px-gutter-md font-body text-body-md text-on-surface placeholder:text-on-surface-variant w-full border-2 focus:ring-2 focus:ring-[var(--primary)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
		invalid ? 'border-[var(--error)]' : 'border-ink',
		sizes[size],
		className
	]}
	{...rest}
/>
