<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import CardDetails from './CardDetails.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Swiper from 'swiper';
	import { Virtual, EffectCards, Mousewheel, Scrollbar } from 'swiper/modules';
	// `?inline` keeps Swiper's CSS out of each route's render-blocking <head>; it
	// rides in this lazily-loaded chunk and is injected on mount instead.
	import swiperCss from 'swiper/css?inline';
	import swiperEffectCardsCss from 'swiper/css/effect-cards?inline';
	import swiperScrollbarCss from 'swiper/css/scrollbar?inline';

	let stylesInjected = false;
	function injectSwiperCss() {
		if (stylesInjected) return;
		stylesInjected = true;
		const style = document.createElement('style');
		style.textContent = swiperCss + swiperEffectCardsCss + swiperScrollbarCss;
		document.head.appendChild(style);
	}

	// Props
	const {
		filteredCube = [],
		clickable = false,
		onCardClick = () => {},
		selectedCardIndices = [],
		// Opt-in: report the active slide's card (null when empty). Absent → no
		// reporting, so every other consumer is unchanged.
		onActiveCardChange = undefined,
		// Opt-in: a refresh that keeps the same card ids (e.g. a quantity edit)
		// stays on the current slide instead of snapping back to the first. Off
		// by default, so the identity-based reset stays the norm.
		preserveActiveOnContentChange = false,
		// The caller may already render the attached list next to the swiper (the
		// editor's action panel); hide the copy inside the detail pane then.
		showBundle = true
	}: {
		filteredCube: any[];
		clickable?: boolean;
		onCardClick?: (card: any) => void;
		selectedCardIndices?: number[];
		onActiveCardChange?: (card: any | null) => void;
		preserveActiveOnContentChange?: boolean;
		showBundle?: boolean;
	} = $props();

	// Reactive state
	let swiperContainer = $state<HTMLElement | null>(null);
	let swiperInstance: Swiper | null = null;
	let activeCardIndex = $state(0);

	const totalCards = $derived(filteredCube.length);
	const shownIndex = $derived(Math.max(0, activeCardIndex) + 1);
	const activeCardName = $derived(filteredCube[activeCardIndex]?.name ?? '');

	function stepCard(delta: number) {
		const next = Math.min(totalCards - 1, Math.max(0, activeCardIndex + delta));
		if (next === activeCardIndex) return;
		swiperInstance?.slideTo(next);
	}

	// Track the handed-in set so a page/filter change (not a mere selection
	// change) resets the carousel to the first slide.
	let previousFirst: any = null;
	let previousLength = -1;
	// Ids of the last handed-in set, used only when `preserveActiveOnContentChange`
	// is on: same ids = a content refresh, not a new set.
	let previousIds = '';

	// Function to check if a card is selected
	function isCardSelected(card: any, index: number) {
		const cardIndex = card.card_index || card.index || index;
		return selectedCardIndices.includes(cardIndex);
	}

	// Swiper runs in virtual mode, so its DOM slides are rendered from
	// `virtual.slides`. The old non-virtual removeAllSlides/appendSlide calls
	// don't exist on the core instance, so paging left the previous page's
	// cards (and images) on screen. Replace the virtual set, drop the render
	// cache (otherwise the old nodes are reused verbatim), re-render, then
	// return to slide 0 so the CardDetails preview below matches the new page.
	//
	// `filteredCube` must be read before the guard: this effect's first run
	// happens before onMount assigns `swiperInstance`, and returning early
	// without reading the prop would leave it untracked, so later page changes
	// would never re-run the effect.
	$effect(() => {
		const slides = filteredCube;
		void selectedCardIndices; // Re-render the selected-card styling too
		if (!swiperInstance || !slides) return;

		const setChanged = slides.length !== previousLength || slides[0] !== previousFirst;
		previousLength = slides.length;
		previousFirst = slides[0];

		swiperInstance.virtual.slides = slides;
		swiperInstance.virtual.cache = {};
		swiperInstance.virtual.update(true);

		// `preserveActiveOnContentChange`: a set that keeps the same card ids is a
		// content refresh (a quantity edit), so hold the current slide. Any other
		// change — paging, filtering, add/remove — still returns to slide 0.
		let shouldReset: boolean;
		if (preserveActiveOnContentChange) {
			const ids = slides.map((card) => card?.id).join(',');
			shouldReset = ids !== previousIds;
			previousIds = ids;
		} else {
			shouldReset = setChanged;
		}

		// untrack: reading activeCardIndex reactively would re-render the slides
		// on every swipe (slideChange writes it).
		if (shouldReset || untrack(() => activeCardIndex) >= slides.length) {
			activeCardIndex = slides.length > 0 ? 0 : -1;
			swiperInstance.slideTo(0, 0);
		}
	});

	// Opt-in: hand the active slide's card to a listener (CardList's editing
	// panel). Reads only the reactive bits; the callback is untracked so passing
	// it does not re-run this on unrelated renders. No-op when it is absent.
	$effect(() => {
		const card = filteredCube[activeCardIndex] ?? null;
		untrack(() => onActiveCardChange?.(card));
	});

	// Initialize Swiper when component is mounted
	onMount(() => {
		injectSwiperCss();
		if (swiperContainer && filteredCube.length > 0) {
			swiperInstance = new Swiper(swiperContainer, {
				modules: [Mousewheel, Virtual, EffectCards, Scrollbar],
				centeredSlides: true,
				effect: 'cards',
				cardsEffect: {
					slideShadows: false,
					perSlideOffset: 20,
					perSlideRotate: 2
				},
				grabCursor: true,
				mousewheel: {
					enabled: true,
					releaseOnEdges: true
				},
				scrollbar: {
					el: '.swiper-scrollbar',
					draggable: true,
					hide: false
				},
				virtual: {
					enabled: true,
					slides: filteredCube,
					addSlidesAfter: 10,
					addSlidesBefore: 10,
					renderSlide: (card: any, index: number) => {
						// Check if card is selected
						const isSelected = isCardSelected(card, index);

						// Create a template string to render each slide
						return `
							<div class="swiper-slide flex h-full w-full items-center justify-center">
								<div
									class="rounded-card relative overflow-hidden border-2 bg-surface-lowest shadow-ink-sm transition-[transform,box-shadow] motion-safe:duration-100 motion-safe:ease-surface-enter ${
										clickable
											? 'cursor-pointer motion-safe:hover:-translate-y-1 hover:shadow-ink-lg'
											: ''
									} ${isSelected ? 'border-[var(--primary)] shadow-ink-lg ring-2 ring-[var(--primary)] ring-offset-2 ring-offset-[var(--surface-lowest)] motion-safe:-translate-y-2' : 'border-ink'}"
									data-card-index="${index}"
									style="max-width: 813px; height: auto; aspect-ratio: 421/614;"
								>
									<div class="relative h-full w-full">
										${
											isSelected
												? `<div class="absolute right-gutter-sm top-gutter-sm z-10">
												<span class="inline-flex items-center rounded-full border border-ink bg-[var(--primary)] p-gutter-xs text-on-primary shadow-ink-sm">
													<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
												</span>
											</div>`
												: ''
										}
										<img
											src="${card.smallImageUrl || ''}"
											srcset="${card.smallImageUrl || ''} 268w, ${card.imageUrl || ''} 813w"
											sizes="30vw"
											alt="${card.name || ''}"
											class="h-full w-full rounded-sm object-contain"
										/>
									</div>
								</div>
							</div>
						`;
					}
				},
				// Custom handler for card clicks
				on: {
					click: (swiper) => {
						if (!clickable) return;
						onCardClick(swiper.activeIndex >= 0 ? filteredCube[swiper.activeIndex] : null);
					},
					slideChange: () => {
						if (swiperInstance) {
							activeCardIndex = swiperInstance.activeIndex;
						}
					}
				}
			});
		}

		return () => {
			// Cleanup when component is destroyed
			if (swiperInstance) {
				swiperInstance.destroy();
				swiperInstance = null;
			}
		};
	});
