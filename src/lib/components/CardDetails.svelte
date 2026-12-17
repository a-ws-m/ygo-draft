<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Divider from '#lib/ui/Divider.svelte';

	// Props using $props rune
	const {
		card,
		compact = false,
		clickable = false,
		onSelect = () => {},
		useMaxWidth = true,
		isSelected = false
	}: {
		card: {
			name?: string;
			type: string;
			custom_rarity?: string | null;
			isFree?: boolean;
			bundle_parent_index?: number | null;
			bundle?: { name?: string }[];
			apiData: {
				type: string;
				desc: string;
				atk?: number;
				def?: number;
				level?: number;
				race: string;
				attribute?: string;
				archetype?: string;
				rarity?: string;
			};
		};
		compact?: boolean;
		clickable?: boolean;
		onSelect?: () => void;
		useMaxWidth?: boolean;
		isSelected?: boolean;
	} = $props();

	// Derived values
	const isMonsterCard = $derived(card.apiData.type.toLowerCase().includes('monster'));

	// Helper function to format the race for Spell/Trap cards
	function formatSpellTrapRace() {
		const type = card.apiData.type.toLowerCase();
		if (type.includes('spell')) {
			return `${card.apiData.race} Spell`;
		} else if (type.includes('trap')) {
			return `${card.apiData.race} Trap`;
		}
		return card.apiData.race;
	}

	// Rarity → Badge variant, per the design's rarity colours:
	// UR amber (secondary) · SR teal (success) · R terracotta (primary) · C muted.
	type RarityVariant = 'neutral' | 'primary' | 'secondary' | 'success' | 'outline';
	function getRarityVariant(rarity: string | null | undefined): RarityVariant {
		if (!rarity) return 'neutral';

		const lowerRarity = rarity.toLowerCase();
		if (lowerRarity.includes('common')) return 'outline';
		if (
			lowerRarity.includes('rare') &&
			!lowerRarity.includes('super') &&
			!lowerRarity.includes('ultra')
		)
			return 'primary';
		if (lowerRarity.includes('super')) return 'success';
		if (lowerRarity.includes('ultra')) return 'secondary';

		return 'neutral';
	}

	function handleSelect(event: MouseEvent) {
		event.stopPropagation();
		onSelect();
	}

	// Check for custom rarity first, then fall back to API rarity
	const displayRarity = $derived(card.custom_rarity || card.apiData.rarity);
	const raritySource = $derived(card.custom_rarity ? 'Custom Rarity' : 'Master Duel Rarity');
	const rarityVariant = $derived(getRarityVariant(displayRarity));
</script>

<div class="w-full">
	<div class={compact ? '' : 'p-gutter-md'}>
		{#if !compact && card.name}
			<div class="gap-gutter-md flex w-full items-center justify-between">
				<h3 class="font-display text-title-lg text-on-surface break-words">{card.name}</h3>
				{#if clickable}
					<IconButton
						icon={isSelected ? 'x' : 'check'}
						label="Select card"
						variant={isSelected ? 'danger' : 'tertiary'}
						size="sm"
						onclick={handleSelect}
					/>
				{/if}
			</div>
		{/if}

		<div class={`gap-gutter-sm flex w-full flex-col ${useMaxWidth && !compact ? 'max-w-xl' : ''}`}>
			<div class="gap-gutter-md flex w-full flex-wrap items-stretch justify-between">
				<div class="gap-gutter-sm flex flex-1 flex-col justify-between">
					<div class="gap-gutter-sm flex items-center">
						<span class="text-on-surface-variant" title={isMonsterCard ? 'Type' : 'Card Type'}>
							<Icon name="tag" size="16" />
						</span>
						<Badge variant="neutral" size="sm">
							{isMonsterCard ? card.type : formatSpellTrapRace()}
						</Badge>
					</div>

					{#if card.apiData.archetype}
						<div class="gap-gutter-sm flex items-center">
							<span class="text-on-surface-variant" title="Archetype">
								<Icon name="package" size="16" />
							</span>
							<Badge variant="outline" size="sm">{card.apiData.archetype}</Badge>
						</div>
					{/if}

					{#if displayRarity}
						<div class="gap-gutter-sm flex items-center">
							<span class="font-body text-label-sm text-on-surface-variant">{raritySource}:</span>
							<Badge variant={rarityVariant} size="sm">{displayRarity}</Badge>
						</div>
					{/if}

					{#if card.isFree}
						<div class="gap-gutter-sm flex items-center">
							<Badge variant="success" size="sm">Free card</Badge>
						</div>
					{/if}

					{#if card.bundle_parent_index != null}
						<div class="gap-gutter-sm flex items-center">
							<Badge variant="outline" size="sm">Attached to another card</Badge>
						</div>
					{/if}

					{#if card.bundle?.length}
						<div class="gap-gutter-sm flex flex-col">
							<span class="font-body text-label-sm text-on-surface-variant">
								Comes with {card.bundle.length} attached {card.bundle.length === 1
									? 'card'
									: 'cards'}:
							</span>
							<div class="gap-gutter-xs flex flex-wrap">
								{#each card.bundle as attached (attached.name)}
									<Badge variant="outline" size="sm">{attached.name}</Badge>
								{/each}
							</div>
						</div>
					{/if}
				</div>

				{#if isMonsterCard}
					<div class="gap-gutter-xs text-label-sm ml-auto flex flex-col items-end">
						<!-- ATK / DEF -->
						<div class="gap-gutter-xs flex flex-wrap justify-end">
							<span
								class="gap-gutter-xs px-gutter-sm rounded-base border-outline-variant bg-surface-low flex items-center border py-px"
							>
								<Icon name="crosshair" size="16" />
								<span class="font-semibold">{card.apiData.atk}</span> ATK
							</span>
							<span
								class="gap-gutter-xs px-gutter-sm rounded-base border-outline-variant bg-surface-low flex items-center border py-px"
							>
								<Icon name="shield" size="16" />
								<span class="font-semibold">{card.apiData.def}</span> DEF
							</span>
						</div>
						<!-- Level / Attribute / Race -->
						<div class="gap-gutter-xs mt-gutter-xs flex flex-wrap justify-end">
							<span
								class="gap-gutter-xs px-gutter-sm rounded-base border-outline-variant bg-surface-low flex items-center border py-px"
							>
								<Icon name="star" size="16" />
								LVL <span class="font-semibold">{card.apiData.level}</span>
							</span>
							<span
								class="gap-gutter-xs px-gutter-sm rounded-base border-outline-variant bg-surface-low flex items-center border py-px"
							>
								<Icon name="droplet" size="16" />
								<span class="font-semibold">{card.apiData.attribute}</span>
							</span>
							<span
								class="gap-gutter-xs px-gutter-sm rounded-base border-outline-variant bg-surface-low flex items-center border py-px"
							>
								<Icon name="users" size="16" />
								<span class="font-semibold">{card.apiData.race}</span>
							</span>
						</div>
					</div>
				{/if}
			</div>

			<Divider class="my-gutter-xs" />

			<div class="text-on-surface-variant relative">
				<p class="pr-gutter-lg font-body text-body-md">{card.apiData.desc}</p>
				{#if clickable}
					<IconButton
						icon={isSelected ? 'x' : 'check'}
						label="Select card"
						variant={isSelected ? 'danger' : 'tertiary'}
						size="sm"
						class="absolute right-0 bottom-0"
						onclick={handleSelect}
					/>
				{/if}
			</div>
		</div>
	</div>
</div>
