<script module lang="ts">
	export type DeckPile = 'main' | 'extra' | 'side' | 'excluded';
</script>

<script lang="ts">
	import { browser } from '$app/env';
	import { onMount } from 'svelte';
	import CardList from '#lib/components/CardList.svelte';
	import DeckExportPanel from '#lib/components/DeckExportPanel.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Card from '#lib/ui/Card.svelte';
	import { isExtraDeckCard } from '#lib/utils/ydkExporter.ts';

	type Pile = DeckPile;
	type AnyCard = {
		id: number;
		index?: number;
		card_index?: number;
		quantity?: number;
		apiData: { type: string };
	};

	let {
		deck = [],
		storageKey,
		editable = true,
		activePile = $bindable<DeckPile | null>(null),
		onCounts
	}: {
		deck?: AnyCard[];
		storageKey: string;
		editable?: boolean;
		/** When a caller's sidebar drives it, show one pile; `null` stacks them all. */
		activePile?: DeckPile | null;
		onCounts?: (counts: Record<DeckPile, number>) => void;
	} = $props();

	const keyOf = (card: AnyCard): string => String(card.index ?? card.card_index ?? card.id);

	/** Extra Deck cards default to their own pile; nothing is inferred at export. */
	const defaultPile = (card: AnyCard): Pile => (isExtraDeckCard(card) ? 'extra' : 'main');

	let assignments = $state<Record<string, Pile>>({});
	const pileOf = (card: AnyCard): Pile => assignments[keyOf(card)] ?? defaultPile(card);

	const isPile = (value: unknown): value is Pile =>
		value === 'main' || value === 'extra' || value === 'side' || value === 'excluded';

	// One browser-local map per draft + player. It is display state only: a bad or
	// missing value leaves the card in its default pile, which is always exportable.
	onMount(() => {
		if (!browser) return;
		try {
			const raw = localStorage.getItem(storageKey);
			if (!raw) return;
			const parsed = JSON.parse(raw) as unknown;
			if (!parsed || typeof parsed !== 'object') return;
			const cardsByKey = new Map(deck.map((card) => [keyOf(card), card]));
			const next: Record<string, Pile> = {};
			for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
				const card = cardsByKey.get(key);
				if (!card || !isPile(value)) continue;
				// A card in the Extra Deck cannot sit in the Main Deck (legality).
				if (value === 'main' && isExtraDeckCard(card)) continue;
				next[key] = value;
			}
			assignments = next;
		} catch {
			/* storage disabled or malformed: every card keeps its default pile */
		}
	});

	const main = $derived(deck.filter((card) => pileOf(card) === 'main'));
	const extra = $derived(deck.filter((card) => pileOf(card) === 'extra'));
	const side = $derived(deck.filter((card) => pileOf(card) === 'side'));
	const excluded = $derived(deck.filter((card) => pileOf(card) === 'excluded'));

	// Feed the caller's sidebar counts without making it own the assignments.
	$effect(() => {
		onCounts?.({
			main: main.length,
			extra: extra.length,
			side: side.length,
			excluded: excluded.length
		});
	});

	function move(card: AnyCard, pile: Pile) {
		const next = { ...assignments, [keyOf(card)]: pile };
		assignments = next;
		if (!browser) return;
		try {
			localStorage.setItem(storageKey, JSON.stringify(next));
		} catch {
			/* storage disabled: keep the in-memory choice */
		}
	}

	function pileActions(card: AnyCard) {
		const current = pileOf(card);
		// Extra Deck cards offer Extra/Side/Exclude; only Main Deck cards can be Main.
		const options: { id: Pile; label: string }[] = isExtraDeckCard(card)
			? [
					{ id: 'extra', label: 'Extra' },
					{ id: 'side', label: 'Side' },
					{ id: 'excluded', label: 'Exclude' }
				]
			: [
					{ id: 'main', label: 'Main' },
					{ id: 'side', label: 'Side' },
					{ id: 'excluded', label: 'Exclude' }
				];
		return options.map((option) => ({ ...option, active: current === option.id }));
	}
</script>

{#snippet pile(title: string, note: string, cards: AnyCard[], empty: string)}
	<Card>
		<div class="gap-gutter-md flex flex-col">
			<h3 class="font-display text-title-lg text-on-surface">{title} ({cards.length})</h3>
			<p class="font-body text-label-sm text-on-surface-variant">{note}</p>
			{#if cards.length === 0}
				<p class="font-body text-body-md text-on-surface-variant">{empty}</p>
			{:else}
				<CardList cube={cards} border={false}>
					{#snippet cardActions({ card }: { card: AnyCard })}
						{#if editable}
							<div class="mt-gutter-xs gap-gutter-xs flex flex-wrap justify-center">
								{#each pileActions(card) as action (action.id)}
									<Button
										variant={action.active ? 'primary' : 'secondary'}
										size="sm"
										onclick={() => move(card, action.id)}
										disabled={action.active}
									>
										{action.label}
									</Button>
								{/each}
							</div>
						{/if}
					{/snippet}
				</CardList>
			{/if}
		</div>
	</Card>
{/snippet}

<div class="gap-gutter-lg flex w-full flex-col" data-testid="deck-piles">
	{#if activePile === null || activePile === 'main'}
		{@render pile(
			'Main deck',
			'These cards count toward the drafted deck size.',
			main,
			'No cards in the main deck.'
		)}
	{/if}
	{#if activePile === null || activePile === 'extra'}
		{@render pile(
			'Extra deck',
			'Does not count toward the main deck; exported in the YDK/YDKE extra section.',
			extra,
			'No cards in the extra deck.'
		)}
	{/if}
	{#if activePile === null || activePile === 'side'}
		{@render pile(
			'Side deck',
			'Exported in the YDK/YDKE side section.',
			side,
			'No cards in the side deck.'
		)}
	{/if}
	{#if activePile === null || activePile === 'excluded'}
		{@render pile(
			'Excluded',
			'Not included in the downloaded deck or deck code.',
			excluded,
			'No excluded cards.'
		)}
	{/if}
	<DeckExportPanel deck={main} {side} {extra} />
</div>
