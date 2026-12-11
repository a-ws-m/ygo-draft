<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	type Variant = 'primary' | 'secondary' | 'you';

	interface Props extends HTMLAttributes<HTMLSpanElement> {
		/** The seat number/letter shown in the circle. */
		n: number | string;
		variant?: Variant;
		label?: string;
	}

	let {
		n,
		variant = 'primary',
		label = undefined,
		class: className = '',
		...rest
	}: Props = $props();

	const variants: Record<Variant, string> = {
		primary: 'border-ink bg-[var(--primary)] text-on-primary',
		secondary: 'border-ink bg-secondary-container text-on-secondary-container',
		you: 'border-ink bg-surface-variant text-on-surface'
	};
</script>

<span
	aria-label={label}
	class={[
		'font-brand-mono text-mono-sm inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 tabular-nums',
		variants[variant],
		className
	]}
	{...rest}
>
	{n}
</span>
