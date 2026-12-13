<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLDivElement> {
		position?: 'bottom-right' | 'bottom-center' | 'top-right';
		children?: Snippet;
	}

	let { position = 'bottom-right', class: className = '', children, ...rest }: Props = $props();

	const positions: Record<'bottom-right' | 'bottom-center' | 'top-right', string> = {
		'bottom-right': 'bottom-gutter-md right-gutter-md',
		'bottom-center': 'bottom-gutter-md left-1/2 -translate-x-1/2',
		'top-right': 'top-gutter-md right-gutter-md'
	};
</script>

<!-- Positioning stack only; each Toast owns its own live region. -->
<div
	class={[
		'gap-gutter-sm pointer-events-none fixed z-50 flex w-full max-w-sm flex-col',
		positions[position],
		className
	]}
	{...rest}
>
	{@render children?.()}
</div>
