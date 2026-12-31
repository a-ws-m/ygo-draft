<script lang="ts">
	import { onDestroy } from 'svelte';
	import ResizableDraftPanels from '#lib/components/ResizableDraftPanels.svelte';
	import CardList from '#lib/components/CardList.svelte';
	import DeckResults from '#lib/components/DeckResults.svelte';
	import RulesModal from '#lib/components/RulesModal.svelte';
	import LoginPrompt from '#lib/components/LoginPrompt.svelte';
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import {
		loadAsyncDraft,
		pickCardInAsyncDraft,
		joinAsyncDraft,
		type AsyncDraftState
	} from '#lib/utils/asyncDraftManager.ts';
	import Card from '#lib/ui/Card.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Divider from '#lib/ui/Divider.svelte';
	import Toast from '#lib/ui/Toast.svelte';
	import ToastContainer from '#lib/ui/ToastContainer.svelte';

	// Draft state
	let draftId = $state('');
	let isLoading = $state(true);
	let loadError = $state<string | null>(null);
	let showRulesModal = $state(false);
	let linkCopied = $state(false);
	let shareableUrl = $state('');

	// Async draft specific state
	let currentPack = $state<any[]>([]);
	let picksRemaining = $state(0);
	let packNumber = $state(0);
	let totalPacks = $state(0);
	let draftCompleted = $state(false);
	let targetDeckSize = $state(0);
	let currentPickCount = $state(0);
	let participants = $state<string[]>([]);
	let isParticipant = $state(false);
	let joiningDraft = $state(false);

	// Toast notification
	let showToast = $state(false);
	let toastMessage = $state('');
	let toastType = $state('success');

	// Interval reference
	let refreshInterval = $state(null);

	function showToastNotification(message: string, type = 'success') {
		toastMessage = message;
		toastType = type;
		showToast = true;

		setTimeout(() => {
			showToast = false;
		}, 3000);
	}

	function errorMessage(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}

	function toggleRulesModal() {
		showRulesModal = !showRulesModal;
	}

	function copyShareableLink() {
		navigator.clipboard
			.writeText(shareableUrl)
			.then(() => {
				linkCopied = true;
				setTimeout(() => {
					linkCopied = false;
				}, 3000);
			})
			.catch((err) => {
				console.error('Could not copy text: ', err);
			});
	}

	/** Push one server snapshot into the reactive page state. */
	function applyAsyncState(data: AsyncDraftState) {
		targetDeckSize = data.targetDeckSize;
		totalPacks = data.totalPacks;
		packNumber = data.currentPackNumber;
		picksRemaining = data.picksRemainingInPack;
		participants = data.participants;
		isParticipant = participants.includes(draftStore.store.userId);
		currentPack = data.currentPack;
		draftStore.store.draftedDeck = data.pickedCards;
		currentPickCount = data.poolPickCount;
		draftCompleted = data.completed;

		draftStore.initializeDraft({
			id: draftId,
			draftMethod: data.draft.draft_method,
			poolSize: data.draft.pool_size,
			numberOfPlayers: data.draft.number_of_players,
			packSize: data.draft.pack_size,
			draftStarted: data.draft.status === 'active',
			draftedDeckSize: data.targetDeckSize
		});
	}

	/** One `getDraft` per interaction; everything else is derived client-side. */
	async function refreshDraft() {
		applyAsyncState(await loadAsyncDraft(draftId, draftStore.store.userId));
	}

	async function confirmSelections(selectedIndices: number[]) {
		if (selectedIndices.length !== picksRemaining) {
			showToastNotification(`Please select exactly ${picksRemaining} cards.`, 'error');
			return;
		}

		try {
			// Update all selected cards
			for (const index of selectedIndices) {
				const selectedCard = currentPack.find((card) => card.card_index === index);
				if (selectedCard) {
					await pickCardInAsyncDraft(draftId, draftStore.store.userId, index);

					// Add to drafted deck
					draftStore.store.draftedDeck = [...draftStore.store.draftedDeck, selectedCard];
					currentPickCount++;
				}
			}

			// Show toast notification
			showToastNotification(`Added ${selectedIndices.length} cards to your deck!`);

			// Update picks remaining
			picksRemaining = 0;

			// Reload the server snapshot (next pack / completion)
			await refreshDraft();
		} catch (error) {
			console.error('Error confirming selections:', error);
			loadError = errorMessage(error);
			showToastNotification(`Error: ${errorMessage(error)}`, 'error');
		}
	}

	async function loadDraftData() {
		isLoading = true;
		loadError = null;

		try {
			await refreshDraft();
		} catch (error) {
			console.error('Error loading draft:', error);
			loadError = errorMessage(error);
		} finally {
			isLoading = false;
		}
	}

	async function joinDraft() {
		if (!draftId || !draftStore.store.userId) return;

		joiningDraft = true;
		try {
			await joinAsyncDraft(draftId);
			showToastNotification('Successfully joined draft!', 'success');
			await loadDraftData(); // Reload draft data after joining
		} catch (error) {
			console.error('Error joining draft:', error);
			showToastNotification(`Error: ${errorMessage(error)}`, 'error');
		} finally {
			joiningDraft = false;
		}
	}

	async function setupDraft() {
		let newDraftId = new URLSearchParams(window.location.search).get('id') || '';

		if (!newDraftId) {
			loadError = 'No draft ID provided. Please check the URL.';
			isLoading = false;
			return;
		}

		draftId = newDraftId;
		shareableUrl = `${window.location.origin}${window.location.pathname}?id=${draftId}`;

		draftStore.store.userId = authStore.session?.user?.id || '';
		console.log('User ID:', draftStore.store.userId);

		if (!draftStore.store.userId) {
			loadError = 'You must be logged in to participate in a draft.';
			isLoading = false;
			return;
		}

		await loadDraftData();
	}

	function handleLogin() {
		isLoading = true;
	}

	// The landing page is prerendered and auth resolves client-side. Re-run setup
	// whenever the signed-in identity changes: an invitation opened signed-out must
	// start fetching the draft as soon as the login prompt succeeds.
	let activeUserId = '';
	$effect(() => {
		if (authStore.loading) return;
		if (!draftId) {
			const id = new URLSearchParams(window.location.search).get('id') || '';
			if (id) {
				draftId = id;
				shareableUrl = `${window.location.origin}${window.location.pathname}?id=${id}`;
			}
		}
		const userId = authStore.session?.user?.id ?? '';
		if (!userId) {
			activeUserId = '';
			isLoading = false;
			return;
		}
		if (activeUserId === userId) return;
		activeUserId = userId;
		setupDraft();
	});

	onDestroy(() => {
		if (refreshInterval) {
			clearInterval(refreshInterval);
		}
	});
