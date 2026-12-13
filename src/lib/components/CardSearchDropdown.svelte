<script lang="ts">
	import type { CardSearchCard } from '#lib/api/types.ts';
	import CardDetails from '#lib/components/CardDetails.svelte';

	/**
	 * The card-search results list shared by the cube builder's combobox and the
	 * avatar picker. Every row is thumbnail + name + type, so the list stays
	 * scannable by name; the description never sits inline.
	 *
	 * `combobox` rows are listbox options the parent input points at with
	 * `aria-activedescendant`; `picker` rows are plain buttons. `details` adds the
	 * card-details side panel (cube builder) — the avatar picker leaves it off.
	 */
	interface Props {
		cards: CardSearchCard[];
		/** Element id, reused as the `data-testid` (`builder-results` /
		 *  `card-search-results`). */
		id: string;
		/** The hover/keyboard row (`combobox`), or the picked row (`picker`). */
		activeIndex?: number;
		mode?: 'combobox' | 'picker';
		details?: boolean;
		/** Per-row `data-testid` (`builder-add`); the picker omits it. */
		rowTestId?: string;
		class?: string;
		onselect: (card: CardSearchCard) => void;
	}

	let {
		cards,
		id,
		activeIndex = $bindable(-1),
		mode = 'combobox',
		details = false,
		rowTestId = undefined,
		class: className = '',
		onselect
	}: Props = $props();

	const picker = $derived(mode === 'picker');
	const panelId = $derived(`${id}-details`);

	let listEl: HTMLUListElement | undefined;

	// ↑/↓ walk past the visible window, so keep the active row in view.
	$effect(() => {
		if (details && activeIndex >= 0)
			listEl?.querySelectorAll('li')[activeIndex]?.scrollIntoView({ block: 'nearest' });
	});

	function rowClass(i: number): string {
		if (picker)
			return i === activeIndex
				? 'border-ink bg-primary-container text-on-primary-container'
				: 'border-ink bg-surface-lowest text-on-surface hover:bg-surface-container';
		return i === activeIndex ? 'bg-surface-container' : 'hover:bg-surface-low';
	}

	function trackList(node: HTMLUListElement) {
		listEl = node;
		return () => {
			listEl = undefined;
		};
	}
</script>

{#snippet rowContent(card: CardSearchCard)}
	<img
		src={card.smallImageUrl}
		alt=""
		width="25"
		height="36"
		loading="lazy"
		class="border-ink h-9 w-auto shrink-0 rounded-sm border"
	/>
	<span class="min-w-0 flex-1 truncate">{card.name}</span>
	<span class="text-label-sm max-w-[45%] shrink-0 truncate opacity-70">{card.type}</span>
{/snippet}

<div
	role="presentation"
	class={['@container flex', className]}
	onmouseleave={() => {
		if (details) activeIndex = -1;
	}}
>
	<ul
		{id}
		role={picker ? undefined : 'listbox'}
		data-testid={id}
		{@attach trackList}
		class={picker
			? 'gap-gutter-xs flex min-w-0 flex-1 flex-col overflow-y-auto'
			: 'min-w-0 flex-1 overflow-y-auto'}
	>
		{#each cards as card, i (card.id)}
			{#if picker}
				<li>
					<button
						type="button"
						aria-pressed={i === activeIndex}
						data-testid={rowTestId}
						onclick={() => {
							activeIndex = i;
							onselect(card);
						}}
						class={[
							'rounded-base px-gutter-sm py-gutter-xs font-body text-label-lg ease-state-change gap-gutter-sm flex w-full cursor-pointer items-center border-2 text-left transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none',
							rowClass(i)
						]}
					>
						{@render rowContent(card)}
					</button>
				</li>
			{:else}
				<li
					id={`${id}-option-${i}`}
					role="option"
					aria-selected={i === activeIndex}
					aria-describedby={details && i === activeIndex ? panelId : undefined}
					data-testid={rowTestId}
					onmouseenter={() => (activeIndex = i)}
					onmousedown={(event) => {
						event.preventDefault();
						activeIndex = i;
						onselect(card);
					}}
					class={[
						'px-gutter-sm py-gutter-xs font-body text-body-md gap-gutter-sm flex cursor-pointer items-center',
						rowClass(i)
					]}
				>
					{@render rowContent(card)}
				</li>
			{/if}
		{/each}
	</ul>

	{#if details}
		<aside
			id={panelId}
			class="border-ink hidden w-80 shrink-0 overflow-y-auto border-l-2 @[40rem]:block"
		>
			{#if cards[activeIndex]}
				<CardDetails card={cards[activeIndex]} />
			{/if}
		</aside>
	{/if}
</div>
