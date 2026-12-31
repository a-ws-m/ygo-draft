<script lang="ts">
	import { handleCardSelection } from '#lib/utils/draftManager.svelte.ts';
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import CardDetails from '#lib/components/CardDetails.svelte';
	import { bundleSize } from '#lib/components/BundlePreview.svelte';
	import CardList from '#lib/components/CardList.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Card from '#lib/ui/Card.svelte';
	import ResizableDraftPanels from './ResizableDraftPanels.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import type { DraftCard } from '#lib/types.ts';
	import tippy from 'tippy.js';
	import { ensureTippyCss } from '#lib/ui/tippy-css.ts';
	import {
		clearDraftStatus,
		setDraftStatus,
		type DraftStatusMessage
	} from '#lib/stores/draftStatus.svelte.ts';

	ensureTippyCss();

	// Track whether the current player's turn is active
	let isMyTurn = $derived(
		draftStore.store.participants[draftStore.store.currentPlayer] === draftStore.store.userId
	);

	// Grid-specific derived values
	let gridSize = $derived(draftStore.store.numberOfPiles); // Grid size is stored in numberOfPiles
	let grid = $derived(draftStore.store.grid || []); // 2D array of cards

	// The board itself shows the turn badge; the header only carries the wait.
	const viewStatus: DraftStatusMessage | null = $derived.by(() => {
		if (isMyTurn || grid.length === 0) return null;
		return { text: 'Waiting for the other player to make their selection…', tone: 'info' };
	});
	const statusOwner = Symbol('grid-status');

	$effect(() => {
		setDraftStatus(statusOwner, viewStatus);
		return () => clearDraftStatus(statusOwner);
	});

	// UI state for showing cards and hover effects
	let selectedRow = $state(-1);
	let selectedCol = $state(-1);
	let selectionType = $state<'row' | 'column' | null>(null);
	let showConfirmationModal = $state(false); // New state for modal

	// Cell inspection: a modal keeps attached cards reachable without a hover.
	let previewCard = $state<DraftCard | null>(null);
	let previewTrigger = $state<HTMLElement | null>(null);
	let showPreviewModal = $state(false);

	function openPreview(card: DraftCard, trigger: HTMLElement) {
		previewCard = card;
		previewTrigger = trigger;
		showPreviewModal = true;
	}

	function closePreview() {
		showPreviewModal = false;
		previewCard = null;
		previewTrigger?.focus();
		previewTrigger = null;
	}

	// Get flat array of selected cards based on row or column
	let selectedCards = $derived.by((): DraftCard[] => {
		if (!grid || grid.length === 0) return [];

		if (selectionType === 'row' && selectedRow >= 0 && selectedRow < grid.length) {
			return grid[selectedRow].filter((card): card is DraftCard => card !== null);
		} else if (selectionType === 'column' && selectedCol >= 0) {
			const columnCards = grid
				.map((row) => (row ? row[selectedCol] : null))
				.filter((card): card is DraftCard => card !== null);
			return columnCards;
		}
		return [];
	});

	// Function to create tooltips for card details
	function tooltip(card: DraftCard) {
		return (element: Element) => {
			void card; // Trigger reactivity for card details

			const tooltipInstance = tippy(element, {
				// Resolved at show time, not attach time: cells are keyed by
				// position, so a reused cell must not pin the previous card's HTML.
				content: '',
				allowHTML: true,
				maxWidth: 500,
				interactive: false,
				arrow: false,
				trigger: 'mouseenter focus',
				// The cell opens a dialog on click; dismiss the hover bubble first.
				hideOnClick: true,
				placement: 'auto',
				duration: [200, 0],
				animation: 'shift-away',
				theme: 'ink',
				onShow(instance) {
					instance.setContent(
						instance.reference.querySelector('.card-details-content')?.innerHTML ?? ''
					);
				}
			});
			return tooltipInstance.destroy;
		};
	}

	function selectRow(rowIndex: number) {
		if (!isMyTurn) return;

		selectedRow = rowIndex;
		selectedCol = -1;
		selectionType = 'row';
		showConfirmationModal = true; // Show the modal instead of inline confirmation
	}

	function selectColumn(colIndex: number) {
		if (!isMyTurn) return;

		selectedCol = colIndex;
		selectedRow = -1;
		selectionType = 'column';
		showConfirmationModal = true; // Show the modal instead of inline confirmation
	}

	async function confirmSelection() {
		if (!isMyTurn || !selectionType) return;

		try {
			// Use the selection type and index to make a selection
			await handleCardSelection({
				selectionType,
				index: selectionType === 'row' ? selectedRow : selectedCol
			});

			// Reset selection state
			resetSelection();
		} catch (error) {
			console.error('Error confirming selection:', error);
		}
	}

	function cancelSelection() {
		resetSelection();
	}

	function resetSelection() {
		selectedRow = -1;
		selectedCol = -1;
		selectionType = null;
		showConfirmationModal = false; // Also reset the modal state
	}

	// Function to determine if a cell is highlighted (part of selected row/column)
	function isCellHighlighted(rowIndex: number, colIndex: number): boolean {
		return (
			(selectionType === 'row' && rowIndex === selectedRow) ||
			(selectionType === 'column' && colIndex === selectedCol)
		);
	}
