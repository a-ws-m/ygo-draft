<script lang="ts">
	import { onMount } from 'svelte';
	import CardDetails from './CardDetails.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Swiper from 'swiper';
	import { Virtual, EffectCards, Mousewheel, Scrollbar } from 'swiper/modules';
	import 'swiper/css';
	import 'swiper/css/effect-cards';
	import 'swiper/css/scrollbar';

	// Props
	const {
		filteredCube = [],
		clickable = false,
		onCardClick = () => {},
		selectedCardIndices = []
	}: {
		filteredCube: any[];
		clickable?: boolean;
		onCardClick?: (card: any) => void;
		selectedCardIndices?: number[];
	} = $props();

	// Reactive state
	let swiperContainer = $state<HTMLElement | null>(null);
	let swiperInstance: Swiper | null = null;
	let activeCardIndex = $state(0);

	// Function to check if a card is selected
	function isCardSelected(card: any, index: number) {
		const cardIndex = card.card_index || card.index || index;
		return selectedCardIndices.includes(cardIndex);
	}

	$effect(() => {
		void selectedCardIndices; // Ensure this effect runs when selectedCardIndices changes
		if (swiperInstance && filteredCube) {
			// Update virtual slides when filteredCube changes
			swiperInstance.removeAllSlides();
			swiperInstance.appendSlide(filteredCube);
			swiperInstance.update();

			// Reset active index if it's out of bounds
			if (activeCardIndex >= filteredCube.length) {
				activeCardIndex = filteredCube.length > 0 ? 0 : -1;
				swiperInstance.slideTo(0, 0);
			}
		}
	});

	// Initialize Swiper when component is mounted
	onMount(() => {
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
					renderSlide: (card, index) => {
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
									} ${isSelected ? 'border-[var(--primary)] shadow-ink-lg' : 'border-ink'}"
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
										<picture>
											<source media="(max-width: 296px)" srcset="${card.smallImageUrl || ''}" />
											<source media="(min-width: 297px)" srcset="${card.imageUrl || ''}" />
											<img
												src="${card.smallImageUrl || ''}"
												alt="${card.name || ''}"
												class="h-full w-full rounded-sm object-contain"
											/>
										</picture>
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
			<div class="relative w-full" style="height: min(70%, calc(100% - 200px));">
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

			<!-- Card details section with auto height -->
			<div class="mt-gutter-sm w-full overflow-visible">
				{#if filteredCube[activeCardIndex]}
					<div class="mx-auto w-full max-w-[800px]">
						<CardDetails card={filteredCube[activeCardIndex]} useMaxWidth={false}></CardDetails>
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
