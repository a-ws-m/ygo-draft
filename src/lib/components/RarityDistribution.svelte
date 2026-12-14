<script lang="ts">
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Panel from '#lib/ui/Panel.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Tabs from '#lib/ui/Tabs.svelte';

	// Define bindable props using Svelte 5 syntax
	let {
		useRarityDistribution = $bindable(false),
		commonPerPack = $bindable(7),
		rarePerPack = $bindable(5),
		superRarePerPack = $bindable(2),
		ultraRarePerPack = $bindable(1),
		// New rate-based props
		useRarityRates = $bindable(false),
		commonRate = $bindable(45),
		rareRate = $bindable(30),
		superRareRate = $bindable(15),
		ultraRareRate = $bindable(10),
		packSize,
		extraDeckAtEnd,
		useArchetypeCollation = false,
		validateOptions,
		checkForCardsWithoutRarity
	} = $props();

	$effect(() => {
		if (useRarityDistribution) {
			extraDeckAtEnd = false;
			validateOptions?.();
		}
	});

	// Function to calculate total percentage
	let totalPercentage = $derived(commonRate + rareRate + superRareRate + ultraRareRate);
	let totalPerPack = $derived(commonPerPack + rarePerPack + superRarePerPack + ultraRarePerPack);
</script>

<!-- Rarity Distribution Option -->
<div class={useRarityDistribution ? 'mb-gutter-md' : ''}>
	<Checkbox
		id="use-rarity-distribution"
		bind:checked={useRarityDistribution}
		onchange={checkForCardsWithoutRarity}
		disabled={extraDeckAtEnd || useArchetypeCollation}
		label="Use pack rarity distribution"
	/>
	{#if useArchetypeCollation}
		<p class="mt-gutter-xs font-body text-label-sm text-on-surface-variant">
			Archetype focus and pack rarity are mutually exclusive.
		</p>
	{/if}
</div>

<!-- Rarity Distribution Settings -->
{#if useRarityDistribution}
	<Panel class="w-full">
		<!-- Distribution Mode Tabs -->
		<Tabs
			value={useRarityRates ? 'rates' : 'counts'}
			label="Rarity distribution mode"
			items={[
				{ value: 'counts', label: 'Fixed Card Counts' },
				{ value: 'rates', label: 'Rarity Rates' }
			]}
			onchange={(event) => {
				useRarityRates = (event.target as HTMLInputElement).value === 'rates';
				validateOptions();
			}}
		/>

		{#if !useRarityRates}
			<!-- Fixed Card Count Mode -->
			<div class="mt-gutter-md space-y-gutter-md">
				<Field label="Commons per pack" id="common-per-pack">
					<Input
						id="common-per-pack"
						type="number"
						bind:value={commonPerPack}
						min="0"
						onchange={validateOptions}
					/>
				</Field>
				<Field label="Rares per pack" id="rare-per-pack">
					<Input
						id="rare-per-pack"
						type="number"
						bind:value={rarePerPack}
						min="0"
						onchange={validateOptions}
					/>
				</Field>
				<Field label="Super Rares per pack" id="super-rare-per-pack">
					<Input
						id="super-rare-per-pack"
						type="number"
						bind:value={superRarePerPack}
						min="0"
						onchange={validateOptions}
					/>
				</Field>
				<Field label="Ultra Rares per pack" id="ultra-rare-per-pack">
					<Input
						id="ultra-rare-per-pack"
						type="number"
						bind:value={ultraRarePerPack}
						min="0"
						onchange={validateOptions}
					/>
				</Field>
				<div>
					<Alert variant={totalPerPack === packSize ? 'info' : 'error'}>
						<span>
							Total: {totalPerPack}
							(must equal pack size of {packSize})
						</span>
					</Alert>
				</div>
			</div>
		{:else}
			<!-- Rarity Rate Mode (Percentage-based) -->
			<div class="mt-gutter-md space-y-gutter-md">
				<Field label="Common rate (%)" id="common-rate">
					<Input
						id="common-rate"
						type="number"
						bind:value={commonRate}
						min="0"
						max="100"
						onchange={validateOptions}
					/>
				</Field>
				<Field label="Rare rate (%)" id="rare-rate">
					<Input
						id="rare-rate"
						type="number"
						bind:value={rareRate}
						min="0"
						max="100"
						onchange={validateOptions}
					/>
				</Field>
				<Field label="Super Rare rate (%)" id="super-rare-rate">
					<Input
						id="super-rare-rate"
						type="number"
						bind:value={superRareRate}
						min="0"
						max="100"
						onchange={validateOptions}
					/>
				</Field>
				<Field label="Ultra Rare rate (%)" id="ultra-rare-rate">
					<Input
						id="ultra-rare-rate"
						type="number"
						bind:value={ultraRareRate}
						min="0"
						max="100"
						onchange={validateOptions}
					/>
				</Field>
				<div>
					<Alert variant={totalPercentage === 100 ? 'info' : 'error'}>
						<span>
							Total: {totalPercentage}% (must equal 100%)
						</span>
					</Alert>
				</div>
			</div>
		{/if}
	</Panel>
{/if}
