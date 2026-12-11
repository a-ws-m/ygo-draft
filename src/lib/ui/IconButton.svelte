<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Icon from '#lib/components/Icon.svelte';
	import type { IconName } from '#lib/components/icons.ts';
	import { focusRing, stateChange } from './shared.ts';

	type Variant = 'primary' | 'secondary' | 'tertiary' | 'ghost' | 'danger';
	type Size = 'sm' | 'md' | 'lg';

	interface Props extends HTMLButtonAttributes {
		icon: IconName;
		/** Required — an icon-only control needs an accessible name. */
		label: string;
		variant?: Variant;
		size?: Size;
	}

	let {
		icon,
		label,
		variant = 'secondary',
		size = 'md',
		disabled = false,
		type = 'button',
		class: className = '',
		...rest
	}: Props = $props();

	const variants: Record<Variant, string> = {
		primary: 'border-ink bg-[var(--primary)] text-on-primary hover:bg-primary-container',
		secondary: 'border-ink bg-surface-lowest text-on-surface hover:bg-surface-container',
		tertiary: 'border-ink bg-tertiary text-on-tertiary hover:bg-tertiary-container',
		ghost: 'border-transparent bg-transparent text-on-surface hover:bg-surface-container',
		danger: 'border-ink bg-[var(--error)] text-on-error hover:opacity-90'
	};
	const sizes: Record<Size, string> = {
		sm: 'h-7 w-7 text-label-lg',
		md: 'h-8 w-8 text-title-md',
		lg: 'h-10 w-10 text-title-lg'
	};
</script>

<button
	{type}
	{disabled}
	aria-label={label}
	class={[
		'rounded-base font-body inline-flex shrink-0 items-center justify-center border',
		variants[variant],
		sizes[size],
		stateChange,
		focusRing,
		disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
		className
	]}
	{...rest}
>
	<Icon name={icon} size="1em" />
</button>
