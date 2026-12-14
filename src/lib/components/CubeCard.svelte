<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PublicCubeRow } from '#lib/api/types.ts';
	import Card from '#lib/ui/Card.svelte';
	import Pill from '#lib/ui/Pill.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { focusRing, stateChange } from '#lib/ui/shared.ts';

	interface Props {
		cube: PublicCubeRow;
		/** Current favourite state (signed-in users). */
		favourited?: boolean;
		/** When set, the star toggle renders; omit it for visitors who cannot favourite. */
		onToggleFavourite?: (id: string) => void;
		/** When set, an Edit button renders (the viewer authored this cube). */
		onEdit?: (id: string) => void;
	}

	let {
		cube,
		favourited = false,
		onToggleFavourite = undefined,
		onEdit = undefined
	}: Props = $props();

	const author = $derived(cube.author_name ?? 'Unknown author');
	// Fixed ISO date: deterministic across SSR + hydration (no locale/ICU drift).
	const created = $derived(new Date(cube.created_at * 1000).toISOString().slice(0, 10));

	// The card's primary action — one click straight into a draft. An anchor (not
	// a button) so it is crawlable, and `relative z-10` lifts it above the
	// stretched link that makes the rest of the card open the detail page.
	const draftCta = [
		'rounded-base border-ink bg-[var(--primary)] text-on-primary hover:bg-primary-container font-body relative z-10 mt-gutter-sm inline-flex h-8 w-full shrink-0 items-center justify-center gap-gutter-xs border-2 px-gutter-sm text-label-sm font-semibold whitespace-nowrap select-none shadow-ink-sm',
		stateChange,
		focusRing
	].join(' ');
</script>

<Card
	variant="interactive"
	class="gap-gutter-sm relative flex h-full flex-col"
	data-testid="cube-card"
	data-cube-id={cube.id}
>
	<div class="gap-gutter-sm flex items-start justify-between">
		<h2 class="font-display text-title-lg text-on-surface min-w-0">
			<!-- Stretched link: the whole card is clickable, but the anchor text
			     (the cube name) is what crawlers index. -->
			<a
				href={resolve('/cubes/[id]', { id: cube.id })}
				class="rounded-sm after:absolute after:inset-0 after:content-[''] hover:text-[var(--primary)] {focusRing}"
				data-testid="cube-link"
			>
				{cube.name}
			</a>
		</h2>
		{#if onEdit || onToggleFavourite}
			<div class="gap-gutter-xs relative z-10 flex shrink-0 items-center">
				{#if onEdit}
					<Button
						variant="secondary"
						size="sm"
						onclick={() => onEdit(cube.id)}
						data-testid="cube-edit"
						data-cube-id={cube.id}
					>
						Edit
					</Button>
				{/if}
				{#if onToggleFavourite}
					<button
						type="button"
						class="rounded-base border-outline-variant text-on-surface-variant inline-flex h-8 w-8 shrink-0 items-center justify-center border hover:text-[var(--primary)] {stateChange} {focusRing}"
						aria-pressed={favourited}
						aria-label={favourited
							? `Remove ${cube.name} from favourites`
							: `Add ${cube.name} to favourites`}
						data-testid="cube-favourite"
						data-cube-id={cube.id}
						onclick={() => onToggleFavourite(cube.id)}
					>
						<Icon name="star" size="1em" class={favourited ? 'fill-current' : ''} />
					</button>
				{/if}
			</div>
		{/if}
	</div>

	<p class="font-body text-label-lg text-on-surface-variant">{author}</p>

	<p class="font-body text-body-md text-on-surface-variant line-clamp-2 flex-1">
		{cube.description}
	</p>

	<div class="gap-gutter-xs mt-gutter-sm flex flex-wrap">
		<Pill variant="muted">{cube.card_count ?? 0} cards</Pill>
		<Pill variant="muted">{cube.upvotes} upvotes</Pill>
		<Pill variant="muted">{cube.uses} drafts</Pill>
		<Pill variant="muted">{created}</Pill>
	</div>

	<a href={resolve(`/?cube=${cube.id}`)} class={draftCta} data-testid="cube-draft-this">
		<Icon name="play-circle" size="1em" />
		Draft this cube
	</a>
</Card>
