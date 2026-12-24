<script lang="ts">
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import Panel from '#lib/ui/Panel.svelte';
	import Tabs from '#lib/ui/Tabs.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { focusRing, stateChange } from '#lib/ui/shared.ts';
	import type { ArchetypeCollationLevel } from '#lib/utils/archetypeCollation.ts';

	// Applies to every draft method, so it lives in the shared options.
	let {
		useArchetypeCollation = $bindable(false),
		archetypeLevel = $bindable<ArchetypeCollationLevel>('standard'),
		disabled = false
	}: {
		useArchetypeCollation?: boolean;
		archetypeLevel?: ArchetypeCollationLevel;
		disabled?: boolean;
	} = $props();

	const mutedClass = 'font-body text-label-sm text-on-surface-variant';

	// Tabs' `value` is a plain string, so only a known level is written back.
	const LEVELS = [
		{ value: 'light', label: 'Light', testid: 'archetype-level-light' },
		{ value: 'standard', label: 'Standard', testid: 'archetype-level-standard' },
		{ value: 'heavy', label: 'Heavy', testid: 'archetype-level-heavy' }
	];
</script>

{#snippet helpTrigger(label: string)}
	<button
		type="button"
		aria-label={label}
		onclick={(e) => {
			// Never forward to an enclosing <label>, should this ever be nested.
			e.preventDefault();
			e.stopPropagation();
		}}
		class={[
			'rounded-base font-body border-ink bg-surface-lowest text-on-surface hover:bg-surface-container text-label-lg inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center border font-semibold',
			focusRing,
			stateChange
		]}
	>
		?
	</button>
{/snippet}

<div class={useArchetypeCollation ? 'mb-gutter-md' : ''}>
	<div class="flex items-center">
		<Checkbox
			id="use-archetype-collation"
			data-testid="use-archetype-collation"
			bind:checked={useArchetypeCollation}
			{disabled}
			label="Archetype focus"
		/>
		<div class="ml-gutter-sm relative">
			<Tooltip>
				{@render helpTrigger('Archetype focus information')}
				<div class="tooltip-content hidden">
					<div class="gap-gutter-sm flex flex-col">
						<h4 class="font-body text-title-md text-on-surface">Archetype focus</h4>
						<p class={mutedClass}>
							Archetype focus preserves the cube’s mix of archetype and generic cards as closely as
							possible. Each featured archetype gets enough cards to build around, so a player who
							commits early is less likely to be starved. Featured archetypes vary between drafts,
							with at least two when the pool can support them. Light shows more archetypes with
							fewer cards each; Standard balances breadth and depth; Heavy shows fewer archetypes
							with more cards each. Distinct cards come first, and dominant archetypes stay as
							prominent as they are in the cube.
						</p>
					</div>
				</div>
			</Tooltip>
		</div>
	</div>
</div>

{#if useArchetypeCollation}
	<Panel class="w-full">
		<Tabs
			value={archetypeLevel}
			label="Archetype focus strength"
			items={LEVELS}
			data-testid="archetype-level"
			onchange={(event: Event) => {
				const value = (event.target as HTMLInputElement).value;
				if (value === 'light' || value === 'standard' || value === 'heavy') archetypeLevel = value;
			}}
		/>
	</Panel>
{/if}