</script>

<div class="px-gutter-md flex h-full flex-col items-center justify-center">
	<div class="flex h-full w-full flex-col items-center overflow-x-hidden">
		{#if filteredCube.length > 0}
			<div class="relative isolate w-full" style="height: min(70%, calc(100% - 200px));">
				<div bind:this={swiperContainer} class="swiper py-gutter-xs mx-auto h-auto max-w-[30%]">
					<div class="swiper-wrapper pb-gutter-sm h-full">
						<!-- Slides will be rendered by Swiper Virtual -->
					</div>
				</div>
				<!-- Add scrollbar below cards but above details -->
				<div
					class="swiper-scrollbar [--swiper-scrollbar-bg-color:var(--surface-high)] [--swiper-scrollbar-drag-bg-color:var(--outline)]"
				></div>
			</div>

			<!-- Explicit paging so every slide (and its attached list) is reachable
			     without a swipe gesture; the status line reports the active card. -->
			<div class="gap-gutter-sm mb-gutter-sm flex flex-wrap items-center justify-center">
				<Button
					variant="ghost"
					size="sm"
					disabled={activeCardIndex <= 0}
					onclick={() => stepCard(-1)}
					aria-label="Previous card"
				>
					Previous
				</Button>
				<span
					class="font-body text-label-sm text-on-surface-variant tabular-nums"
					aria-live="polite"
					aria-atomic="true"
				>
					Card {shownIndex} of {totalCards}{activeCardName ? `: ${activeCardName}` : ''}
				</span>
				<Button
					variant="ghost"
					size="sm"
					disabled={activeCardIndex >= totalCards - 1}
					onclick={() => stepCard(1)}
					aria-label="Next card"
				>
					Next
				</Button>
			</div>

			<!-- Card details section with auto height -->
			<div class="mt-gutter-sm w-full overflow-visible">
				{#if filteredCube[activeCardIndex]}
					<div class="mx-auto w-full max-w-[800px]">
						<CardDetails card={filteredCube[activeCardIndex]} useMaxWidth={false} {showBundle}
						></CardDetails>
					</div>
				{/if}
			</div>
		{:else}
			<div class="p-gutter-lg text-on-surface-variant text-center opacity-50">
				<span>
					<Icon name="image-off" size="48" />
				</span>
				<p class="mt-gutter-md">No cards available</p>
			</div>
		{/if}
	</div>
</div>

<style>
	/* Swiper writes inline transition durations; drop them when the OS asks for
	   reduced motion so slide changes (and the card-fan effect) are immediate. */
	@media (prefers-reduced-motion: reduce) {
		.swiper :global(.swiper-wrapper),
		.swiper :global(.swiper-slide) {
			transition-duration: 0ms !important;
		}
	}
</style>
