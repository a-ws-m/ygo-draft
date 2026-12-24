<script lang="ts">
	import TextCard from '#lib/components/TextCard.svelte';
	import CardDetails from '#lib/components/CardDetails.svelte';
	import BundlePreview, { bundleSize } from '#lib/components/BundlePreview.svelte';
	import { convertToYdk, downloadYdkFile } from '#lib/utils/ydkExporter.ts';
	import { classifyCard, type CardCategory } from '#lib/utils/card-types.ts';
	import { onMount, untrack } from 'svelte';
	import type { Snippet } from 'svelte';
	import FuzzySearch from 'fuzzy-search';
	import Icon from '#lib/components/Icon.svelte';
	import { cardTooltips } from '#lib/components/cardTooltips.ts';
	import Button from '#lib/ui/Button.svelte';
	import ButtonGroup from '#lib/ui/ButtonGroup.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Pill from '#lib/ui/Pill.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Loading from '#lib/ui/Loading.svelte';

	// Props using $props rune
	const {
		cube = [],
		border = true,
		showYdkDownload = false,
		showDescription = false,
		showChart = false,
		clickable = false,
		onCardClick = undefined,
		preferredViewMode = 'tile',
		selectMultiple = 0,
		// First N rendered tiles load eagerly with high fetch priority (LCP
		// candidate, e.g. the landing's cube preview); the rest stay lazy. 0
		// keeps every placement on the lazy default.
		eagerCount = 0,
		onSelectionConfirm = () => {},
		// Opt-in per-card controls (the builder's quantity editor). Rendered in all
		// three views; passing nothing keeps each view exactly as before.
		cardActions = undefined
	}: {
		cube: any[];
		border?: boolean;
		showYdkDownload?: boolean;
		showDescription?: boolean;
		showChart?: boolean;
		clickable?: boolean;
		onCardClick?: (index: number) => void;
		preferredViewMode?: 'list' | 'tile' | 'carousel';
		selectMultiple?: number;
		eagerCount?: number;
		onSelectionConfirm?: (selectedIndices: number[]) => void;
		cardActions?: Snippet<[{ card: any }]>;
	} = $props();

	// Reactive state
	let viewMode = $state<'list' | 'tile' | 'carousel'>(untrack(() => preferredViewMode)); // Initialize with preferred mode
	let matchDescription = $state(true);
	let selectedCardIndices = $state<number[]>([]);
	let isConfirming = $state(false);

	// Modal state
	let showConfirmModal = $state(false);
	let selectedCard = $state<any>(null);

	// Filter and search state
	let searchText = $state('');
	let selectedFilterProperty = $state('');
	let selectedFilterValue = $state('');

	// DOM pagination: cap how many cards are rendered at once so very large
	// pools (~15k) don't build 15k tile/list nodes. Search + filters still run
	// over the full set — only the rendered slice is paged.
	const pageSize = 200;
	let page = $state(1);

	// Create a fuzzy searcher instance
	let searcher = $state<FuzzySearch<any> | null>(null);

	onMount(() => {
		// Initialize view mode based on screen width and preferred mode
		// If preferredViewMode is 'list', always respect it regardless of screen size
		// Otherwise, use responsive behavior based on screen width
		if (preferredViewMode === 'list' || preferredViewMode === 'carousel') {
			viewMode = preferredViewMode;
		} else {
			viewMode = window.innerWidth < 768 ? 'carousel' : preferredViewMode;
		}

		// Initialize the fuzzy searcher with the cube data
		searcher = new FuzzySearch(
			cube,
			matchDescription
				? ['name', 'apiData.desc', 'bundle.name', 'bundle.apiData.desc']
				: ['name', 'bundle.name'],
			{
				caseSensitive: false,
				sort: true
			}
		);

		// Add resize listener to update view mode when screen size changes
		const handleResize = () => {
			// Don't change view mode if user has manually selected carousel
			if (viewMode !== 'carousel') {
				// If preferredViewMode is 'list', always keep it as list
				// Otherwise, use responsive behavior
				if (preferredViewMode === 'list') {
					viewMode = 'list';
				} else {
					viewMode = window.innerWidth < 768 ? 'list' : preferredViewMode;
				}
			}
		};

		window.addEventListener('resize', handleResize);

		return () => {
			window.removeEventListener('resize', handleResize);
		};
	});

	// Get all unique values for a given property in the cube
	function getUniquePropertyValues(property: string) {
		if (!property) return [];

		const values = new Set<string>();
		cube.forEach((card) => {
			const value =
				property === 'archetype'
					? card.apiData?.[property] || 'Non-Archetype'
					: card.apiData?.[property];

			if (value) values.add(value);
		});

		// Convert Set to Array
		const arrayValues = Array.from(values);

		// Sort based on property type
		if (property === 'level') {
			// Sort levels numerically
			return arrayValues.sort((a, b) => parseInt(a) - parseInt(b));
		} else {
			// Sort other properties alphabetically
			return arrayValues.sort();
		}
	}

	// Filter property options
	const filterProperties = [
		{ value: 'type', label: 'Card Type' },
		{ value: 'attribute', label: 'Attribute' },
		{ value: 'race', label: 'Race/Type' },
		{ value: 'level', label: 'Level/Rank' },
		{ value: 'archetype', label: 'Archetype' },
		{ value: 'rarity', label: 'Rarity' }
	];

	// Available filter values based on selected property
	const availableFilterValues = $derived(getUniquePropertyValues(selectedFilterProperty));

	// Hierarchical card-type filter values (the `type` property only). Monster
	// labels are full `type` strings; Spell/Trap labels are their `race` — the
	// same values `CardChart` writes to filteredProperty/filteredValue.
	const CATEGORY_ORDER: CardCategory[] = ['Monster', 'Spell', 'Trap'];
	// A Spell/Trap `type` ("Spell Card"/"Trap Card") covers its whole category;
	// a monster has no single `type` value, so there is no "all monsters" option.
	const CATEGORY_ALL_VALUE: Partial<Record<CardCategory, string>> = {
		Spell: 'Spell Card',
		Trap: 'Trap Card'
	};

	const typeOptions = $derived.by(() => {
		const groups: Record<CardCategory, Set<string>> = {
			Monster: new Set(),
			Spell: new Set(),
			Trap: new Set()
		};
		for (const card of cube) {
			const { category, subtype } = classifyCard(
				card.apiData?.type || card.type,
				card.apiData?.race
			);
			if (category && subtype) groups[category].add(subtype);
		}
		return {
			Monster: [...groups.Monster].sort(),
			Spell: [...groups.Spell].sort(),
			Trap: [...groups.Trap].sort()
		};
	});

	const typeFilterGroups = $derived.by(
		(): { category: CardCategory; all?: string; subtypes: string[] }[] =>
			CATEGORY_ORDER.flatMap((category) => {
				const all = CATEGORY_ALL_VALUE[category];
				const subtypes = typeOptions[category].filter((subtype) => subtype !== all);
				if (subtypes.length === 0 && !all) return [];
				return [{ category, all, subtypes }];
			})
	);

	function categoryOfTypeValue(value: string): CardCategory | null {
		return CATEGORY_ORDER.find((category) => typeOptions[category].includes(value)) ?? null;
	}

	// A Spell/Trap subtype filters on `race`, a Monster subtype on `type` — the
	// property `CardChart` picks when a slice is focused. Whole-category values
	// stay on `type`.
	function handleFilterValueChange(event: Event) {
		const value = (event.currentTarget as HTMLSelectElement).value;
		if (selectedFilterProperty === 'type' && value) {
			const category = Object.values(CATEGORY_ALL_VALUE).includes(value)
				? null
				: categoryOfTypeValue(value);
			selectedFilterProperty = category === 'Spell' || category === 'Trap' ? 'race' : 'type';
		}
		selectedFilterValue = value;
	}

	// Filter cards based on search and filters
	function filterCards(cards: any[]) {
		let filteredResults = cards;

		// Apply fuzzy search if search text is present
		if (searchText) {
			filteredResults = searcher ? searcher.search(searchText) : filteredResults;
		}

		// Apply property filter
		if (selectedFilterProperty && selectedFilterValue) {
			filteredResults = filteredResults.filter((card: any) => {
				const cardValue =
					selectedFilterProperty === 'archetype'
						? card.apiData?.[selectedFilterProperty] || 'Non-Archetype'
						: card.apiData?.[selectedFilterProperty];
				return cardValue === selectedFilterValue;
			});
		}

		// Return indices instead of card objects
		return filteredResults.map((card: any) => cube.indexOf(card));
	}

	// Update the fuzzy searcher when cube or matchDescription changes
	$effect(() => {
		if (cube.length > 0) {
			searcher = new FuzzySearch(
				cube,
				matchDescription
					? ['name', 'apiData.desc', 'bundle.name', 'bundle.apiData.desc']
					: ['name', 'bundle.name'],
				{
					caseSensitive: false,
					sort: true
				}
			);
		}
	});

	// Clear all filters
	function clearFilters() {
		searchText = '';
		selectedFilterProperty = '';
		selectedFilterValue = '';
	}

	// Get resolved image URL for a card
	function getCardImage(card: any, small = false) {
		return small ? card.smallImageUrl : card.imageUrl;
	}

	// Handle card selection for multiselect mode
	function toggleCardSelection(card: any) {
		const cardIndex = card.card_index || card.index || cube.indexOf(card);

		// Check if card is already selected
		const isSelected = selectedCardIndices.includes(cardIndex);

		if (isSelected) {
			// Remove card from selection
			selectedCardIndices = selectedCardIndices.filter((index) => index !== cardIndex);
		} else {
			// Add card to selection if we haven't reached the maximum
			if (selectedCardIndices.length < selectMultiple) {
				selectedCardIndices = [...selectedCardIndices, cardIndex];
			}
		}
	}

	// Check if a card is selected
	function isCardSelected(card: any) {
		if (!clickable) return false; // If not clickable, no selection
		const cardIndex = card.card_index || card.index || cube.indexOf(card);
		return selectedCardIndices.includes(cardIndex);
	}

	// Handle card click based on selection mode
	function handleCardClick(card: any) {
		if (selectMultiple > 0) {
			toggleCardSelection(card);
		} else if (clickable) {
			selectedCard = card;
			showConfirmModal = true;
		}
	}

	function confirmCardSelection() {
		if (onCardClick && selectedCard) {
			onCardClick(selectedCard.index);
		}
		showConfirmModal = false;
	}

	function cancelCardSelection() {
		showConfirmModal = false;
	}

	// F4-B: pointer-tracked 3D tilt. It is written straight onto the image box as
	// an inline transform, so the caption never tilts and no tile carries a
	// transform (or a composited 3D layer) unless the pointer is actually moving
	// over it — scrolling can no longer separate the image from its text. Touch is
	// skipped; reduced-motion users get a flat card because the CSS transition and
	// perspective live behind `motion-safe`.
	let tiltedBox: HTMLElement | null = null;

	function trackTileTilt(e: PointerEvent) {
		if (e.pointerType === 'touch') return;
		const button = e.currentTarget as HTMLElement;
		const box = button.firstElementChild as HTMLElement | null;
		if (!box) return;
		const r = button.getBoundingClientRect();
		const ry = ((e.clientX - r.left) / r.width - 0.5) * 12;
		const rx = -((e.clientY - r.top) / r.height - 0.5) * 12;
		box.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
		tiltedBox = box;
	}

	function resetTileTilt(e: PointerEvent) {
		const box = (e.currentTarget as HTMLElement).firstElementChild as HTMLElement | null;
		if (box) box.style.transform = '';
		if (tiltedBox === box) tiltedBox = null;
	}

	// A wheel/trackpad scroll under a stationary pointer never fires pointermove,
	// so a stale tilt would otherwise ride along with the tile. Flat while moving.
	function clearTileTilt() {
		if (!tiltedBox) return;
		tiltedBox.style.transform = '';
		tiltedBox = null;
	}

	// Confirm multiple selections
	async function confirmSelections() {
		if (selectedCardIndices.length > selectMultiple) {
			// Could show an error message here
			return;
		}

		isConfirming = true;
		try {
			// Call the provided callback with selected indices
			await onSelectionConfirm(selectedCardIndices);

			// Clear selection after confirming
			selectedCardIndices = [];
		} catch (error) {
			console.error('Error confirming selections:', error);
		} finally {
			isConfirming = false;
		}
	}

	// Set view mode
	function setViewMode(mode: 'list' | 'tile' | 'carousel') {
		viewMode = mode;
	}

	// Handler for YDK download
	function handleYdkDownload() {
		const ydkContent = convertToYdk(cube);
		downloadYdkFile(ydkContent);
	}

	// Clear all selections
	function clearAllSelections() {
		selectedCardIndices = [];
	}

	// Derived values
	const filteredIndices = $derived(filterCards(cube));
	const totalCards = $derived(
		filteredIndices.reduce((sum, index) => sum + (cube[index].quantity || 1), 0)
	);
	const hasFilters = $derived(!!searchText || !!selectedFilterValue);
	// Only one page of the filtered set is rendered (tile/list) or handed to the
	// carousel at a time; everything else waits behind the pager.
	const pageCount = $derived(Math.max(1, Math.ceil(filteredIndices.length / pageSize)));
	const currentPage = $derived(Math.min(page, pageCount));
	const visibleIndices = $derived(
		filteredIndices.slice((currentPage - 1) * pageSize, currentPage * pageSize)
	);
	const pageStart = $derived((currentPage - 1) * pageSize + 1);
	// Add dynamic container height class based on view mode
	const containerHeightClass = $derived(viewMode === 'carousel' ? 'min-h-[60vh]' : 'h-[60vh]');

	// Jump back to the first page whenever the query changes.
	$effect(() => {
		void searchText;
		void selectedFilterProperty;
		void selectedFilterValue;
		void matchDescription;
		page = 1;
	});

	// ── Carousel controls ─────────────────────────────────────────────────────
	// Swiper renders each slide as an HTML string, so the per-card snippet cannot
	// go inside one. The active slide's controls ride in a panel beneath the
	// carousel instead, fed by `CardCarousel`'s own active-card callback.
	let carouselActiveCard = $state<any>(null);

	function onCarouselActiveChange(card: any | null) {
		carouselActiveCard = card;
	}