</script>

<ResizableDraftPanels autoSaveId="grid-draft-split-v1" leftLabel="Grid" minLeft={60} minRight={25}>
	<!-- Grid and Selection Area -->
	{#snippet left()}
		<Card>
			<div class="gap-gutter-md flex flex-col">
				<div class="flex items-center justify-between">
					<h2 class="font-display text-title-lg text-on-surface">Grid Draft</h2>
					<Badge variant={isMyTurn ? 'success' : 'neutral'} size="lg">
						{isMyTurn ? 'Your Turn' : 'Waiting for other player'}
					</Badge>
				</div>

				{#if grid && grid.length > 0}
					<div class="w-full overflow-hidden">
						<div class="grid-container w-full">
							<!-- Column selection buttons at top -->
							<div class="mb-gutter-sm flex w-full">
								<div class="w-12"></div>
								<!-- Spacer for alignment with grid -->
								{#each Array(gridSize).fill(0) as _, colIndex (colIndex)}
									<Button
										size="sm"
										variant={selectedCol === colIndex ? 'primary' : 'secondary'}
										icon="arrow-down"
										disabled={!isMyTurn}
										onclick={() => selectColumn(colIndex)}
										data-testid="grid-column-{colIndex}"
										class="flex-1"
									>
										<span class="sr-only">Select Column {colIndex + 1}</span>
									</Button>
								{/each}
							</div>

							<!-- Grid with row selection buttons -->
							<div class="w-full">
								{#each grid as row, rowIndex (rowIndex)}
									<div class="grid-row flex w-full items-center">
										<!-- Row selection button -->
										<Button
											size="sm"
											variant={selectedRow === rowIndex ? 'primary' : 'secondary'}
											icon="arrow-right"
											disabled={!isMyTurn}
											onclick={() => selectRow(rowIndex)}
											data-testid="grid-row-{rowIndex}"
											class="mr-gutter-sm"
										>
											<span class="sr-only">Select Row {rowIndex + 1}</span>
										</Button>

										<!-- Row cards -->
										<div class="flex w-full justify-between">
											{#each row as card, colIndex (colIndex)}
												<div
													class={[
														'card-cell m-gutter-xs relative',
														isCellHighlighted(rowIndex, colIndex)
															? 'rounded-base ring-2 ring-[var(--primary)]'
															: ''
													]}
												>
													{#if card}
														<!-- A button so the cell can be inspected from the keyboard
														     and by touch; the hover bubble stays as a shortcut. -->
														<button
															type="button"
															class="rounded-base border-ink shadow-ink-sm relative block aspect-[813/1185] w-full cursor-pointer overflow-hidden border-2 text-left motion-safe:transition-transform motion-safe:duration-100 motion-safe:hover:scale-105"
															{@attach tooltip(card)}
															aria-haspopup="dialog"
															aria-label={`View details for ${card.name}`}
															onclick={(event) => openPreview(card, event.currentTarget)}
														>
															<img
																src={card.smallImageUrl}
																srcset="{card.smallImageUrl} 268w, {card.imageUrl} 813w"
																sizes="(min-width: 768px) calc(75vw / {gridSize}), calc(100vw / {gridSize})"
																alt=""
																class="h-full w-full object-cover"
																loading="lazy"
																onerror={(e) => {
																	(e.target as HTMLImageElement).src =
																		'https://via.placeholder.com/400x586?text=Image+Not+Found';
																}}
															/>
															{#if card.bundle?.length}
																<Badge
																	variant="primary"
																	size="sm"
																	class="bottom-gutter-xs left-gutter-xs absolute"
																>
																	Bundle ×{bundleSize(card.bundle)}
																</Badge>
															{/if}
															<div class="card-details-content hidden">
																<CardDetails {card} showBundle={false} />
															</div>
														</button>
													{:else}
														<div
															class="border-outline-variant bg-surface-low rounded-base flex aspect-[813/1185] items-center justify-center border border-dashed"
														>
															<span class="opacity-30"><Icon name="x" /></span>
														</div>
													{/if}
												</div>
											{/each}
										</div>
									</div>
								{/each}
							</div>
						</div>
					</div>
				{:else}
					<div class="flex h-64 items-center justify-center">
						<Loading size="lg" label="Loading grid…" />
					</div>
				{/if}
			</div>
		</Card>
	{/snippet}

	<!-- Drafted Cards Area -->
	{#snippet right()}
		<Card>
			<div class="gap-gutter-md flex flex-col">
				<h2 class="font-display text-title-lg text-on-surface">Your Drafted Cards</h2>
				<CardList cube={draftStore.store.draftedDeck} preferredViewMode="list" showChart={true} />
			</div>
		</Card>
	{/snippet}
</ResizableDraftPanels>

<!-- Selection Confirmation Modal -->
{#if showConfirmationModal && selectedCards.length > 0}
	<Modal
		bind:open={showConfirmationModal}
		onclose={cancelSelection}
		title="Confirm your selection"
		size="lg"
	>
		<div class="gap-gutter-md flex flex-col">
			<p>
				You're selecting {selectionType === 'row' ? 'Row' : 'Column'}
				{selectionType === 'row' ? selectedRow + 1 : selectedCol + 1}
				({selectedCards.length} cards)
			</p>

			<!-- Use CardList to display the selected cards -->
			<div class="border-outline-variant bg-surface-low rounded-base p-gutter-md border">
				<CardList
					cube={selectedCards}
					border={false}
					preferredViewMode="tile"
					showDescription={false}
				/>
			</div>
		</div>

		{#snippet footer()}
			<Button variant="ghost" onclick={cancelSelection} data-testid="grid-cancel">Cancel</Button>
			<Button variant="primary" onclick={confirmSelection} data-testid="grid-confirm">
				Confirm Selection
			</Button>
		{/snippet}
	</Modal>
{/if}

<!-- Card preview: the parent plus its attached cards, reachable by keyboard/tap. -->
{#if previewCard}
	<Modal bind:open={showPreviewModal} onclose={closePreview} title="Card details" size="lg">
		<div class="max-h-[70vh] overflow-y-auto">
			<CardDetails card={previewCard} compact useMaxWidth={false} />
		</div>
	</Modal>
{/if}

<style>
	.grid-container {
		display: flex;
		flex-direction: column;
	}

	.grid-row {
		display: flex;
		margin-bottom: 0.5rem;
	}

	.card-cell {
		flex: 1;
		min-width: 0; /* Allow shrinking below min-content */
	}
</style>
