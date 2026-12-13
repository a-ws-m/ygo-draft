<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { prefersReducedMotion } from 'svelte/motion';
	import Icon from '#lib/components/Icon.svelte';
	import type { IconName } from '#lib/components/icons.ts';

	type Variant = 'info' | 'success' | 'warning' | 'error';

	interface Props extends HTMLAttributes<HTMLDivElement> {
		variant?: Variant;
		title?: string;
		/** Override the variant's default glyph. */
		icon?: IconName;
		/** Renders a dismiss button when provided. */
		ondismiss?: () => void;
		children?: Snippet;
	}

	let {
		variant = 'info',
		title = undefined,
		icon = undefined,
		ondismiss = undefined,
		class: className = '',
		children,
		...rest
	}: Props = $props();

	// Shares the Alert visual language; sits on the hard ink edge, not a blur.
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
	role="status"
	transition:fly={{
		y: prefersReducedMotion.current ? 0 : 12,
		duration: prefersReducedMotion.current ? 0 : 200,
		easing: cubicOut
	}}
	class={[
		'rounded-base p-gutter-md font-body shadow-ink-sm gap-gutter-sm flex items-start border-2',
		variants[variant],
		className
	]}
	{...rest}
>
	<span class="mt-0.5 shrink-0" aria-hidden="true"
		><Icon name={icon ?? icons[variant]} size="1.25em" /></span
	>
	<div class="gap-gutter-xs flex min-w-0 flex-1 flex-col">
		{#if title}<p class="text-label-lg font-semibold">{title}</p>{/if}
		<div class="text-body-md">{@render children?.()}</div>
	</div>
	{#if ondismiss}
		<button
			type="button"
			onclick={ondismiss}
			aria-label="Dismiss"
			class="text-on-surface-variant hover:text-on-surface rounded-base -m-1 shrink-0 p-1 focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none"
		>
			<Icon name="x" size="1em" />
		</button>
	{/if}
</div>
