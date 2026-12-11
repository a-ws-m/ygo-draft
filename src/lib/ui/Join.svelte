<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLDivElement> {
		vertical?: boolean;
		children?: Snippet;
	}

	let { vertical = false, class: className = '', children, ...rest }: Props = $props();
</script>

<!-- Composite wrapper (invite-link input + copy button, steppers, toolbars).
     Children keep their own 2px frame; child selectors below collapse the
     doubled inner border and the outer corners, instead of fighting Tailwind
     utility order across components. shortcut: assumes 2px-bordered children
     (the house Input/Button/Select); adjust the -2px if a 1px child is joined. -->
<div
	role="group"
	class={['ui-join inline-flex', vertical ? 'ui-join--vertical flex-col' : '', className]}
	{...rest}
>
	{@render children?.()}
</div>

<style>
	.ui-join > :global(*) {
		position: relative;
		border-radius: 0;
	}
	.ui-join > :global(*:first-child) {
		border-top-left-radius: var(--radius-base);
		border-bottom-left-radius: var(--radius-base);
	}
	.ui-join > :global(*:last-child) {
		border-top-right-radius: var(--radius-base);
		border-bottom-right-radius: var(--radius-base);
	}
	.ui-join > :global(* + *) {
		margin-inline-start: -2px;
	}
	.ui-join--vertical > :global(*:first-child) {
		border-top-left-radius: var(--radius-base);
		border-top-right-radius: var(--radius-base);
		border-bottom-left-radius: 0;
		border-bottom-right-radius: 0;
	}
	.ui-join--vertical > :global(*:last-child) {
		border-bottom-left-radius: var(--radius-base);
		border-bottom-right-radius: var(--radius-base);
		border-top-left-radius: 0;
		border-top-right-radius: 0;
	}
	.ui-join--vertical > :global(* + *) {
		margin-inline-start: 0;
		margin-block-start: -2px;
	}
	/* A lone child keeps every corner. */
	.ui-join > :global(*:only-child) {
		border-radius: var(--radius-base);
	}
	/* Lift the focused/hovered segment above its overlapped neighbour. */
	.ui-join > :global(*:hover),
	.ui-join > :global(*:focus-visible) {
		z-index: 1;
	}
</style>
