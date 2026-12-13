<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';

	type Props = Omit<HTMLInputAttributes, 'type'>;

	let { class: className = '', ...rest }: Props = $props();
</script>

<input
	type="file"
	class={[
		'rounded-base border-ink bg-surface-lowest p-gutter-xs font-body text-body-md text-on-surface-variant file:mr-gutter-sm file:rounded-base file:bg-surface-container file:px-gutter-md file:py-gutter-xs file:font-body file:text-label-sm file:text-on-surface hover:file:bg-surface-high w-full cursor-pointer border-2 file:cursor-pointer file:border-0 focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none',
		className
	]}
	{...rest}
/>
