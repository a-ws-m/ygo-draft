<script lang="ts">
	import { browser } from '$app/env';
	import { onMount } from 'svelte';
	import CardList from '#lib/components/CardList.svelte';
	import DeckExportPanel from '#lib/components/DeckExportPanel.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Card from '#lib/ui/Card.svelte';

	type Pile = 'main' | 'side' | 'excluded';
	type AnyCard = { id: number; index?: number; card_index?: number };

	let {
		deck = [],
		storageKey,
		editable = true
	}: { deck?: AnyCard[]; storageKey: string; editable?: boolean } = $props();

	const keyOf = (card: AnyCard): string => String(card.index ?? card.card_index ?? card.id);

	let assignments = $state<Record<string, Pile>>({});
	const pileOf = (card: AnyCard): Pile => assignments[keyOf(card)] ?? 'main';

	// One browser-local map per draft + player. It is display state only: a bad or
	// missing value leaves every card in Main, which is always exportable. The
	// results block only mounts this component once the deck has been hydrated.
	onMount(() => {
		if (!browser) return;
		try {
			const raw = localStorage.getItem(storageKey);
			if (!raw) return;
			const parsed = JSON.parse(raw) as unknown;
			if (!parsed || typeof parsed !== 'object') return;
			const valid = new Set(deck.map(keyOf));
			const next: Record<string, Pile> = {};
			for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
				if (!valid.has(key)) continue;
				if (value === 'main' || value === 'side' || value === 'excluded') next[key] = value;
			}
			assignments = next;
		} catch {
			/* storage disabled or malformed: all cards stay in Main */
		}
	});

	const main = $derived(deck.filter((card) => pileOf(card) === 'main'));
	const side = $derived(deck.filter((card) => pileOf(card) === 'side'));
	const excluded = $derived(deck.filter((card) => pileOf(card) === 'excluded'));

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
		return [
			{ id: 'main', label: 'Main', active: current === 'main' },
			{ id: 'side', label: 'Side', active: current === 'side' },
			{ id: 'excluded', label: 'Exclude', active: current === 'excluded' }
		] as const;
	}
</script>

<div class="gap-gutter-lg flex w-full flex-col" data-testid="deck-piles">
	<Card>
		<div class="gap-gutter-md flex flex-col">
			<h3 class="font-display text-title-lg text-on-surface">
				Main deck ({main.length})
			</h3>
			{#if main.length === 0}
				<p class="font-body text-body-md text-on-surface-variant">No cards in the main deck.</p>
			{:else}
				<CardList cube={main} border={false}>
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

	<Card>
		<div class="gap-gutter-md flex flex-col">
			<h3 class="font-display text-title-lg text-on-surface">Side deck ({side.length})</h3>
			<p class="font-body text-label-sm text-on-surface-variant">
				Exported in the YDK/YDKE side section.
			</p>
			{#if side.length === 0}
				<p class="font-body text-body-md text-on-surface-variant">No cards in the side deck.</p>
			{:else}
				<CardList cube={side} border={false}>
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

	<Card>
		<div class="gap-gutter-md flex flex-col">
			<h3 class="font-display text-title-lg text-on-surface">Excluded ({excluded.length})</h3>
			<p class="font-body text-label-sm text-on-surface-variant">
				Not included in the downloaded deck or deck code.
			</p>
			{#if excluded.length === 0}
				<p class="font-body text-body-md text-on-surface-variant">No excluded cards.</p>
			{:else}
				<CardList cube={excluded} border={false}>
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

	<DeckExportPanel deck={main} {side} />
</div>
