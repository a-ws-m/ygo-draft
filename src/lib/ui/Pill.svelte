<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	type Variant = 'default' | 'primary' | 'muted';

	interface Props extends HTMLAttributes<HTMLSpanElement> {
		variant?: Variant;
		children?: Snippet;
	}

	let { variant = 'default', class: className = '', children, ...rest }: Props = $props();

	const variants: Record<Variant, string> = {
		default: 'border-ink bg-surface-high text-on-surface',
		primary: 'border-ink bg-[var(--primary)] text-on-primary',
		muted: 'border-outline-variant bg-surface-low text-on-surface-variant'
	};
</script>

<span
	class={[
		'px-gutter-sm py-gutter-xs font-brand-mono text-mono-sm inline-flex w-fit items-center rounded-full border whitespace-nowrap tabular-nums',
		variants[variant],
		className
	]}
	{...rest}
>
	{@render children?.()}
</span>
