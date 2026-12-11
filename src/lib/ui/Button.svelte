<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Icon from '#lib/components/Icon.svelte';
	import type { IconName } from '#lib/components/icons.ts';
	import Loading from './Loading.svelte';
	import { focusRing, stateChange } from './shared.ts';

	type Variant =
		| 'primary'
		| 'secondary'
		| 'tertiary'
		| 'ghost'
		| 'danger'
		| 'warning'
		| 'success'
		| 'link';
	type Size = 'sm' | 'md' | 'lg';

	interface Props extends HTMLButtonAttributes {
		variant?: Variant;
		size?: Size;
		loading?: boolean;
		icon?: IconName;
		iconPosition?: 'leading' | 'trailing';
		children?: Snippet;
	}

	let {
		variant = 'primary',
		size = 'md',
		loading = false,
		icon = undefined,
		iconPosition = 'leading',
		disabled = false,
		type = 'button',
		class: className = '',
		children,
		...rest
	}: Props = $props();

	const variants: Record<Variant, string> = {
		primary: 'border-ink bg-[var(--primary)] text-on-primary hover:bg-primary-container',
		secondary: 'border-ink bg-surface-lowest text-on-surface hover:bg-surface-low',
		tertiary: 'border-ink bg-tertiary text-on-tertiary hover:bg-tertiary-container',
		ghost: 'border-transparent bg-transparent text-on-surface hover:bg-surface-container',
		danger: 'border-ink bg-[var(--error)] text-on-error hover:opacity-90',
		// daisy btn-warning / btn-success → the amber secondary + teal tertiary roles.
		warning: 'border-ink bg-[var(--secondary)] text-on-secondary hover:bg-secondary-container',
		success: 'border-ink bg-[var(--tertiary)] text-on-tertiary hover:bg-tertiary-container',
		// daisy btn-link: an inline text link — no frame, no lift, just an underline.
		link: 'border-transparent bg-transparent text-[var(--primary)] underline underline-offset-2 hover:text-primary-container'
	};
	const sizes: Record<Size, string> = {
		sm: 'h-8 gap-gutter-xs px-gutter-sm text-label-sm',
		md: 'h-10 gap-gutter-sm px-gutter-md text-label-lg',
		lg: 'h-11 gap-gutter-sm px-gutter-lg text-label-lg'
	};
	// Ghost keeps no offset shadow; every filled variant carries the 2px ink lift.
	const shadows: Record<Variant, string> = {
		primary: 'shadow-ink-sm',
		secondary: 'shadow-ink-sm',
		tertiary: 'shadow-ink-sm',
		ghost: '',
		danger: 'shadow-ink-sm',
		warning: 'shadow-ink-sm',
		success: 'shadow-ink-sm',
		link: ''
	};
</script>

<button
	{type}
	{disabled}
	class={[
		'rounded-base font-body inline-flex shrink-0 items-center justify-center border-2 font-semibold whitespace-nowrap select-none',
		variants[variant],
		sizes[size],
		shadows[variant],
		stateChange,
		focusRing,
		disabled || loading ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
		className
	]}
	{...rest}
>
	{#if loading}
		<Loading size="sm" />
	{:else if icon && iconPosition === 'leading'}
		<span aria-hidden="true"><Icon name={icon} size="1em" /></span>
	{/if}
	{@render children?.()}
	{#if icon && iconPosition === 'trailing' && !loading}
		<span aria-hidden="true"><Icon name={icon} size="1em" /></span>
	{/if}
</button>
