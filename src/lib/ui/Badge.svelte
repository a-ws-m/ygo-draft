<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	type Variant = 'neutral' | 'primary' | 'secondary' | 'success' | 'warning' | 'error' | 'outline';
	type Size = 'sm' | 'md' | 'lg';

	interface Props extends HTMLAttributes<HTMLSpanElement> {
		variant?: Variant;
		size?: Size;
		children?: Snippet;
	}

	let {
		variant = 'neutral',
		size = 'md',
		class: className = '',
		children,
		...rest
	}: Props = $props();

	// daisy badge-* → brand roles: secondary/warning = amber, success = teal,
	// primary = terracotta, neutral = flat chip, error = the error container.
	const variants: Record<Variant, string> = {
		neutral: 'border-ink bg-surface-high text-on-surface',
		primary: 'border-ink bg-[var(--primary)] text-on-primary',
		secondary: 'border-ink bg-secondary-container text-on-secondary-container',
		success: 'border-ink bg-tertiary-container text-on-tertiary-container',
		warning: 'border-ink bg-secondary-container text-on-secondary-container',
		error: 'border-ink bg-error-container text-on-error-container',
		outline: 'border-outline-variant bg-transparent text-on-surface-variant'
	};
	const sizes: Record<Size, string> = {
		sm: 'px-gutter-xs py-px text-label-sm',
		md: 'px-gutter-sm py-gutter-xs text-label-sm',
		lg: 'px-gutter-md py-gutter-xs text-label-lg'
	};
</script>

<span
	class={[
		'gap-gutter-xs font-body inline-flex w-fit items-center rounded-full border font-semibold whitespace-nowrap',
		variants[variant],
		sizes[size],
		className
	]}
	{...rest}
>
	{@render children?.()}
</span>
