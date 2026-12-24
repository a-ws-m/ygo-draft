<script lang="ts">
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import CardList from './CardList.svelte';
	import RulesModal from './RulesModal.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Card from '#lib/ui/Card.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import { tick } from 'svelte';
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

	// A pack swap replaces the grid under the user; say so once, and put focus
	// back on the pack heading when the choice they were operating vanished.
	let packRegion = $state<HTMLElement | null>(null);
	let packHeading = $state<HTMLElement | null>(null);
	let packAnnouncement = $state('');

	const packKey = $derived(
		[
			draftStore.store.currentRound,
			draftStore.store.currentPackIndex[playerIndex] ?? -1,
			draftStore.store.skippingPlayers.includes(playerIndex) ? 'skip' : 'play',
			currentPack?.length ?? 0
		].join(':')
	);

	// Selecting also replaces the pack block; focus must not drop to <body> while
	// the player waits for the rotation.
	const packLayoutKey = $derived(
		`${packKey}:${draftStore.store.hasSelected ? 'selected' : 'choosing'}`
	);

	let lastPackKey: string | null = null;
	let lastLayoutKey: string | null = null;
	// Whether a pack was on screen before this change. A pick confirmed in a dialog
	// removes its trigger, so focus is already on <body> by the time this runs; only
	// restore in that case if the user had a pack to begin with (not first load).
	let renderedPack = false;
	$effect.pre(() => {
		const layoutKey = packLayoutKey;
		const key = packKey;
		const hadFocus = !!packRegion && packRegion.contains(document.activeElement);
		const hadPack = renderedPack;

		if (lastLayoutKey === null) {
			lastLayoutKey = layoutKey;
			lastPackKey = key;
			renderedPack = !!(currentPack && currentPack.length > 0);
			return;
		}
		renderedPack = !!(currentPack && currentPack.length > 0);
		if (layoutKey === lastLayoutKey) return;

		const packChanged = key !== lastPackKey;
		lastLayoutKey = layoutKey;
		lastPackKey = key;

		if (packChanged) {
			if (draftStore.store.skippingPlayers.includes(playerIndex)) {
				packAnnouncement = 'You took a bundle. You sit out this rotation.';
			} else if (currentPack && currentPack.length > 0) {
				packAnnouncement = `Round ${roundDisplay}: new pack, ${currentPack.length} cards.`;
			} else if (!draftStore.store.allFinished) {
				packAnnouncement = 'Waiting for the next pack.';
			}
		}
		if (hadFocus || (packChanged && hadPack)) {
			tick().then(() => {
				const lost = !document.activeElement || document.activeElement === document.body;
				if (!hadFocus && !lost) return;
				if (packHeading) packHeading.focus();
				else if (lost) packRegion?.focus();
			});
		}
	});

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

<p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{packAnnouncement}</p>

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

				<div tabindex="-1" bind:this={packRegion}>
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
							<h3
								class="font-display text-title-md text-on-surface"
								tabindex="-1"
								bind:this={packHeading}
							>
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
