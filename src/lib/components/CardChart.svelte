<script lang="ts">
	import { untrack } from 'svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Select from '#lib/ui/Select.svelte';
	import { store as themeStore } from '#lib/stores/themeStore.svelte.ts';
	import { classifyCard, type CardCategory } from '#lib/utils/card-types.ts';
	// Type-only: chart.js itself is imported on mount (see the chart effect) so
	// routes that never draw a chart don't carry it in their first-load JS.
	import type { Chart } from 'chart.js';
	import chroma from 'chroma-js';

	const CATEGORY_ORDER: CardCategory[] = ['Monster', 'Spell', 'Trap'];

	let {
		cube = [],
		property = 'type',
		title = 'Card Distribution',
		maxSlices = 10,
		showLegend = true,
		chartProperties = [
			{ value: 'type', label: 'Card Type' },
			{ value: 'archetype', label: 'Archetype' },
			{ value: 'attribute', label: 'Attribute' },
			{ value: 'race', label: 'Race/Spell Type' },
			{ value: 'level', label: 'Level/Rank' },
			{ value: 'rarity', label: 'Rarity' }
		],
		filteredProperty = $bindable(''),
		filteredValue = $bindable(''),
		filteredIndices = $bindable([])
	}: {
		cube: any[];
		property?: string;
		title?: string;
		maxSlices?: number;
		showLegend?: boolean;
		chartProperties?: Array<{ value: string; label: string }>;
		filteredProperty?: string;
		filteredValue?: string;
		filteredIndices?: number[];
	} = $props();

	let chartCanvas = $state<HTMLCanvasElement | null>(null);
	let chartInstance: Chart | null = null;
	let selectedProperty = $state(untrack(() => property));

	// Drill-down state for the type mode: a top-level category, or a single
	// subtype. Both `null` means "show everything".
	let focusCategory = $state<CardCategory | null>(null);
	let focusSubtype = $state<string | null>(null);
	// The hierarchical dropdown's current value ('' = all, category name, or a subtype).
	let focusValue = $state('');

	// Generate a colorPalette based on the selected property
	let colorPalette = $derived.by((): Record<string, string | string[]> => {
		// Create different color palettes based on property type
		if (selectedProperty === 'type') {
			// For card types, use colors that match Yu-Gi-Oh card type colors
			return {
				Monster: '#f8d66d', // Gold for Monsters
				Spell: '#1d9e74', // Green for Spells
				Trap: '#bc5a84', // Magenta for Traps
				// Specific monster types
				'Normal Monster': '#fbe68d',
				'Effect Monster': '#ff8b53',
				'Fusion Monster': '#a086b7',
				'Synchro Monster': '#eeeeee',
				'Xyz Monster': '#6b6b6b', // was #000000 — invisible on the dark chart surface
				'Link Monster': '#5858d6', // was #00008b — invisible on the dark chart surface
				'Ritual Monster': '#9db5cc',
				'Pendulum Monster': '#7fbce6',
				// Default colors for other types
				default: chroma.brewer.Set3 // Use a qualitative palette for other types
			};
		} else if (selectedProperty === 'attribute') {
			return {
				DARK: '#8a55c0', // was #6a329f — invisible on the dark chart surface
				LIGHT: '#fff44f', // Yellow for LIGHT
				EARTH: '#b06a3a', // was #8b4513 — invisible on the dark chart surface
				WATER: '#1e90ff', // Blue for WATER
				FIRE: '#ff4500', // Red-orange for FIRE
				WIND: '#7cfc00', // Bright green for WIND
				DIVINE: '#ffd700', // Gold for DIVINE
				default: chroma.brewer.Set3 // Use a qualitative palette for other types
			};
		} else if (selectedProperty === 'race') {
			// Colors for races and spell/trap types
			return {
				Monster: '#f8d66d', // Gold for Monsters
				Spell: '#1d9e74', // Green for Spells
				Trap: '#bc5a84', // Magenta for Traps
				default: chroma.brewer.Set3 // Use a qualitative palette for other types
			};
		} else if (selectedProperty === 'level') {
			// Sequential color scale for levels
			return {
				default: chroma.brewer.Set3 // Use a qualitative palette for other types
			};
		} else if (selectedProperty === 'rarity') {
			return {
				Common: '#b0b0b0',
				Uncommon: '#5fbb97',
				Rare: '#4a69bd',
				'Super Rare': '#f6b93b',
				'Ultra Rare': '#e55039',
				default: chroma.brewer.Set3 // Use a qualitative palette for other types
			};
		} else {
			// For other properties, use a qualitative palette
			return {
				default: chroma.brewer.Set3 // Use a qualitative palette for other types
			};
		}
	});

	function getColorForCategory(category: string, index: number): [string, boolean] {
		// Get the color for a specific category from the color palette
		if (colorPalette[category]) {
			return [colorPalette[category] as string, true];
		}

		for (const [key, value] of Object.entries(colorPalette)) {
			if (key === 'default') continue; // Skip default palette
			if (category.toLowerCase().startsWith(key.toLowerCase())) {
				return [value as string, true]; // Return the color for the main category
			}
		}

		// If no specific color, use default palette
		const defaultColors = colorPalette.default as string[];
		return [defaultColors[index % defaultColors.length], false];
	}

	// The cards the chart visualises: the filtered slice when the list filters,
	// otherwise the whole cube.
	let baseCards = $derived(filteredIndices.length > 0 ? filteredIndices.map((i) => cube[i]) : cube);

	// Type/subtype distribution of the current data, via the shared classifier.
	let typeDistribution = $derived.by(() => {
		const byCategory = new Map<CardCategory, Map<string, number>>();
		let total = 0;
		for (const card of baseCards) {
			const { category, subtype } = classifyCard(
				card.apiData?.type || card.type,
				card.apiData?.race
			);
			if (!category || !subtype) continue;
			const quantity = card.quantity || 1;
			total += quantity;
			const subtypes = byCategory.get(category) ?? new Map<string, number>();
			subtypes.set(subtype, (subtypes.get(subtype) ?? 0) + quantity);
			byCategory.set(category, subtypes);
		}
		return { byCategory, total };
	});

	// Every subtype present in the cube, grouped by category — the dropdown tree.
	let typeOptions = $derived.by(() => {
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

	function categoryOfSubtype(subtype: string): CardCategory | null {
		for (const category of CATEGORY_ORDER) {
			if (typeOptions[category].includes(subtype)) return category;
		}
		return null;
	}

	function subtypesFor(category: CardCategory): { label: string; count: number }[] {
		const subtypes = typeDistribution.byCategory.get(category);
		if (!subtypes) return [];
		return [...subtypes.entries()]
			.map(([label, count]) => ({ label, count }))
			.sort((a, b) => b.count - a.count);
	}

	function countFor(subtype: string): number {
		for (const subtypes of typeDistribution.byCategory.values()) {
			if (subtypes.has(subtype)) return subtypes.get(subtype)!;
		}
		return 0;
	}

	// When the data (or the focus) resolves to a single type, show a count
	// instead of a one-segment doughnut.
	let countInfo = $derived.by(() => {
		if (selectedProperty !== 'type') return null;
		if (focusSubtype) {
			return {
				label: focusSubtype,
				category: categoryOfSubtype(focusSubtype),
				count: countFor(focusSubtype)
			};
		}
		const labels = [...typeDistribution.byCategory.values()].flatMap((subtypes) => [
			...subtypes.keys()
		]);
		if (labels.length !== 1) return null;
		const label = labels[0];
		return { label, category: categoryOfSubtype(label), count: countFor(label) };
	});

	// Ring descriptor for the doughnut datasets.
	function ring(data: number[], backgroundColor: string[]) {
		return { data, backgroundColor, borderWidth: 1, borderColor: themeStore.baseContentColor };
	}

	function typeChartData(): any {
		const categories = CATEGORY_ORDER.filter((c) => typeDistribution.byCategory.has(c)).map(
			(c) => ({
				category: c,
				count: subtypesFor(c).reduce((sum, item) => sum + item.count, 0),
				subtypes: subtypesFor(c)
			})
		);
		if (categories.length === 0) return { labels: [], datasets: [] };

		// Drill into one category (clicked, or the only one left). A stale focus
		// on a category the current data no longer holds is ignored.
		const drilled =
			focusCategory && typeDistribution.byCategory.has(focusCategory)
				? focusCategory
				: categories.length === 1
					? categories[0].category
					: null;
		if (drilled) {
			const subtypes = subtypesFor(drilled);
			return {
				labels: subtypes.map((item) => item.label),
				datasets: [
					ring(
						subtypes.map((item) => item.count),
						subtypes.map((item, index) => getColorForCategory(item.label, index)[0])
					)
				]
			};
		}

		// Two rings: categories outside, their subtypes inside.
		const subtypes = categories.flatMap((item) => item.subtypes);
		return {
			labels: [...categories.map((item) => item.category), ...subtypes.map((item) => item.label)],
			datasets: [
				ring(
					categories.map((item) => item.count),
					categories.map((item, index) => getColorForCategory(item.category, index)[0])
				),
				ring(
					subtypes.map((item) => item.count),
					subtypes.map((item, index) => getColorForCategory(item.label, index)[0])
				)
			]
		};
	}

	function raceChartData(): any {
		const categoryCounts = new Map<CardCategory, number>();
		const raceCounts = new Map<string, { label: string; count: number; category: CardCategory }>();
		for (const card of baseCards) {
			const race = card.apiData?.race;
			if (!race) continue;
			const { category } = classifyCard(card.apiData?.type || card.type, race);
			if (!category) continue;
			const quantity = card.quantity || 1;
			categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + quantity);
			const key = `${category}:${race}`;
			const entry = raceCounts.get(key) ?? { label: race, count: 0, category };
			entry.count += quantity;
			raceCounts.set(key, entry);
		}
		const categories = CATEGORY_ORDER.filter((c) => categoryCounts.has(c)).map((c) => ({
			category: c,
			count: categoryCounts.get(c)!
		}));
		const races = [...raceCounts.values()].sort(
			(a, b) =>
				CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || b.count - a.count
		);
		return {
			labels: [...categories.map((item) => item.category), ...races.map((item) => item.label)],
			datasets: [
				ring(
					categories.map((item) => item.count),
					categories.map((item, index) => getColorForCategory(item.category, index)[0])
				),
				ring(
					races.map((item) => item.count),
					races.map((item, index) => getColorForCategory(item.label, index)[0])
				)
			]
		};
	}

	function simpleChartData(): any {
		const distribution = getDistribution(baseCards, selectedProperty);
		return {
			labels: distribution.map((item) => item.category),
			datasets: [
				ring(
					distribution.map((item) => item.count),
					distribution.map((item, index) => getColorForCategory(item.category, index)[0])
				)
			]
		};
	}

	let chartData = $derived.by((): any => {
		if (countInfo) return null;
		if (selectedProperty === 'type') return typeChartData();
		if (selectedProperty === 'race') return raceChartData();
		return simpleChartData();
	});

	// Process data to get distribution based on the selected property
	function getDistribution(cards: any[], prop: string): { category: string; count: number }[] {
		const distribution: Record<string, number> = {};

		cards.forEach((card) => {
			let value;

			// Extract the property value based on the property name
			if (prop === 'archetype') {
				value = card.apiData?.archetype || 'Non-Archetype';
			} else if (prop === 'attribute') {
				value = card.apiData?.attribute || null;
			} else if (prop === 'race') {
				value = card.apiData?.race || null;
			} else {
				value = card.apiData?.[prop] || card[prop] || null;
			}

			// Count by quantity if available
			if (value !== null) {
				const quantity = card.quantity || 1;
				distribution[value] = (distribution[value] || 0) + quantity;
			}
		});

		// Convert to array for Chart.js
		let result = Object.entries(distribution).map(([category, count]) => ({
			category,
			count: Number(count)
		}));

		// If we're filtering by level, sort by level
		if (prop === 'level') {
			result.sort((a, b) => parseInt(a.category, 10) - parseInt(b.category, 10));
		}
		// If we're filtering by rarity, sort by rarity
		else if (prop === 'rarity') {
			const rarityOrder = {
				Common: 1,
				Uncommon: 2,
				Rare: 3,
				'Super Rare': 4,
				'Ultra Rare': 5
			};
			result.sort(
				(a, b) =>
					(rarityOrder[a.category as keyof typeof rarityOrder] || 0) -
					(rarityOrder[b.category as keyof typeof rarityOrder] || 0)
			);
		} else {
			result.sort((a, b) => b.count - a.count); // Sort by count descending
		}

		// Limit the number of slices by combining smaller categories into "Other"
		if (result.length > maxSlices) {
			const mainCategories = result.slice(0, maxSlices - 1);
			const otherCategories = result.slice(maxSlices - 1);
			const otherCount = otherCategories.reduce((sum, item) => sum + item.count, 0);

			result = [...mainCategories, { category: 'Other', count: otherCount }];
		}

		return result;
	}

	// --- focus handling -------------------------------------------------------

	function setFocus(category: CardCategory | null, subtype: string | null) {
		focusCategory = category;
		focusSubtype = subtype;
		focusValue = subtype ?? category ?? '';

		if (subtype) {
			// A subtype is a real filter value: monsters filter by `type`, Spells
			// and Traps by `race`.
			const parent = categoryOfSubtype(subtype);
			filteredProperty = parent === 'Monster' ? 'type' : 'race';
			filteredValue = subtype;
		} else if (!filteredValue || categoryOfSubtype(filteredValue)) {
			// A category can't be expressed as a list filter. Drop a type filter
			// this chart set, but leave the user's own filters (attribute, …) alone.
			filteredProperty = '';
			filteredValue = '';
		}
	}

	function handleFocusChange(event: Event) {
		const value = (event.currentTarget as HTMLSelectElement).value;
		if (!value) return setFocus(null, null);
		if (value === 'Monster' || value === 'Spell' || value === 'Trap') return setFocus(value, null);
		setFocus(null, value);
	}

	// Keep the dropdown in step when the list filters drive the chart from outside.
	$effect(() => {
		if (selectedProperty !== 'type') return;
		const value = filteredValue;
		if (value && categoryOfSubtype(value)) setFocus(null, value);
	});

	function categoryOfSubtypeFromLabel(label: string): CardCategory | null {
		return label === 'Monster' || label === 'Spell' || label === 'Trap' ? label : null;
	}

	// The label a dataset point maps to; multi-ring charts offset the inner ring.
	function labelFor(chart: Chart, datasetIndex: number, index: number): string {
		const outerLength = Number(chart.data.datasets[0]?.data.length ?? 0);
		const offset = datasetIndex === 0 ? 0 : outerLength;
		return String(chart.data.labels?.[offset + index] ?? '');
	}

	function handleFocus(datasetIndex: number, index: number) {
		const chart = chartInstance;
		if (!chart) return;
		const label = labelFor(chart, datasetIndex, index);
		if (!label) return;

		if (selectedProperty === 'type') {
			const singleRing = chart.data.datasets.length === 1;
			if (singleRing || datasetIndex === 1) {
				setFocus(null, label);
			} else {
				const category = categoryOfSubtypeFromLabel(label);
				if (category) setFocus(category, null);
			}
		} else if (selectedProperty === 'race') {
			if (datasetIndex === 1) {
				filteredProperty = 'race';
				filteredValue = label;
			}
		} else {
			filteredProperty = selectedProperty;
			filteredValue = label;
		}
	}

	// "128 cards — all Effect Monsters"
	function countPhrase(info: {
		label: string;
		category: CardCategory | null;
		count: number;
	}): string {
		const noun = info.count === 1 ? 'card' : 'cards';
		const what =
			info.category === 'Monster'
				? `${info.label}s`
				: info.category === 'Spell'
					? `${info.label} Spells`
					: info.category === 'Trap'
						? `${info.label} Traps`
						: info.label;
		return `${noun} — all ${what}`;
	}

	// --- chart.js -------------------------------------------------------------

	function generateLabels(chart: any): any[] {
		const outerLength = Number(chart.data.datasets[0]?.data.length ?? 0);
		const labels: any[] = [];
		chart.data.datasets.forEach((dataset: any, datasetIndex: number) => {
			const offset = datasetIndex === 0 ? 0 : outerLength;
			dataset.data.forEach((_: any, index: number) => {
				const backgroundColor = dataset.backgroundColor;
				labels.push({
					text: String(chart.data.labels?.[offset + index] ?? ''),
					fontColor: themeStore.baseContentColor,
					fillStyle: Array.isArray(backgroundColor) ? backgroundColor[index] : backgroundColor,
					strokeStyle: themeStore.baseContentColor,
					lineWidth: 1,
					index,
					datasetIndex
				});
			});
		});
		return labels;
	}

	function buildOptions() {
		return {
			animation: { duration: 0 },
			responsive: true,
			maintainAspectRatio: true,
			plugins: {
				legend: {
					display: showLegend,
					position: 'bottom',
					labels: {
						color: themeStore.baseContentColor,
						generateLabels,
						onClick: (_event: any, legendItem: any) => {
							if (legendItem) handleFocus(legendItem.datasetIndex ?? 0, legendItem.index);
						}
					}
				},
				tooltip: {
					callbacks: {
						title: (items: any) => {
							const item = items[0];
							return labelFor(item.chart, item.datasetIndex, item.dataIndex);
						},
						label: (context: any) => `Count: ${context.raw}`
					}
				}
			},
			onClick: (_event: any, elements: any[]) => {
				if (elements?.length) handleFocus(elements[0].datasetIndex, elements[0].index);
			}
		};
	}

	$effect(() => {
		const canvas = chartCanvas;
		const data = chartData;

		if (!canvas || !data) return;

		const options = buildOptions();
		const context = canvas.getContext('2d');
		if (!context) return;

		let cancelled = false;
		let chart: Chart | null = null;

		// Lazy: chart.js is a separate chunk, fetched only once a chart actually
		// mounts — never in the route's first-load bundle.
		import('chart.js').then((chartJs) => {
			if (cancelled) return;
			chartJs.Chart.register(
				chartJs.ArcElement,
				chartJs.Tooltip,
				chartJs.Legend,
				chartJs.DoughnutController
			);
			chart = new chartJs.Chart(context, {
				type: 'doughnut',
				data,
				options: options as any
			});
			chartInstance = chart;
		});

		return () => {
			cancelled = true;
			chart?.destroy();
			if (chartInstance === chart) chartInstance = null;
		};
	});
</script>

<div
	class="group rounded-card border-outline bg-surface-low ease-surface-enter grid grid-rows-[auto_0fr] overflow-hidden border transition-[grid-template-rows] duration-200 has-[input:checked]:grid-rows-[auto_1fr]"
>
	<label class="relative col-start-1 row-start-1 block cursor-pointer">
		<input type="checkbox" class="sr-only" />
		<div
			class="gap-gutter-sm p-gutter-md text-on-surface flex items-center justify-center font-medium"
		>
			<span class="gap-gutter-xs flex items-center">
				<Icon name="pie-chart" size="18" />
				Card Distribution Graph
			</span>
			<Icon
				name="arrow-down"
				size="16"
				class="ease-surface-enter transition-transform duration-200 group-has-[input:checked]:rotate-180"
			/>
		</div>
	</label>
	<div class="col-start-1 row-start-2 min-h-0 overflow-hidden">
		<div class="gap-gutter-md p-gutter-md flex flex-col pt-0">
			<!-- Chart Title with Property Selector -->
			{#if chartProperties && chartProperties.length > 0}
				<div class="text-center">
					<Field label="View by">
						<Select bind:value={selectedProperty}>
							{#each chartProperties as option (option.value)}
								<option value={option.value}>{option.label}</option>
							{/each}
						</Select>
					</Field>
				</div>
			{:else}
				<div class="font-display text-title-md text-on-surface text-center">{title}</div>
			{/if}

			<!-- Hierarchical card-type filter (type mode only) -->
			{#if selectedProperty === 'type'}
				<div class="text-center">
					<Field label="Card type">
						<Select bind:value={focusValue} onchange={handleFocusChange}>
							<option value="">All card types</option>
							{#each CATEGORY_ORDER as category (category)}
								{#if typeOptions[category].length > 0}
									<optgroup label={category}>
										<option value={category}>{category} — all</option>
										{#each typeOptions[category] as subtype (subtype)}
											<option value={subtype}>{subtype}</option>
										{/each}
									</optgroup>
								{/if}
							{/each}
						</Select>
					</Field>
				</div>
			{/if}

			<div class="flex flex-col items-center justify-center">
				{#if countInfo}
					<div class="py-gutter-lg gap-gutter-xs flex flex-col items-center text-center">
						<span class="font-display text-headline-lg text-on-surface">
							{countInfo.count.toLocaleString()}
						</span>
						<span class="font-body text-title-md text-on-surface-variant">
							{countPhrase(countInfo)}
						</span>
					</div>
				{:else if selectedProperty === 'type' && typeDistribution.total === 0}
					<p class="text-on-surface-variant py-gutter-xl text-center">No cards to chart.</p>
				{:else}
					<div class="relative aspect-square w-full max-w-md">
						<canvas bind:this={chartCanvas}></canvas>
					</div>
				{/if}
			</div>
		</div>
	</div>
</div>
