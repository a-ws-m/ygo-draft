<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	type Variant = 'surface' | 'tonal' | 'interactive';

	interface Props extends HTMLAttributes<HTMLDivElement> {
		variant?: Variant;
		/** Apply the default `p-gutter-lg` padding (off for flush cards). */
		padding?: boolean;
		children?: Snippet;
	}

	let {
		variant = 'surface',
		padding = true,
		class: className = '',
		children,
		...rest
	}: Props = $props();

	const variants: Record<Variant, string> = {
		// card-elevated: white shell, 2px ink, hard 4px offset shadow.
		surface: 'border-2 border-ink bg-surface-lowest shadow-ink-lg',
		// card-action: quiet tonal panel, 1px outline, no shadow.
		tonal: 'border border-outline-variant bg-surface-container',
		// card-interactive: the pickable card — lift + ink-shadow grow on hover.
		interactive:
			'border-2 border-ink bg-surface-lowest shadow-ink-sm cursor-pointer motion-safe:transition-[transform,box-shadow] motion-safe:duration-100 motion-safe:ease-surface-enter motion-safe:hover:-translate-y-1 hover:shadow-ink-lg'
	};
</script>

<div class={['rounded-card', variants[variant], padding && 'p-gutter-lg', className]} {...rest}>
	{@render children?.()}
</div>
