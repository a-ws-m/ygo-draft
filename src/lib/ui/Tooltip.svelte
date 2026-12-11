<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import tippy from 'tippy.js';
	import type { Placement } from 'tippy.js';
	import 'tippy.js/dist/tippy.css';

	type Props = HTMLAttributes<HTMLSpanElement> & {
		/** Tooltip HTML. When omitted, tippy reads the trigger's inner
		 *  `.tooltip-content` (the app's existing content contract). */
		content?: string;
		placement?: Placement;
		children?: Snippet;
	};

	let {
		content = undefined,
		placement = 'auto',
		class: className = '',
		children,
		...rest
	}: Props = $props();

	// Attach (not `bind:this` + `$effect`) keeps the wiring to one node lifetime;
	// the returned function is the tippy teardown. .card-details-content is the
	// other hook existing callers use, so it is honoured too.
	function attachTippy(node: HTMLSpanElement) {
		const instance = tippy(node, {
			content:
				content ??
				node.querySelector('.tooltip-content')?.innerHTML ??
				node.querySelector('.card-details-content')?.innerHTML ??
				'',
			allowHTML: true,
			interactive: false,
			arrow: false,
			trigger: 'mouseenter focus',
			hideOnClick: false,
			placement,
			duration: [200, 0],
			animation: 'shift-away',
			appendTo: document.body,
			theme: 'ink'
		});
		return () => instance.destroy();
	}
</script>

<span class={['inline-flex', className]} {@attach attachTippy} {...rest}>
	{@render children?.()}
</span>
