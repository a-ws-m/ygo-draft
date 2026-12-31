<script lang="ts">
	import { Pane, PaneGroup, PaneResizer } from 'paneforge';
	import type { Snippet } from 'svelte';

	let {
		left,
		right,
		autoSaveId,
		leftLabel,
		defaultLeft = 75,
		minLeft = 50,
		minRight = 20
	}: {
		left: Snippet;
		right: Snippet;
		autoSaveId: string;
		leftLabel: string;
		defaultLeft?: number;
		minLeft?: number;
		minRight?: number;
	} = $props();
</script>

<PaneGroup
	direction="horizontal"
	{autoSaveId}
	keyboardResizeBy={2}
	class="draft-split-group items-stretch"
>
	<Pane defaultSize={defaultLeft} minSize={minLeft} class="draft-split-pane min-w-0">
		{@render left()}
	</Pane>
	<PaneResizer
		class="draft-split-resizer"
		aria-label={`Resize ${leftLabel} and drafted deck`}
		aria-orientation="vertical"
	/>
	<Pane defaultSize={100 - defaultLeft} minSize={minRight} class="draft-split-pane min-w-0">
		{@render right()}
	</Pane>
</PaneGroup>

<style>
	@media (max-width: 1023.98px) {
		:global(.draft-split-group) {
			flex-direction: column !important;
			height: auto !important;
			overflow: visible !important;
			gap: var(--spacing-gutter-lg);
		}
		:global(.draft-split-group > .draft-split-pane) {
			flex: none !important;
			width: 100% !important;
			height: auto !important;
			max-width: none !important;
		}
		:global(.draft-split-resizer) {
			display: none !important;
		}
	}
	:global(.draft-split-resizer) {
		position: relative;
		width: 14px;
		flex: 0 0 14px;
		cursor: col-resize;
		touch-action: none;
		background: transparent;
	}
	:global(.draft-split-resizer)::before {
		content: '';
		position: absolute;
		inset-block: 0;
		left: 50%;
		width: 2px;
		transform: translateX(-50%);
		background: var(--outline);
		transition: background-color 100ms;
	}
	:global(.draft-split-resizer)::after {
		content: '';
		position: absolute;
		top: 50%;
		left: 50%;
		width: 8px;
		height: 40px;
		transform: translate(-50%, -50%);
		border: 2px solid var(--outline);
		border-radius: 999px;
		background: var(--surface-lowest);
		transition: border-color 100ms;
	}
	:global(.draft-split-resizer):hover::before,
	:global(.draft-split-resizer[data-active])::before,
	:global(.draft-split-resizer):focus-visible::before {
		background: var(--primary);
	}
	:global(.draft-split-resizer):hover::after,
	:global(.draft-split-resizer[data-active])::after,
	:global(.draft-split-resizer):focus-visible::after {
		border-color: var(--primary);
	}
	:global(.draft-split-resizer):focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: -2px;
	}
</style>
