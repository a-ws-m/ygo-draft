<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';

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

	// Helper function to get the color class for the rarity
	function getRarityColorClass(rarity: string | null | undefined) {
		if (!rarity) return '';

		const lowerRarity = rarity.toLowerCase();
		if (lowerRarity.includes('common')) return 'badge-ghost';
		if (
			lowerRarity.includes('rare') &&
			!lowerRarity.includes('super') &&
			!lowerRarity.includes('ultra')
		)
			return 'badge-primary';
		if (lowerRarity.includes('super')) return 'badge-warning';
		if (lowerRarity.includes('ultra')) return 'badge-secondary';

		return 'badge-ghost'; // Default
	}

	function handleSelect(event: MouseEvent) {
		event.stopPropagation();
		onSelect();
	}

	// Check for custom rarity first, then fall back to API rarity
	const displayRarity = $derived(card.custom_rarity || card.apiData.rarity);
	const raritySource = $derived(card.custom_rarity ? 'Custom Rarity' : 'Master Duel Rarity');
	const rarityColorClass = $derived(getRarityColorClass(displayRarity));
</script>

<div class="p2">
	<div class={compact ? '' : 'card-body p-4'}>
		{#if !compact && card.name}
			<div class="flex w-full items-center justify-between">
				<h3 class="card-title break-words">{card.name}</h3>
				{#if clickable}
					<button
						class={['btn btn-circle btn-xs ml-2', isSelected ? 'btn-error' : 'btn-success']}
						aria-label="Select card"
						onclick={handleSelect}
					>
						<span
							>{#if isSelected}<Icon name="x" size="14" />{:else}<Icon
									name="check"
									size="14"
								/>{/if}</span
						>
					</button>
				{/if}
			</div>
		{/if}

		<div class={`flex w-full flex-col space-y-2 ${useMaxWidth && !compact ? 'max-w-xl' : ''}`}>
			<div class="flex w-full flex-wrap items-stretch justify-between">
				<div class="flex flex-1 flex-col justify-between space-y-2">
					<div class="flex items-center gap-2">
						<span class="text-opacity-70" title={isMonsterCard ? 'Type' : 'Card Type'}>
							<Icon name="tag" size="16" />
						</span>
						<span class="badge badge-sm"
							>{isMonsterCard ? card.type : `${formatSpellTrapRace()}`}</span
						>
					</div>

					{#if card.apiData.archetype}
						<div class="flex items-center gap-2">
							<span class="text-opacity-70" title="Archetype">
								<Icon name="package" size="16" />
							</span>
							<span class="badge badge-sm badge-outline">{card.apiData.archetype}</span>
						</div>
					{/if}

					{#if displayRarity}
						<div class="flex items-center gap-2">
							<span class="text-xs opacity-70">{raritySource}:</span>
							<span class={`badge badge-sm ${rarityColorClass}`}>{displayRarity}</span>
						</div>
					{/if}
				</div>

				{#if isMonsterCard}
					<div class="ml-auto flex flex-col items-end justify-start gap-1 text-xs">
						<!-- ATK/DEF stats with join component -->
						<div class="join join-vertical lg:join-horizontal gap-1">
							<span class="join-item flex items-center gap-1">
								<Icon name="crosshair" size="16" />
								<span class="font-semibold">{card.apiData.atk}</span> ATK
							</span>
							<span class="join-item flex items-center gap-1">
								<Icon name="shield" size="16" />
								<span class="font-semibold">{card.apiData.def}</span> DEF
							</span>
						</div>
						<!-- Level, Attribute and Race with join component -->
						<div class="join join-vertical lg:join-horizontal mt-1 gap-1">
							<span class="join-item flex items-center gap-1">
								<Icon name="star" size="16" />
								LVL <span class="font-semibold">{card.apiData.level}</span>
							</span>
							<span class="join-item flex items-center gap-1">
								<Icon name="droplet" size="16" />
								<span class="font-semibold">{card.apiData.attribute}</span>
							</span>
							<span class="join-item flex items-center gap-1">
								<Icon name="users" size="16" class="ml-0.5" />
								<span class="font-semibold">{card.apiData.race}</span>
							</span>
						</div>
					</div>
				{/if}
			</div>

			<div class="divider my-1"></div>

			<div class="prose prose-sm relative max-w-none">
				<p class="pr-6 text-sm">{card.apiData.desc}</p>
				{#if clickable}
					<button
						class={[
							'btn  btn-circle btn-xs absolute right-0 bottom-0',
							isSelected ? 'btn-error' : 'btn-success'
						]}
						aria-label="Select card"
						onclick={handleSelect}
					>
						<span
							>{#if isSelected}<Icon name="x" size="14" />{:else}<Icon
									name="check"
									size="14"
								/>{/if}</span
						>
					</button>
				{/if}
			</div>
		</div>
	</div>
</div>
