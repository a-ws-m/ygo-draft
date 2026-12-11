<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements';

	interface Props extends HTMLTextareaAttributes {
		/** `string | number` so numeric state binds without a cast. */
		value?: string | number;
		invalid?: boolean;
	}

	let { value = $bindable(''), invalid = false, class: className = '', ...rest }: Props = $props();
</script>

<textarea
	bind:value
	class={[
		'rounded-base bg-surface-lowest px-gutter-md py-gutter-sm font-body text-body-md text-on-surface placeholder:text-on-surface-variant min-h-24 w-full border-2 focus:ring-2 focus:ring-[var(--primary)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
		invalid ? 'border-[var(--error)]' : 'border-ink',
		className
	]}
	{...rest}
></textarea>
