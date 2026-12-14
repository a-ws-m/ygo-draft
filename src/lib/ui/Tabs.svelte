<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	export type TabItem = { value: string; label: string; testid?: string };

	interface Props extends HTMLAttributes<HTMLDivElement> {
		items: TabItem[];
		/** Active tab value (`bind:value`). */
		value?: string;
		/** Accessible name for the group, like a radio group's `aria-label`. */
		label?: string;
	}

	let {
		items,
		value = $bindable(''),
		label = undefined,
		class: className = '',
		...rest
	}: Props = $props();

	// Unique radio-group name per instance (a plain `name` string would collide
	// across multiple Tabs on a page).
	const name = $props.id();
</script>

<!-- Accessible segmented control: hidden radios + `bind:group`, the same house
     recipe RarityDistribution and ThemeChanger already use.
     `inline-flex` alone is not enough: a flex-col/grid parent stretches its
     children by default, so the control needs an explicit `w-fit` width. -->
<div
	role="radiogroup"
	aria-label={label}
	class={[
		'rounded-card border-ink bg-surface-container p-gutter-xs gap-gutter-xs inline-flex w-fit flex-wrap items-center border-2',
		className
	]}
	{...rest}
>
	{#each items as item (item.value)}
		<label
			data-testid={item.testid}
			class={[
				'rounded-base px-gutter-lg py-gutter-sm font-body text-label-lg ease-state-change cursor-pointer border transition-colors duration-100 select-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--primary)]',
				value === item.value
					? 'border-ink text-on-primary bg-[var(--primary)]'
					: 'text-on-surface-variant hover:bg-surface-low hover:text-on-surface border-transparent'
			]}
		>
			<input type="radio" class="sr-only" {name} bind:group={value} value={item.value} />
			{item.label}
		</label>
	{/each}
</div>
