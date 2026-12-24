<script module lang="ts">
	/** One attached card as the bundle rows render it: a full card (for the hover
	 * details) plus the per-parent quantity. */
	export type AttachedCard = {
		name?: string;
		type: string;
		custom_rarity?: string | null;
		smallImageUrl?: string;
		imageUrl?: string;
		quantity?: number;
		apiData: {
			type: string;
			desc: string;
			atk?: number;
			def?: number;
			level?: number;
			race: string;
			attribute?: string;
			archetype?: string;
			rarity?: string;
		};
	};

	export function bundleSize(cards: { quantity?: number }[]): number {
		return 1 + cards.reduce((total, card) => total + (card.quantity || 1), 0);
	}
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import Card from '#lib/ui/Card.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import CardDetails from '#lib/components/CardDetails.svelte';
	import { cardTooltips } from '#lib/components/cardTooltips.ts';

	let {
		cards,
		editable = false,
		actions
	}: {
		cards: AttachedCard[];
		editable?: boolean;
		actions?: Snippet<[any]>;
	} = $props();
</script>

{#if cards.length}
	<Card variant="tonal" padding={false} class="p-gutter-sm w-full text-left">
		<div class="gap-gutter-xs flex flex-wrap items-center justify-between">
			<span class="font-body text-label-sm text-on-surface font-semibold">
				{editable ? 'Attached cards' : 'Included with this pick'}
			</span>
			{#if editable}
				<span class="font-body text-label-sm text-on-surface-variant">Per copy</span>
			{/if}
		</div>
		<!-- Self-delegating: the rows live outside the tile grid's delegate in the
		     carousel detail pane and list view too. -->
		<div class="divide-outline-variant mt-gutter-xs divide-y" {@attach cardTooltips}>
			{#each cards as card, index (index)}
				<div class="py-gutter-xs gap-gutter-xs flex flex-col">
					<!-- The whole row is the hover target: its own hidden CardDetails feeds
					     the delegated tippy in CardList (same contract as a card tile). -->
					<div class="gap-gutter-sm flex min-w-0 items-center" data-card-tip>
						{#if card.smallImageUrl || card.imageUrl}
							<img
								src={card.smallImageUrl || card.imageUrl}
								alt=""
								loading="lazy"
								class="rounded-base border-ink aspect-[813/1185] w-10 shrink-0 border object-cover"
							/>
						{/if}
						<span
							class="font-body text-label-sm text-on-surface min-w-0 flex-1 font-semibold break-words"
						>
							{card.name}
						</span>
						{#if !editable && (card.quantity ?? 1) > 1}
							<Badge size="sm" variant="outline">×{card.quantity}</Badge>
						{/if}
						<div class="card-details-content hidden">
							<CardDetails {card} />
						</div>
					</div>
					{#if actions}{@render actions(card)}{/if}
				</div>
			{/each}
		</div>
	</Card>
{/if}