</script>

<div class="gap-gutter-md relative flex flex-col">
	<!-- Header with all controls aligned on same centerline -->
	<div class="gap-gutter-sm flex flex-col sm:flex-row sm:items-center sm:justify-between">
		<div class="gap-gutter-md flex items-center">
			{#if selectMultiple > 0}
				<div class="gap-gutter-sm flex items-center">
					<p class="font-body text-title-md text-on-surface">
						Picked: <span class="font-bold text-[var(--primary)]">
							{selectedCardIndices.length}
						</span>
						of {selectMultiple}
					</p>
					<!-- Clear selections button - only show when at least one card is selected -->
					{#if selectedCardIndices.length > 0}
						<Button
							variant="ghost"
							size="sm"
							icon="trash"
							title="Clear all selections"
							onclick={clearAllSelections}
						>
							<span class="hidden sm:inline">Clear</span>
						</Button>
					{/if}
				</div>
			{:else}
				<div class="gap-gutter-sm flex flex-wrap items-center">
					<Pill variant="primary" data-testid={cardActions ? 'builder-count' : undefined}>
						{totalCards}
						{totalCards === 1 ? 'card' : 'cards'}
					</Pill>
					<!-- Second pill only when copies make the unique count differ, so a
					     one-copy-per-card pool (drafts, the cube pages) shows a single number. -->
					{#if filteredIndices.length !== totalCards}
						<Pill variant="muted">
							{filteredIndices.length}
							unique
						</Pill>
					{/if}
				</div>
			{/if}

			{#if showYdkDownload}
				<Button variant="primary" size="sm" icon="download" onclick={handleYdkDownload}>
					Download YDK
				</Button>
			{/if}
		</div>

		<!-- View Mode Button Group -->
		<ButtonGroup>
			<Button
				variant={viewMode === 'tile' ? 'primary' : 'ghost'}
				size="sm"
				aria-label="Tile view"
				onclick={() => setViewMode('tile')}
			>
				<Icon name="grid" size="18" />
			</Button>
			<Button
				variant={viewMode === 'list' ? 'primary' : 'ghost'}
				size="sm"
				aria-label="List view"
				onclick={() => setViewMode('list')}
			>
				<Icon name="list" size="18" />
			</Button>
			<Button
				variant={viewMode === 'carousel' ? 'primary' : 'ghost'}
				size="sm"
				aria-label="Carousel view"
				onclick={() => setViewMode('carousel')}
			>
				<span class="flex items-center">
					<span class="opacity-60"><Icon name="square" size="8" /></span>
					<span class="mx-0.5"><Icon name="square" size="14" /></span>
					<span class="opacity-60"><Icon name="square" size="8" /></span>
				</span>
			</Button>
		</ButtonGroup>
	</div>

	<!-- Selection info when in multi-select mode -->
	{#if selectMultiple > 0 && !isConfirming}
		<Alert variant="info">
			Select {selectMultiple} cards from this list, then confirm your selection.
		</Alert>
	{/if}

	<!-- Search and filter bar -->
	<div class="gap-gutter-sm flex flex-col">
		<div class="gap-gutter-md flex flex-wrap items-center">
			<!-- Search input with integrated match description toggle -->
			<div class="gap-gutter-md flex flex-1 items-center">
				<div class="relative flex-1">
					<span
						class="left-gutter-sm text-on-surface-variant pointer-events-none absolute top-1/2 -translate-y-1/2"
					>
						<Icon name="search" size="18" />
					</span>
					<Input
						bind:value={searchText}
						placeholder="Search card name or text..."
						class="pl-gutter-xl"
					/>
				</div>

				<!-- Match description toggle inline with search -->
				<Switch
					bind:checked={matchDescription}
					label="Search description"
					class="whitespace-nowrap"
				/>
			</div>
		</div>

		<div class="gap-gutter-sm mt-gutter-xs flex flex-wrap items-center">
			<!-- Filter dropdown -->
			<div class="max-w-xs min-w-[200px] flex-1">
				<Select
					bind:value={selectedFilterProperty}
					aria-label="Filter by property"
					onchange={() => (selectedFilterValue = '')}
				>
					<option value="">Filter by property</option>
					{#each filterProperties as property (property.value)}
						<option value={property.value}>{property.label}</option>
					{/each}
				</Select>
			</div>

			<!-- Filter value dropdown -->
			{#if selectedFilterProperty}
				<div class="max-w-xs min-w-[200px] flex-1">
					{#if selectedFilterProperty === 'type'}
						<Select
							bind:value={selectedFilterValue}
							aria-label="Filter value"
							onchange={handleFilterValueChange}
						>
							<option value="">Select value</option>
							{#each typeFilterGroups as group (group.category)}
								<optgroup label={group.category}>
									{#if group.all}
										<option value={group.all}>{group.category} — all</option>
									{/if}
									{#each group.subtypes as subtype (subtype)}
										<option value={subtype}>{subtype}</option>
									{/each}
								</optgroup>
							{/each}
						</Select>
					{:else}
						<Select bind:value={selectedFilterValue} aria-label="Filter value">
							<option value="">Select value</option>
							{#each availableFilterValues as value (value)}
								<option {value}>{value}</option>
							{/each}
						</Select>
					{/if}
				</div>
			{/if}

			<!-- Clear filters button -->
			{#if hasFilters}
				<Button variant="ghost" icon="x" onclick={clearFilters}>Clear filters</Button>
			{/if}
		</div>
	</div>

	{#if showChart}
		<!-- Card Distribution Chart with property selector moved into the chart component -->
		{#await import('./CardChart.svelte') then { default: CardChart }}
			<CardChart
				{cube}
				bind:filteredProperty={selectedFilterProperty}
				bind:filteredValue={selectedFilterValue}
				{filteredIndices}
			/>
		{/await}
	{/if}

	<!-- Container for cards and details -->
	<div class="relative flex {containerHeightClass} flex-col">
		<!-- Card Previews -->
		<div
			class={`flex-1 ${viewMode === 'carousel' ? 'overflow-y-visible' : 'overflow-y-auto'} ${border ? 'rounded-card border-outline-variant border' : ''}`}
			onscroll={clearTileTilt}
		>
			{#if filteredIndices.length === 0}
				<div
					class="gap-gutter-sm p-gutter-xl flex h-full flex-col items-center justify-center text-center"
				>
					<span class="text-on-surface-variant flex justify-center opacity-40">
						<Icon name="frown" size="48" />
					</span>
					<p class="mt-gutter-md font-body text-title-md text-on-surface">
						No cards match your filters
					</p>
					<p class="text-on-surface-variant opacity-75">
						Try adjusting your search or filter criteria
					</p>
					<Button variant="primary" onclick={clearFilters} class="mt-gutter-md">
						Clear all filters
					</Button>
				</div>
			{:else if viewMode === 'carousel'}
				{#await import('#lib/components/CardCarousel.svelte') then { default: CardCarousel }}
					<CardCarousel
						filteredCube={visibleIndices.map((index) => cube[index])}
						clickable={selectMultiple > 0 || clickable}
						onCardClick={handleCardClick}
						{selectedCardIndices}
						onActiveCardChange={cardActions ? onCarouselActiveChange : undefined}
						preserveActiveOnContentChange={!!cardActions}
						showBundle={!cardActions}
					/>
					<!-- Swiper renders each slide as an HTML string, so the controls ride
					     in a panel for the ACTIVE slide instead of inside it. -->
					{#if cardActions && carouselActiveCard}
						<div class="mt-gutter-sm flex justify-center">
							{@render cardActions({ card: carouselActiveCard })}
						</div>
					{/if}
				{/await}
			{:else if viewMode === 'tile'}
				<div
					class="grid auto-cols-max grid-cols-1 justify-items-center gap-4 p-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
					style="grid-template-columns: repeat(auto-fill, minmax(min(calc(100% / 3 - 16px), 271px), 1fr));"
					{@attach cardTooltips}
				>
					{#each visibleIndices as index, i (index)}
						{@const card = cube[index]}
						{@const eager = i < eagerCount}
						<!-- The card lifts as a whole (caption included) so nothing drifts
						     during scroll; the 3D tilt is applied to the image box only,
						     and only while the pointer moves over it. -->
						<div
							class="motion-safe:ease-surface-enter flex w-full max-w-[271px] flex-col items-center motion-safe:transition-transform motion-safe:duration-100 motion-safe:hover:[transform:translateY(-4px)] motion-safe:has-[:focus-visible]:[transform:translateY(-4px)]"
						>
							<button
								class={[
									'rounded-card shadow-ink-sm bg-surface-lowest ease-surface-enter hover:shadow-ink-lg relative w-full overflow-hidden border-2 transition-[box-shadow] duration-100 motion-safe:[perspective:1000px]',
									isCardSelected(card)
										? 'bg-surface-variant border-[var(--primary)]'
										: 'border-ink',
									clickable || selectMultiple > 0 ? 'cursor-pointer' : '',
									selectedCardIndices.length >= selectMultiple &&
									!isCardSelected(card) &&
									selectMultiple > 0
										? 'opacity-50'
										: ''
								]}
								type="button"
								data-testid={clickable ? `card-${card.index ?? index}` : undefined}
								data-card-tip
								onclick={() => handleCardClick(card)}
								onkeydown={(e) => e.key === 'Enter' && handleCardClick(card)}
								onpointermove={trackTileTilt}
								onpointerleave={resetTileTilt}
							>
								<!-- Card Image -->
								<div
									class="relative aspect-[813/1185] w-full max-w-[271px] motion-safe:transition-transform motion-safe:duration-100"
								>
									<!-- The tile caps at 271px incl. its 2px borders, so the image box is
									     267px; at 268 the browser picks the 268w candidate instead of 813w.
									     Below 960px the grid is 3 columns inside page/card padding. -->
									<img
										loading={eager ? 'eager' : 'lazy'}
										fetchpriority={eager ? 'high' : undefined}
										src={card.smallImageUrl}
										srcset="{card.smallImageUrl} 268w, {card.imageUrl} 813w"
										sizes="(min-width: 960px) 268px, calc((100vw - 144px) / 3 - 4px)"
										alt={card.name}
										class="h-full w-full rounded-sm object-cover"
									/>
									<div class="card-details-content hidden">
										<CardDetails {card} showBundle={false} />
									</div>
								</div>

								<!-- Selection indicator for multi-select mode -->
								{#if selectMultiple > 0}
									<div class="right-gutter-sm top-gutter-sm absolute z-10">
										<Badge variant="primary" class="p-gutter-xs">
											{#if isCardSelected(card)}
												<Icon name="check" size="16" />
											{/if}
										</Badge>
									</div>
								{/if}
							</button>
							<!-- Card Name and Quantity -->
							<p class="mt-gutter-xs font-body text-body-md text-center">{card.name}</p>
							{#if card.isFree || card.bundle?.length || card.bundle_parent_index != null}
								<div class="mt-gutter-xs gap-gutter-xs flex flex-wrap justify-center">
									{#if card.isFree}<Badge variant="success" size="sm">Free</Badge>{/if}
									{#if card.bundle?.length}
										<Badge variant="outline" size="sm">Bundle ×{bundleSize(card.bundle)}</Badge>
									{/if}
									{#if card.bundle_parent_index != null}
										<Badge variant="outline" size="sm">Attached</Badge>
									{/if}
								</div>
							{/if}
							{#if cardActions}
								{@render cardActions({ card })}
							{:else if card.quantity && card.quantity > 1}
								<Badge variant="neutral" size="sm" class="mt-gutter-xs">x{card.quantity}</Badge>
							{/if}
							{#if !cardActions && card.bundle?.length}
								<div class="w-full"><BundlePreview cards={card.bundle} /></div>
							{/if}
						</div>
					{/each}
				</div>
			{:else}
				<div class="space-y-2 p-2">
					{#each visibleIndices as index (index)}
						{@const card = cube[index]}
						<div>
							<TextCard
								{card}
								{showDescription}
								clickable={selectMultiple > 0 || clickable}
								isSelected={isCardSelected(card)}
								enableMultiSelect={selectMultiple > 0}
								disableSelect={selectedCardIndices.length >= selectMultiple &&
									!isCardSelected(card)}
								onSelect={() => handleCardClick(card)}
								actions={cardActions}
							/>
						</div>
					{/each}
				</div>
			{/if}
		</div>

		<!-- Pager: only shown when the filtered set spans more than one page -->
		{#if pageCount > 1}
			<div class="gap-gutter-sm mt-gutter-sm flex flex-wrap items-center justify-between">
				<p class="font-body text-body-md text-on-surface-variant">
					Showing
					<span class="text-on-surface font-semibold">
						{pageStart}–{Math.min(currentPage * pageSize, filteredIndices.length)}
					</span>
					of {filteredIndices.length}
				</p>
				<ButtonGroup>
					<Button
						variant="ghost"
						size="sm"
						icon="arrow-right"
						title="Previous page"
						aria-label="Previous page"
						disabled={currentPage <= 1}
						class="[&_span_svg]:rotate-180"
						onclick={() => (page = currentPage - 1)}
					/>
					<span
						class="text-on-surface-variant px-gutter-sm font-body text-label-sm inline-flex h-8 items-center tabular-nums"
					>
						{currentPage} / {pageCount}
					</span>
					<Button
						variant="ghost"
						size="sm"
						icon="arrow-right"
						title="Next page"
						aria-label="Next page"
						disabled={currentPage >= pageCount}
						onclick={() => (page = currentPage + 1)}
					/>
				</ButtonGroup>
			</div>
		{/if}

		<!-- Selection confirmation button (for multi-select mode) -->
		{#if selectMultiple > 0}
			<div class="mt-gutter-md flex justify-end">
				<Button
					variant="primary"
					size="lg"
					loading={isConfirming}
					disabled={selectedCardIndices.length !== selectMultiple || isConfirming}
					onclick={confirmSelections}
				>
					{isConfirming
						? 'Confirming...'
						: `Confirm Selection (${selectedCardIndices.length}/${selectMultiple})`}
				</Button>
			</div>
		{/if}

		<!-- Confirmation Modal -->
		<Modal
			open={showConfirmModal && !!selectedCard}
			onclose={cancelCardSelection}
			title="Confirm Selection"
			size="md"
		>
			<div class="gap-gutter-md mb-gutter-md flex justify-center">
				<div class="relative w-40">
					{#if selectedCard}
						{#await getCardImage(selectedCard, true)}
							<div
								class="bg-surface-container flex aspect-[813/1185] items-center justify-center rounded-sm"
							>
								<Loading />
							</div>
						{:then imageUrl}
							<img
								loading="lazy"
								src={imageUrl}
								alt={selectedCard.name}
								class="shadow-ink-sm rounded-sm"
							/>
						{:catch}
							<div
								class="bg-surface-container flex aspect-[813/1185] h-full items-center justify-center rounded-sm"
							>
								<span>
									<Icon name="image-off" size="1rem" />
								</span>
							</div>
						{/await}
					{/if}
				</div>
			</div>
			<p class="mb-gutter-md font-body text-body-md">
				Are you sure you want to select <span class="text-on-surface font-semibold">
					{selectedCard?.name}
				</span>?
			</p>
			{#snippet footer()}
				<Button variant="ghost" onclick={cancelCardSelection}>Cancel</Button>
				<Button variant="primary" onclick={confirmCardSelection} data-testid="card-confirm">
					Confirm
				</Button>
			{/snippet}
		</Modal>
	</div>
</div>
