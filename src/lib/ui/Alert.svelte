<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import Icon from '#lib/components/Icon.svelte';
	import type { IconName } from '#lib/components/icons.ts';

	type Variant = 'info' | 'success' | 'warning' | 'error';

	interface Props extends HTMLAttributes<HTMLDivElement> {
		variant?: Variant;
		title?: string;
		/** Override the variant's default glyph. */
		icon?: IconName;
		children?: Snippet;
	}

	let {
		variant = 'info',
		title = undefined,
		icon = undefined,
		class: className = '',
		children,
		...rest
	}: Props = $props();

	const variants: Record<Variant, string> = {
		info: 'border-ink bg-surface-container text-on-surface',
		success: 'border-ink bg-tertiary-container text-on-tertiary-container',
		warning: 'border-ink bg-secondary-container text-on-secondary-container',
		error: 'border-ink bg-error-container text-on-error-container'
	};
	const icons: Record<Variant, IconName> = {
		info: 'info',
		success: 'check-circle',
		warning: 'alert-triangle',
		error: 'alert-circle'
	};
</script>

<div
	role="alert"
	class={[
		'gap-gutter-sm rounded-base p-gutter-md font-body shadow-ink-sm flex items-start border-2',
		variants[variant],
		className
	]}
	{...rest}
>
	<span class="mt-0.5 shrink-0" aria-hidden="true"
		><Icon name={icon ?? icons[variant]} size="1.25em" /></span
	>
	<div class="gap-gutter-xs flex flex-col">
		{#if title}<p class="text-label-lg font-semibold">{title}</p>{/if}
		<div class="text-body-md">{@render children?.()}</div>
	</div>
</div>
