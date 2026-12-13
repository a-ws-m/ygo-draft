<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';

	interface Props extends Omit<HTMLInputAttributes, 'type' | 'checked'> {
		checked?: boolean;
		/** Trailing text after the track. */
		label?: string;
		/** Leading adornment before the track (e.g. a sun/moon Icon). */
		children?: Snippet;
	}

	let {
		checked = $bindable(false),
		label = undefined,
		disabled = false,
		class: className = '',
		children,
		...rest
	}: Props = $props();
</script>

<!-- The ThemeChanger / "Search description" toggle recipe: a hidden checkbox
     with a sliding knob. `peer-*` needs the input before the track. -->
<label
	class={[
		'gap-gutter-sm font-body text-body-md text-on-surface inline-flex items-center',
		disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer select-none',
		className
	]}
>
	{@render children?.()}
	<input type="checkbox" bind:checked {disabled} class="peer sr-only" {...rest} />
	<span
		aria-hidden="true"
		class={[
			'border-ink ease-state-change relative h-6 w-11 shrink-0 rounded-full border-2 transition-colors duration-100 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--primary)]',
			checked ? 'bg-[var(--primary)]' : 'bg-surface-high'
		]}
	>
		<span
			class={[
				'border-ink bg-surface-lowest motion-safe:ease-state-change absolute top-0.5 left-0.5 h-4 w-4 rounded-full border-2 motion-safe:transition-transform motion-safe:duration-100',
				checked ? 'motion-safe:translate-x-5' : ''
			]}
		></span>
	</span>
	{#if label}<span>{label}</span>{/if}
</label>
