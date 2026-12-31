<script lang="ts">
	import DeckPileBoard, { type DeckPile } from '#lib/components/DeckPileBoard.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Card from '#lib/ui/Card.svelte';
	import type { DraftCard } from '#lib/types.ts';

	export interface ResultDeck {
		index: number;
		playerId: string;
		name: string;
		cards: DraftCard[];
		isYou?: boolean;
	}

	let {
		decks,
		storageKeyPrefix
	}: {
		decks: ResultDeck[];
		storageKeyPrefix: string;
	} = $props();

	const PILE_OPTIONS: { id: DeckPile; label: string }[] = [
		{ id: 'main', label: 'Main' },
		{ id: 'extra', label: 'Extra' },
		{ id: 'side', label: 'Side' },
		{ id: 'excluded', label: 'Excluded' }
	];

	let activeDeckIndex = $state<number | null>(null);
	let activePile = $state<DeckPile>('main');
	let pileCounts = $state<Record<DeckPile, number>>({
		main: 0,
		extra: 0,
		side: 0,
		excluded: 0
	});

	const activeDeck = $derived(
		decks.find((deck) => deck.index === activeDeckIndex) ??
			decks.find((deck) => deck.isYou) ??
			decks[0] ??
			null
	);
</script>

<div class="gap-gutter-lg flex w-full flex-col md:flex-row md:items-start">
	{#if decks.length > 0}
		<Card
			class="md:top-gutter-lg w-full shrink-0 self-start md:sticky md:w-60"
			data-testid="result-sidebar"
		>
			{#if decks.length > 1}
				<h3 class="font-display text-title-md text-on-surface">Players</h3>
				<div class="gap-gutter-xs mt-gutter-sm flex flex-col">
					{#each decks as deck (deck.playerId)}
						{@const selected = activeDeck?.index === deck.index}
						<Button
							variant={selected ? 'primary' : 'secondary'}
							class="w-full"
							aria-pressed={selected}
							onclick={() => (activeDeckIndex = deck.index)}
							data-testid={`result-player-${deck.index}`}
						>
							<span class="gap-gutter-sm flex w-full items-center justify-between">
								<span class="truncate text-left">
									{deck.name}
									{#if deck.isYou}
										<span class="font-normal opacity-75">(you)</span>
									{/if}
								</span>
								<span class="text-label-sm shrink-0 font-normal tabular-nums">
									{deck.cards.length}
								</span>
							</span>
						</Button>
					{/each}
				</div>
			{/if}

			{#if activeDeck}
				<h3
					class="font-display text-title-md text-on-surface {decks.length > 1
						? 'mt-gutter-md'
						: ''}"
				>
					Deck
				</h3>
				<div class="gap-gutter-xs mt-gutter-sm flex flex-col">
					{#each PILE_OPTIONS as option (option.id)}
						<Button
							variant={activePile === option.id ? 'primary' : 'secondary'}
							class="w-full"
							aria-pressed={activePile === option.id}
							onclick={() => (activePile = option.id)}
							data-testid={`result-pile-${option.id}`}
						>
							<span class="gap-gutter-sm flex w-full items-center justify-between">
								<span class="truncate text-left">{option.label}</span>
								<span class="text-label-sm shrink-0 font-normal tabular-nums">
									{pileCounts[option.id]}
								</span>
							</span>
						</Button>
					{/each}
				</div>
			{/if}
		</Card>
	{/if}

	{#if activeDeck}
		<div
			class="gap-gutter-md flex min-w-0 flex-1 flex-col"
			data-testid="result-deck-{activeDeck.index}"
		>
			<!-- Piles are browser-local, so curating another player's deck cannot
			     conflict with their own choices; the key keeps one map per deck.
			     Remount per player: the pile map is loaded on mount only, and card
			     keys (cube indexes) collide across decks. -->
			{#key `${storageKeyPrefix}:${activeDeck.playerId}`}
				<DeckPileBoard
					bind:activePile
					deck={activeDeck.cards}
					storageKey={`${storageKeyPrefix}:${activeDeck.playerId}`}
					onCounts={(counts) => (pileCounts = counts)}
				/>
			{/key}
		</div>
	{/if}
</div>
