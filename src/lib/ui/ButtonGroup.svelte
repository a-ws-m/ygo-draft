<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLDivElement> {
		vertical?: boolean;
		children?: Snippet;
	}

	let { vertical = false, class: className = '', children, ...rest }: Props = $props();
</script>

<!-- Replaces daisy `join` / `join-item` / `join-vertical`. Children should be
     `Button variant="ghost"`, whose transparent 2px border lets this shell and
     its `divide-*` separators own the frame. -->
<div
	role="group"
	class={[
		'rounded-base border-ink shadow-ink-sm inline-flex overflow-hidden border-2',
		vertical ? 'divide-ink flex-col divide-y-2' : 'divide-ink divide-x-2',
		className
	]}
	{...rest}
>
	{@render children?.()}
</div>