</script>

<svelte:head>
	<title>YGO Async Draft {draftId}</title>
	<meta name="description" content="Yu-Gi-Oh! Asynchronous Draft Experience" />
	<meta name="robots" content="noindex" />
</svelte:head>

<RulesModal isOpen={showRulesModal} draftMethod="asynchronous" />

<div class="bg-surface text-on-surface font-body min-h-screen">
	{#if isLoading}
		<div class="gap-gutter-sm p-gutter-xl flex items-center justify-center">
			<Loading size="lg" />
			<p class="font-body text-body-md">Loading draft data...</p>
		</div>
	{:else if loadError && loadError !== 'You must be logged in to participate in a draft.'}
		<div class="m-gutter-md">
			<Alert variant="error" title="Error">
				<div class="gap-gutter-md flex flex-col items-start">
					<span>{loadError}</span>
					<Button variant="danger" size="sm" onclick={loadDraftData}>Retry</Button>
				</div>
			</Alert>
		</div>
	{:else if !authStore.session}
		<Card class="m-gutter-lg">
			<div class="gap-gutter-md flex flex-col">
				<h1 class="font-display text-headline-md text-on-surface">Async Draft Room: {draftId}</h1>
				<p class="font-body text-body-lg text-on-surface-variant">
					Please login to join this draft
				</p>
				<LoginPrompt onLogin={handleLogin} />
			</div>
		</Card>
	{:else if !isParticipant}
		<Card class="m-gutter-lg">
			<div class="gap-gutter-md flex flex-col">
				<h1 class="font-display text-headline-md text-on-surface">Async Draft Room: {draftId}</h1>
				<p class="font-body text-body-lg text-on-surface-variant">
					You are not a participant in this draft
				</p>
				<p class="font-body text-body-md text-on-surface-variant">
					Current participants: {participants.length}/{draftStore.store.numberOfPlayers}
				</p>
				<div class="mt-gutter-sm flex justify-center">
					<Button
						variant="primary"
						size="lg"
						loading={joiningDraft}
						disabled={participants.length >= draftStore.store.numberOfPlayers}
						onclick={joinDraft}
					>
						{joiningDraft ? 'Joining…' : 'Join Draft'}
					</Button>
				</div>
			</div>
		</Card>
	{:else}
		<div class="border-ink bg-surface-low border-b-2">
			<div
				class="gap-gutter-md px-gutter-lg py-gutter-sm flex flex-wrap items-center justify-between"
			>
				<span class="font-brand-mono text-mono-sm text-on-surface tabular-nums">
					Draft ID: {draftId}
				</span>
				<div class="gap-gutter-lg flex items-center">
					<div class="text-center">
						<div class="font-body text-label-sm text-on-surface-variant">Pack</div>
						<div class="font-display text-title-lg text-[var(--primary)] tabular-nums">
							{packNumber <= totalPacks ? packNumber : totalPacks}/{totalPacks}
						</div>
						<div class="font-body text-label-sm text-on-surface-variant">
							{packNumber <= totalPacks ? Math.round((packNumber / totalPacks) * 100) : 100}%
							complete
						</div>
					</div>
					<div class="text-center">
						<div class="font-body text-label-sm text-on-surface-variant">Picks</div>
						<div class="font-display text-title-lg text-[var(--secondary)] tabular-nums">
							{currentPickCount}/{targetDeckSize}
						</div>
						<div class="font-body text-label-sm text-on-surface-variant">
							{Math.round((currentPickCount / targetDeckSize) * 100)}% complete
						</div>
					</div>
				</div>
				<div class="gap-gutter-sm flex items-center">
					<Button
						variant="ghost"
						size="sm"
						icon="help-circle"
						iconPosition="trailing"
						onclick={toggleRulesModal}
					>
						Rules
					</Button>
					<Button
						variant="ghost"
						size="sm"
						icon="clipboard"
						iconPosition="trailing"
						onclick={copyShareableLink}
					>
						{linkCopied ? 'Copied!' : 'Share'}
					</Button>
				</div>
			</div>
		</div>

		<div class="p-gutter-lg">
			{#if draftCompleted}
				<div class="gap-gutter-lg flex w-full flex-col items-center" data-testid="results">
					<div class="w-full">
						<Alert variant="success" title="Draft Completed!">
							You have successfully completed your asynchronous draft.
						</Alert>
					</div>
					<DeckResults
						decks={[
							{
								index: 0,
								playerId: draftStore.store.userId,
								name: 'You',
								cards: draftStore.store.draftedDeck,
								isYou: true
							}
						]}
						storageKeyPrefix={`draft-piles:${draftId}`}
					/>
				</div>
			{:else}
				{#snippet packPanel()}
					<Card>
						<div class="gap-gutter-md flex flex-col">
							<div class="gap-gutter-sm flex items-center justify-between">
								<h2 class="font-display text-title-lg text-on-surface">
									Current Pack ({currentPack.length} cards)
								</h2>
								<Badge variant="primary">Pack {packNumber}/{totalPacks}</Badge>
							</div>
							<Divider />

							{#if currentPack.length === 0}
								<Alert variant="warning" title="No Cards Available">
									<div class="gap-gutter-md flex flex-col items-start">
										<span>
											There are no cards available for this pack. This may happen if all cards have
											been drafted by other players.
										</span>
										<Button variant="secondary" size="sm" onclick={loadDraftData}>
											Try Next Pack
										</Button>
									</div>
								</Alert>
							{:else}
								<!-- Use the CardList component with multiple selection -->
								<CardList
									cube={currentPack}
									showDescription={true}
									selectMultiple={picksRemaining}
									onSelectionConfirm={confirmSelections}
								/>
							{/if}
						</div>
					</Card>
				{/snippet}

				{#snippet deckPanel()}
					<Card>
						<div class="gap-gutter-md flex flex-col">
							<div class="gap-gutter-sm flex items-center justify-between">
								<h2 class="font-display text-title-lg text-on-surface">Your Drafted Cards</h2>
								<Badge variant="secondary">
									{currentPickCount}/{targetDeckSize}
								</Badge>
							</div>
							<Divider />
							<CardList
								cube={draftStore.store.draftedDeck}
								showYdkDownload={true}
								showChart={true}
								preferredViewMode="list"
							/>
						</div>
					</Card>
				{/snippet}

				<ResizableDraftPanels
					autoSaveId="async-draft-split-v2"
					leftLabel="Current pack"
					minRight={25}
					left={packPanel}
					right={deckPanel}
				/>
			{/if}
		</div>
	{/if}

	{#if showToast}
		<ToastContainer position="top-right">
			<Toast variant={toastType === 'success' ? 'success' : 'error'}>{toastMessage}</Toast>
		</ToastContainer>
	{/if}
</div>
