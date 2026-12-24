<script module lang="ts">
	/** One attached card as the bundle rows render it: a full card (for the
	 * expanded details) plus the per-parent quantity. */
	export type AttachedCard = {
		name?: string;
		type: string;
		custom_rarity?: string | null;
		smallImageUrl?: string;
		imageUrl?: string;
		quantity?: number;
		/** Stable identity for keyed rows: cube rows carry `role_key`, dealt
		 * cards carry their cube `index`. */
		role_key?: string;
		index?: number;
		id?: number;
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
	import { hideAll } from 'tippy.js';

	let {
		cards,
		editable = false,
		actions,
		groupKey = undefined
	}: {
		cards: AttachedCard[];
		editable?: boolean;
		actions?: Snippet<[any]>;
		/** Parent tile identity, so an edit surface can restore focus to this list. */
		groupKey?: string;
	} = $props();

	const headingId = $props.id();
	const label = $derived(editable ? 'Attached cards' : 'Included with this pick');

	function cardKey(card: AttachedCard): string {
		return (
			card.role_key ?? (card.index != null ? `index:${card.index}` : `name:${card.name ?? ''}`)
		);
	}
</script>

{#if cards.length}
	<Card variant="tonal" padding={false} class="p-gutter-sm mt-gutter-md w-full text-left">
		<div class="gap-gutter-xs flex flex-wrap items-center justify-between">
			<span id={headingId} class="font-body text-label-sm text-on-surface font-semibold">
				{label}
			</span>
			{#if editable}
				<span class="font-body text-label-sm text-on-surface-variant">Per copy</span>
			{/if}
		</div>
		<!-- Native disclosures: each attached card opens its own details with
		     click/tap/Enter/Space, so the information does not depend on hover. -->
		<div
			role="group"
			aria-labelledby={headingId}
			data-attached-parent={groupKey}
			{@attach cardTooltips}
		>
			<ul class="divide-outline-variant mt-gutter-xs divide-y">
				{#each cards as card (cardKey(card))}
					<li
						class="py-gutter-xs gap-gutter-xs flex flex-col"
						data-attached-row
						data-card-tip-source
					>
						<!-- Expanding shows the same details the bubble holds; drop any open
						     bubble so it cannot cover the text. -->
						<details
							class="group"
							ontoggle={(event) => {
								if (event.currentTarget.open) hideAll();
							}}
						>
							<summary
								class="gap-gutter-sm flex min-h-11 w-full cursor-pointer list-none items-center rounded-sm [&::-webkit-details-marker]:hidden"
							>
								{#if card.smallImageUrl || card.imageUrl}
									<!-- Hover shortcut over the thumbnail only; the disclosure
								     remains the keyboard/touch path. -->
									<span class="shrink-0" data-card-tip>
										<img
											src={card.smallImageUrl || card.imageUrl}
											alt=""
											loading="lazy"
											class="rounded-base border-ink block aspect-[813/1185] w-10 border object-cover"
										/>
									</span>
								{/if}
								<span
									class="font-body text-label-sm text-on-surface min-w-0 flex-1 font-semibold break-words"
								>
									{card.name}
								</span>
								{#if !editable && (card.quantity ?? 1) > 1}
									<span class="sr-only">{card.quantity} copies included</span>
									<span aria-hidden="true">
										<Badge size="sm" variant="outline">×{card.quantity}</Badge>
									</span>
								{/if}
								<svg
									class="text-on-surface-variant h-4 w-4 shrink-0 group-open:rotate-90 motion-safe:transition-transform"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
									aria-hidden="true"
								>
									<path d="m9 18 6-6-6-6" stroke-linecap="round" stroke-linejoin="round" />
								</svg>
							</summary>
							<div
								class="card-details-content border-outline-variant mt-gutter-xs pt-gutter-xs border-t"
							>
								<CardDetails {card} compact useMaxWidth={false} />
							</div>
						</details>
						<!-- Editing controls stay outside <summary> so they never become
					     nested interactive content, and remain visible when collapsed. -->
						{#if actions}{@render actions(card)}{/if}
					</li>
				{/each}
			</ul>
		</div>
	</Card>
{/if}
