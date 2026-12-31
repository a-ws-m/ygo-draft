<script lang="ts">
	import { tick } from 'svelte';
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import CardList from './CardList.svelte';
	import WinstonPileSelector from './WinstonPileSelector.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Card from '#lib/ui/Card.svelte';
	import ResizableDraftPanels from './ResizableDraftPanels.svelte';
	import {
		handleAcceptPile,
		handleDeclineCurrentPile,
		canPlayerDeclineCurrentOption
	} from '#lib/utils/draftManager.svelte.ts';
	import {
		clearDraftStatus,
		setDraftStatus,
		type DraftStatusMessage
	} from '#lib/stores/draftStatus.svelte.ts';

	// Determine if current user is the active player
	const isActivePlayer = $derived(
		draftStore.store.currentPlayer ===
			draftStore.store.participants.indexOf(draftStore.store.userId)
	);

	// Determine if player can decline the current pile
	const canDecline = $derived(canPlayerDeclineCurrentOption());

	// Header status: whose turn it is / which pile is on offer.
	const activePile = $derived(draftStore.store.piles[draftStore.store.currentPileIndex] ?? null);
	const viewStatus: DraftStatusMessage | null = $derived.by(() => {
		if (!isActivePlayer) return { text: 'Waiting for the current player…', tone: 'info' };
		if (activePile && activePile.length > 0) {
			const count = activePile.length;
			return {
				text: `Pile ${draftStore.store.currentPileIndex + 1}: ${count} ${count === 1 ? 'card' : 'cards'}.`,
				tone: 'neutral'
			};
		}
		return null;
	});
	const statusOwner = Symbol('winston-status');

	// Keep focus on the pile when the option the user was operating was replaced.
	// the user was operating was replaced.
	let pileRegion = $state<HTMLElement | null>(null);
	let pileHeading = $state<HTMLElement | null>(null);

	const pileKey = $derived(
		[
			draftStore.store.currentPileIndex,
			activePile?.length ?? -1,
			isActivePlayer ? 'active' : 'waiting'
		].join(':')
	);

	let lastPileKey: string | null = null;
	let renderedPile = false;
	$effect.pre(() => {
		const key = pileKey;
		const hadFocus = !!pileRegion && pileRegion.contains(document.activeElement);
		const hadPile = renderedPile;

		if (lastPileKey === null) {
			lastPileKey = key;
			renderedPile = !!(activePile && activePile.length > 0);
			return;
		}
		renderedPile = !!(activePile && activePile.length > 0);
		if (key === lastPileKey) return;
		lastPileKey = key;

		if (hadFocus || hadPile) {
			tick().then(() => {
				const lost = !document.activeElement || document.activeElement === document.body;
				if (!hadFocus && !lost) return;
				if (pileHeading) pileHeading.focus();
				else if (lost) pileRegion?.focus();
			});
		}
	});

	$effect(() => {
		setDraftStatus(statusOwner, viewStatus);
		return () => clearDraftStatus(statusOwner);
	});
</script>

<ResizableDraftPanels autoSaveId="winston-draft-split-v1" leftLabel="Current pile" minRight={25}>
	{#snippet left()}
		<Card>
			<div class="gap-gutter-lg flex flex-col">
				<div class="gap-gutter-md flex flex-wrap items-center justify-between">
					<h2 class="font-display text-title-lg text-on-surface">Winston Draft</h2>
					<Badge variant={isActivePlayer ? 'success' : 'neutral'} size="lg">
						{isActivePlayer ? 'Your Turn' : 'Waiting for other player'}
					</Badge>
				</div>

				<WinstonPileSelector />

				<div tabindex="-1" bind:this={pileRegion} data-testid="winston-pile-region">
					{#if isActivePlayer}
						{#if draftStore.store.piles.length > draftStore.store.currentPileIndex}
							<div>
								<h2 class="sr-only" tabindex="-1" bind:this={pileHeading}>
									Pile {draftStore.store.currentPileIndex + 1}
								</h2>
								<CardList
									cube={draftStore.store.piles[draftStore.store.currentPileIndex]}
									border={false}
									showDescription={true}
									preferredViewMode="tile"
								/>
							</div>
							<div class="mt-gutter-md flex justify-between">
								<Button
									variant="success"
									icon="check"
									onclick={handleAcceptPile}
									data-testid="winston-accept"
								>
									Accept
								</Button>
								{#if canDecline}
									<Button
										variant="danger"
										icon="x"
										onclick={handleDeclineCurrentPile}
										data-testid="winston-decline"
									>
										Decline
									</Button>
								{/if}
							</div>
						{:else}
							<p class="font-body text-body-md text-on-surface-variant">Loading pile data…</p>
						{/if}
					{:else}
						<p class="font-body text-body-md text-on-surface-variant">
							Waiting for the current player to choose a pile.
						</p>
					{/if}
				</div>
			</div>
		</Card>
	{/snippet}

	{#snippet right()}
		<Card>
			<div class="gap-gutter-md flex flex-col">
				<h2 class="font-display text-title-lg text-on-surface">Your Drafted Deck</h2>
				<CardList
					cube={draftStore.store.draftedDeck}
					border={true}
					showYdkDownload={true}
					showChart={true}
					preferredViewMode="list"
				/>
			</div>
		</Card>
	{/snippet}
</ResizableDraftPanels>
