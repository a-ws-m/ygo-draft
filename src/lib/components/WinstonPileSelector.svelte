<script lang="ts">
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import { lastAcceptedPileLabel } from '../../../worker/draft-engine.ts';
	import Badge from '#lib/ui/Badge.svelte';

	// Function to get display text for last accepted pile
	function getLastAcceptedPileText(pileIndex: number): string {
		return lastAcceptedPileLabel(pileIndex, draftStore.store.numberOfPiles);
	}
</script>

<div class="mb-gutter-md">
	<div class="gap-gutter-sm flex items-center">
		{#each draftStore.store.piles as pile, index (index)}
			<div
				class={[
					'rounded-base border-ink font-brand-mono text-mono-md flex h-10 w-10 items-center justify-center border-2 tabular-nums',
					index === draftStore.store.currentPileIndex
						? 'text-on-primary shadow-ink-sm bg-[var(--primary)]'
						: 'bg-surface-high text-on-surface'
				]}
				title={`Pile ${index + 1}: ${draftStore.store.pileSizes[index] ?? pile.length} cards${draftStore.store.lastAcceptedPile === index ? ' (Last Accepted)' : ''}`}
			>
				{draftStore.store.pileSizes[index] ?? pile.length}
			</div>
		{/each}
		<Badge variant="neutral" size="lg">
			<span class="mr-gutter-xs">Deck:</span>
			{draftStore.store.deckSize}
		</Badge>
		{#if draftStore.store.lastAcceptedPile !== null}
			<Badge variant="neutral" size="lg">
				<span class="mr-gutter-xs">Last Accepted:</span>
				{getLastAcceptedPileText(draftStore.store.lastAcceptedPile)}
			</Badge>
		{/if}
	</div>
</div>
