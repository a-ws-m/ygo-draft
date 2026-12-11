<script lang="ts">
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import CardList from './CardList.svelte';
	import WinstonPileSelector from './WinstonPileSelector.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Card from '#lib/ui/Card.svelte';
	import {
		handleAcceptPile,
		handleDeclineCurrentPile,
		canPlayerDeclineCurrentOption
	} from '#lib/utils/draftManager.svelte.ts';

	// Determine if current user is the active player
	const isActivePlayer = $derived(
		draftStore.store.currentPlayer ===
			draftStore.store.participants.indexOf(draftStore.store.userId)
	);

	// Determine if player can decline the current pile
	const canDecline = $derived(canPlayerDeclineCurrentOption());
</script>

<div class="gap-gutter-lg p-gutter-lg flex flex-col lg:flex-row">
	<div class="border-outline-variant lg:pr-gutter-lg flex-1 overflow-y-auto lg:border-r">
		{#if isActivePlayer}
			<WinstonPileSelector />

			{#if draftStore.store.piles.length > draftStore.store.currentPileIndex}
				<CardList
					cube={draftStore.store.piles[draftStore.store.currentPileIndex]}
					border={false}
					showDescription={true}
					preferredViewMode="tile"
				/>
				<div class="mt-gutter-md flex justify-between">
					<Button
						variant="tertiary"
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
			<Alert variant="info" icon="clock">Waiting for the current player…</Alert>
		{/if}
	</div>

	<div class="mt-gutter-lg lg:pl-gutter-lg w-full lg:mt-0 lg:w-1/4">
		<Card>
			<div class="gap-gutter-md flex flex-col">
				<h2 class="font-display text-title-lg text-on-surface">Your Drafted Deck</h2>
				<CardList
					cube={draftStore.store.draftedDeck}
					border={true}
					showYdkDownload={true}
					showChart={true}
				/>
			</div>
		</Card>
	</div>
</div>
