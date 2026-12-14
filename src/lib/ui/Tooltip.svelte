<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import tippy from 'tippy.js';
	import type { Instance, Placement } from 'tippy.js';
	import { ensureTippyCss } from '#lib/ui/tippy-css.ts';

	ensureTippyCss();

	type Props = HTMLAttributes<HTMLSpanElement> & {
		/** Tooltip HTML. When omitted, tippy reads the trigger's inner
		 *  `.tooltip-content` (the app's existing content contract). */
		content?: string;
		placement?: Placement;
		/** Let the tooltip receive pointer/focus so it can hold links. */
		interactive?: boolean;
		children?: Snippet;
	};

	let {
		content = undefined,
		placement = 'auto',
		interactive = false,
		class: className = '',
		children,
		...rest
	}: Props = $props();

	// One instance per node; held in state so the effect below can reach it.
	let instance = $state<Instance | null>(null);

	// Attach (not `bind:this` + `$effect`) keeps the wiring to one node lifetime;
	// the returned function is the tippy teardown. .card-details-content is the
	// other hook existing callers use, so it is honoured too.
	function attachTippy(node: HTMLSpanElement) {
		instance = tippy(node, {
			content:
				content ??
				node.querySelector('.tooltip-content')?.innerHTML ??
				node.querySelector('.card-details-content')?.innerHTML ??
				'',
			allowHTML: true,
			interactive,
			arrow: false,
			// `focusin` (not `focus`): tippy attaches to this wrapper <span>, so a
			// nested focusable trigger must bubble focus up to it.
			trigger: 'mouseenter focusin',
			hideOnClick: false,
			placement,
			duration: [200, 0],
			animation: 'shift-away',
			appendTo: document.body,
			theme: 'ink',
			// `aria-expanded` is invalid on the wrapper <span>; let the inner
			// trigger keep its own semantics instead (tippy only sets it on
			// `interactive` instances).
			aria: { expanded: false }
		});
		return () => {
			instance?.destroy();
			instance = null;
		};
	}

	// tippy reads `content` once at creation, so push updates when the (usually
	// dynamic) prop or the interaction mode changes after mount.
	$effect(() => {
		if (!instance) return;
		if (content !== undefined) instance.setContent(content);
		instance.setProps({ interactive });
	});
</script>

<span class={['inline-flex', className]} {@attach attachTippy} {...rest}>
	{@render children?.()}
</span>
