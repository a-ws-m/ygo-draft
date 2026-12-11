<script lang="ts">
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Panel from '#lib/ui/Panel.svelte';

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

	// ui/Input's `value` is string-typed; these numeric fields keep their number
	// `bind:value` state, so they reuse the Input recipe instead of the primitive.
	const inputClass =
		'rounded-base border-ink bg-surface-lowest h-10 w-full border-2 px-gutter-md font-body text-body-md text-on-surface focus:ring-2 focus:ring-[var(--primary)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';
	// The mode switch stays a radio group (same `bind:group`/`onchange`), styled as
	// the design's tablist shell. The `sr-only` radio keeps native arrow-key nav.
	const tabClass =
		'rounded-base px-gutter-lg py-gutter-sm font-body text-label-lg inline-flex cursor-pointer items-center border transition-colors duration-100 focus-within:ring-2 focus-within:ring-[var(--primary)] motion-safe:active:translate-x-px motion-safe:active:translate-y-px';
	const tabActive = 'border-ink bg-[var(--primary)] text-on-primary';
	const tabInactive =
		'border-transparent text-on-surface-variant hover:bg-surface-low hover:text-on-surface';
</script>

<!-- Rarity Distribution Option -->
<div class={useRarityDistribution ? 'mb-gutter-md' : ''}>
	<Checkbox
		id="use-rarity-distribution"
		bind:checked={useRarityDistribution}
		onchange={checkForCardsWithoutRarity}
		disabled={extraDeckAtEnd}
		label="Use pack rarity distribution"
	/>
</div>

<!-- Rarity Distribution Settings -->
{#if useRarityDistribution}
	<Panel class="w-full">
		<!-- Distribution Mode Tabs -->
		<div
			class="rounded-card gap-gutter-xs bg-surface-container border-ink p-gutter-xs inline-flex flex-wrap items-center border-2"
		>
			<label class={[tabClass, !useRarityRates ? tabActive : tabInactive]}>
				<input
					type="radio"
					class="sr-only"
					value={false}
					bind:group={useRarityRates}
					onchange={validateOptions}
					name="rarity-mode"
					aria-label="Fixed Card Counts"
				/>
				Fixed Card Counts
			</label>
			<label class={[tabClass, useRarityRates ? tabActive : tabInactive]}>
				<input
					type="radio"
					class="sr-only"
					value={true}
					bind:group={useRarityRates}
					onchange={validateOptions}
					name="rarity-mode"
					aria-label="Rarity Rates"
				/>
				Rarity Rates
			</label>
		</div>

		{#if !useRarityRates}
			<!-- Fixed Card Count Mode -->
			<div class="mt-gutter-md space-y-gutter-md">
				<Field label="Commons per pack" id="common-per-pack">
					<input
						type="number"
						onchange={validateOptions}
						id="common-per-pack"
						bind:value={commonPerPack}
						min="0"
						class={inputClass}
					/>
				</Field>
				<Field label="Rares per pack" id="rare-per-pack">
					<input
						type="number"
						onchange={validateOptions}
						id="rare-per-pack"
						bind:value={rarePerPack}
						min="0"
						class={inputClass}
					/>
				</Field>
				<Field label="Super Rares per pack" id="super-rare-per-pack">
					<input
						type="number"
						onchange={validateOptions}
						id="super-rare-per-pack"
						bind:value={superRarePerPack}
						min="0"
						class={inputClass}
					/>
				</Field>
				<Field label="Ultra Rares per pack" id="ultra-rare-per-pack">
					<input
						type="number"
						onchange={validateOptions}
						id="ultra-rare-per-pack"
						bind:value={ultraRarePerPack}
						min="0"
						class={inputClass}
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
					<input
						type="number"
						onchange={validateOptions}
						id="common-rate"
						bind:value={commonRate}
						min="0"
						max="100"
						class={inputClass}
					/>
				</Field>
				<Field label="Rare rate (%)" id="rare-rate">
					<input
						type="number"
						onchange={validateOptions}
						id="rare-rate"
						bind:value={rareRate}
						min="0"
						max="100"
						class={inputClass}
					/>
				</Field>
				<Field label="Super Rare rate (%)" id="super-rare-rate">
					<input
						type="number"
						onchange={validateOptions}
						id="super-rare-rate"
						bind:value={superRareRate}
						min="0"
						max="100"
						class={inputClass}
					/>
				</Field>
				<Field label="Ultra Rare rate (%)" id="ultra-rare-rate">
					<input
						type="number"
						onchange={validateOptions}
						id="ultra-rare-rate"
						bind:value={ultraRareRate}
						min="0"
						max="100"
						class={inputClass}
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
