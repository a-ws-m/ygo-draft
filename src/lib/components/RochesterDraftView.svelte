<script lang="ts">
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import CardList from './CardList.svelte';
	import RulesModal from './RulesModal.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Card from '#lib/ui/Card.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import { handleCardSelection } from '#lib/utils/draftManager.svelte.ts';

	// Rules modal state
	let showRulesModal = $state(false);

	// Get the player's index in the participants array
	const playerIndex = $derived(draftStore.store.participants.indexOf(draftStore.store.userId));

	// Get the current pack for this player
	const currentPack = $derived(playerIndex !== -1 ? draftStore.getCurrentPack(playerIndex) : null);

	// Calculate round display (1-indexed for display)
	const roundDisplay = $derived(draftStore.store.currentRound + 1);

	// Calculate total rounds
	const totalRounds = $derived(draftStore.store.rounds.length);

	// Calculate direction based on current round (even = clockwise, odd = counter-clockwise)
	const direction = $derived(
		draftStore.store.currentRound % 2 === 0 ? 'Clockwise' : 'Counter-clockwise'
	);

	// Select a card from the current pack
	async function selectCard(cardIndex: number) {
		if (draftStore.store.hasSelected) return;
		await handleCardSelection(cardIndex);
	}

	function toggleRulesModal() {
		showRulesModal = !showRulesModal;
	}
</script>

<RulesModal bind:isOpen={showRulesModal} draftMethod="rochester" />

{#if draftStore.store.playerFinished || draftStore.store.allFinished}
	<div class="gap-gutter-lg flex flex-col">
		<Card>
			<div class="gap-gutter-md flex flex-col">
				<h2 class="font-display text-headline-md text-tertiary">Draft Finished!</h2>
				<p class="font-body text-body-md text-on-surface-variant">
					You have completed your draft. You can now view your full drafted deck below.
				</p>

				<Card variant="tonal">
					<div class="gap-gutter-md flex flex-col">
						<h3 class="font-display text-title-lg text-on-surface">
							Your Drafted Deck ({draftStore.store.draftedDeck.length} cards)
						</h3>
						<CardList
							cube={draftStore.store.draftedDeck}
							border={true}
							showYdkDownload={true}
							showChart={true}
						/>
					</div>
				</Card>
			</div>
		</Card>
	</div>
{:else}
	<div class="gap-gutter-lg flex flex-col">
		<Card>
			<div class="gap-gutter-lg flex flex-col">
				<div class="gap-gutter-md flex flex-wrap items-center justify-between">
					<div class="gap-gutter-sm flex items-center">
						<h2 class="font-display text-title-lg text-on-surface">
							Rochester Draft – Round {roundDisplay}/{totalRounds}
						</h2>
						<IconButton
							icon="help-circle"
							label="View Draft Rules"
							size="sm"
							variant="ghost"
							onclick={toggleRulesModal}
						/>
					</div>
					<div class="gap-gutter-sm flex flex-wrap items-center">
						<Badge variant="outline">Pack rotation: {direction}</Badge>
						<Badge variant="outline">
							Waiting for {draftStore.store.numberOfPlayers -
								draftStore.store.selectedPlayers.length} players
						</Badge>
					</div>
				</div>

				{#if draftStore.store.skippingPlayers.includes(playerIndex)}
					<Alert variant="warning">
						You took a bundle — you sit out this rotation. Waiting for the next pack…
					</Alert>
				{:else if draftStore.store.hasSelected}
					<Alert variant="success">
						You've made your selection for this round. Waiting for other players…
					</Alert>
				{:else if currentPack && currentPack.length > 0}
					<div class="gap-gutter-md flex flex-col">
						<h3 class="font-display text-title-md text-on-surface">
							Your Pack ({currentPack.length} cards)
						</h3>
						<CardList
							cube={currentPack}
							border={false}
							showDescription={true}
							clickable={!draftStore.store.hasSelected}
							onCardClick={selectCard}
							preferredViewMode="tile"
						/>
					</div>
				{:else if !draftStore.store.allFinished}
					<Alert variant="info">Waiting for pack update…</Alert>
				{/if}
			</div>
		</Card>

		<!-- Drafted Deck -->
		<Card>
			<div class="gap-gutter-md flex flex-col">
				<h3 class="font-display text-title-lg text-on-surface">
					Your Drafted Deck ({draftStore.store.draftedDeck.length} cards)
				</h3>
				<CardList
					cube={draftStore.store.draftedDeck}
					border={true}
					showYdkDownload={true}
					showChart={true}
				/>
			</div>
		</Card>
	</div>
{/if}
