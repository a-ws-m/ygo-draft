<script lang="ts">
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import CardList from './CardList.svelte';
	import ResizableDraftPanels from './ResizableDraftPanels.svelte';
	import RulesModal from './RulesModal.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Card from '#lib/ui/Card.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import { tick } from 'svelte';
	import { handleCardSelection } from '#lib/utils/draftManager.svelte.ts';
	import {
		clearDraftStatus,
		setDraftStatus,
		type DraftStatusMessage
	} from '#lib/stores/draftStatus.svelte.ts';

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

	const isSkipping = $derived(draftStore.store.skippingPlayers.includes(playerIndex));
	const remainingPlayers = $derived(
		Math.max(0, draftStore.store.participants.length - draftStore.store.selectedPlayers.length)
	);

	// The header owns the live region; this view only says what the viewer is
	// waiting on. Pack/pile announcements ride the same message.
	const viewStatus: DraftStatusMessage = $derived.by(() => {
		if (isSkipping)
			return {
				text: 'You took a bundle — you sit out this rotation. Waiting for the next pack…',
				tone: 'warning'
			};
		if (draftStore.store.hasSelected) {
			return {
				text:
					remainingPlayers > 0
						? `Selection made. Waiting for ${remainingPlayers} ${remainingPlayers === 1 ? 'other player' : 'other players'}…`
						: 'Selection made. Waiting for the next pack…',
				tone: 'success'
			};
		}
		if (currentPack && currentPack.length > 0) {
			const count = currentPack.length;
			return {
				text: `Round ${roundDisplay}: new pack, ${count} ${count === 1 ? 'card' : 'cards'}.`,
				tone: 'neutral'
			};
		}
		return { text: 'Waiting for pack update…', tone: 'info' };
	});

	const statusOwner = Symbol('rochester-status');

	// A pack swap replaces the grid under the user; say so once, and put focus
	// back on the pack heading when the choice they were operating vanished.
	let packRegion = $state<HTMLElement | null>(null);
	let packHeading = $state<HTMLElement | null>(null);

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

		if (hadFocus || (packChanged && hadPack)) {
			tick().then(() => {
				const lost = !document.activeElement || document.activeElement === document.body;
				if (!hadFocus && !lost) return;
				if (packHeading) packHeading.focus();
				else if (lost) packRegion?.focus();
			});
		}
	});

	$effect(() => {
		setDraftStatus(statusOwner, viewStatus);
		return () => clearDraftStatus(statusOwner);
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
	<ResizableDraftPanels
		autoSaveId="rochester-draft-split-v2"
		leftLabel="Current pack"
		minRight={25}
	>
		{#snippet left()}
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
							{#if remainingPlayers > 0}
								<Badge variant="outline">
									Waiting for {remainingPlayers}
									{remainingPlayers === 1 ? 'player' : 'players'}
								</Badge>
							{/if}
						</div>
					</div>

					<div tabindex="-1" bind:this={packRegion} data-testid="rochester-pack-region">
						{#if !isSkipping && !draftStore.store.hasSelected && currentPack && currentPack.length > 0}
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
						{/if}
					</div>
				</div>
			</Card>
		{/snippet}

		{#snippet right()}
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
						preferredViewMode="list"
					/>
				</div>
			</Card>
		{/snippet}
	</ResizableDraftPanels>
{/if}
