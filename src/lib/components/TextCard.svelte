<script lang="ts">
	import CardDetails from '#lib/components/CardDetails.svelte';
	import { bundleSize, type AttachedCard } from '#lib/components/BundlePreview.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import type { Snippet } from 'svelte';

	// Props using $props rune
	const {
		card,
		showDescription = false,
		clickable = false,
		onSelect = () => {},
		isSelected = false,
		enableMultiSelect = false,
		disableSelect = false,
		// Opt-in per-card controls (the builder's quantity editor), rendered in a
		// row under the header. Passing nothing renders exactly as before.
		actions = undefined
	}: {
		card: {
			name: string;
			type: string;
			apiData: {
				type: string;
				desc: string;
				atk?: number;
				def?: number;
				level?: number;
				race: string;
				attribute?: string;
				archetype?: string;
			};
			quantity?: number;
			isFree?: boolean;
			bundle_parent_index?: number | null;
			bundle?: AttachedCard[];
		};
		showDescription?: boolean;
		clickable?: boolean;
		onSelect?: () => void;
		isSelected?: boolean;
		enableMultiSelect?: boolean;
		disableSelect?: boolean;
		actions?: Snippet<[{ card: any }]>;
	} = $props();

	// Left-accent colour by card type (spell teal / monster amber / trap terracotta).
	function getTypeAccent(type: string) {
		if (type.toLowerCase().includes('spell')) return 'border-l-tertiary';
		if (type.toLowerCase().includes('monster')) return 'border-l-secondary-container';
		if (type.toLowerCase().includes('trap')) return 'border-l-[var(--primary)]';
		return 'border-l-outline-variant';
	}

	// Derived values
	const cardTypeAccent = $derived(getTypeAccent(card.type));
</script>

<div
	class={[
		`rounded-card shadow-ink-sm bg-surface-lowest ease-surface-enter group grid ${
			actions ? 'grid-rows-[auto_auto_0fr]' : 'grid-rows-[auto_0fr]'
		} overflow-hidden border-2 motion-safe:transition-[grid-template-rows] motion-safe:duration-200 ${
			actions
				? 'has-[input:checked]:grid-rows-[auto_auto_1fr]'
				: 'has-[input:checked]:grid-rows-[auto_1fr]'
		}`,
		isSelected
			? 'shadow-ink-lg border-[var(--primary)] ring-2 ring-[var(--primary)] ring-offset-2 ring-offset-[var(--surface-lowest)] motion-safe:-translate-y-0.5'
			: 'border-ink',
		isSelected ? 'border-l-[var(--primary)]' : cardTypeAccent,
		disableSelect && clickable ? 'opacity-50' : ''
	]}
	data-expanded={showDescription ? 'true' : undefined}
>
	<label
		class="rounded-card relative col-start-1 row-start-1 block cursor-pointer has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-[var(--primary)] has-[input:focus-visible]:ring-inset"
	>
		<input
			type="checkbox"
			checked={showDescription}
			class="sr-only"
			aria-label={`Toggle details for ${card.name}`}
		/>
		<div class="gap-gutter-sm px-gutter-md py-gutter-sm flex items-center justify-between">
			<div class="gap-gutter-sm flex items-center">
				<p class="font-body text-body-md text-on-surface font-medium">{card.name}</p>
				{#if card.quantity && card.quantity > 1}
					<Badge variant="outline" size="sm">x{card.quantity}</Badge>
				{/if}
				{#if card.isFree}<Badge variant="success" size="sm">Free</Badge>{/if}
				{#if card.bundle?.length}
					<Badge variant="outline" size="sm">Bundle ×{bundleSize(card.bundle)}</Badge>
				{/if}
				{#if card.bundle_parent_index != null}
					<Badge variant="outline" size="sm">Attached</Badge>
				{/if}
				{#if enableMultiSelect && !disableSelect && isSelected}
					<Badge variant="primary" size="sm">
						<Icon name="check" size="1em" />
					</Badge>
				{/if}
			</div>
			<span
				class="text-on-surface-variant ease-surface-enter flex-shrink-0 group-has-[input:checked]:rotate-180 motion-safe:transition-transform motion-safe:duration-200"
			>
				<Icon name="arrow-down" size="16" />
			</span>
		</div>
	</label>
	{#if actions}
		<div class="px-gutter-md pb-gutter-sm col-start-1 row-start-2">
			{@render actions({ card })}
		</div>
	{/if}
	<div class={`col-start-1 ${actions ? 'row-start-3' : 'row-start-2'} min-h-0 overflow-hidden`}>
		<div class="px-gutter-md pb-gutter-md">
			<CardDetails
				{card}
				compact={true}
				showBundle={!actions}
				{clickable}
				{onSelect}
				{isSelected}
			/>
		</div>
	</div>
</div>
