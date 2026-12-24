<script lang="ts">
	import Select from '#lib/ui/Select.svelte';

	// The canonical PascalCase rarities `processCubeFile` stores (see
	// `cubeProcessor.ts`): its parser accepts the short forms but always writes
	// these back.
	const RARITIES = ['Common', 'Rare', 'Super Rare', 'Ultra Rare'];

	interface Props {
		/** The card's `custom_rarity`, or null/empty for none. */
		value?: string | null;
		/** Card name, used to build the control's accessible label. */
		name: string;
		/** Chosen rarity, or null for "None". */
		onchange: (rarity: string | null) => void;
		/** Visible label above the control. */
		label?: string;
		'data-testid'?: string;
	}

	let {
		value = null,
		name,
		onchange,
		label = 'Custom Rarity',
		'data-testid': testId
	}: Props = $props();

	const id = $props.id();
</script>

<div class="gap-gutter-xs flex flex-col">
	<label for={id} class="font-body text-label-sm text-on-surface-variant">{label}</label>
	<Select
		{id}
		value={value ?? ''}
		size="sm"
		aria-label={`${label} for ${name}`}
		onchange={(event) => onchange(event.currentTarget.value || null)}
		data-testid={testId}
	>
		<option value="">None</option>
		{#each RARITIES as rarity (rarity)}
			<option value={rarity}>{rarity}</option>
		{/each}
	</Select>
</div>
