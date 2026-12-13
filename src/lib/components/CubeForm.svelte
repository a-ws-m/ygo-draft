<script module lang="ts">
	/** The wire card shape publish expects (structurally a `CubeInput`). */
	type CubeInputLite = { card_id: number; index: number; custom_rarity: string | null };

	/**
	 * Flatten a processed cube (from `processCubeFile`: `{ id, quantity, custom_rarity }`)
	 * into the wire card list publish expects, one entry per copy with a unique index.
	 */
	export function processedToCubeInput(cards: any[]): CubeInputLite[] {
		const out: CubeInputLite[] = [];
		for (const card of cards) {
			const quantity = Number.isInteger(card?.quantity) && card.quantity > 0 ? card.quantity : 1;
			for (let i = 0; i < quantity; i++)
				out.push({
					card_id: card.id,
					index: out.length,
					custom_rarity: card.custom_rarity ?? null
				});
		}
		return out;
	}
</script>

<script lang="ts">
	import type { CubeInput, CubeVisibility } from '#lib/api/types.ts';
	import CubePublishForm from '#lib/components/CubePublishForm.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import FileInput from '#lib/ui/FileInput.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Pill from '#lib/ui/Pill.svelte';
	import Field from '#lib/ui/Field.svelte';
	import { untrack } from 'svelte';

	interface Props {
		/** Present when editing an existing cube (PATCH); absent when publishing a new one. */
		cubeId?: string;
		name?: string;
		description?: string;
		visibility?: CubeVisibility;
		/** Prefilled card list (from an edit load or a library import). */
		cards?: CubeInput[];
		onSaved?: (id: string) => void;
		onCancel?: () => void;
		/** Rendered as a "Delete" action when provided (edit only). */
		onDelete?: () => void;
	}

	let {
		cubeId = undefined,
		name = '',
		description = '',
		visibility = 'public',
		cards = [],
		onSaved = undefined,
		onCancel = undefined,
		onDelete = undefined
	}: Props = $props();

	// CubeForm owns only the card list; the publish fields + API-error handling
	// live in the shared `CubePublishForm`.
	let cardList = $state<CubeInput[]>(untrack(() => cards));

	let uploading = $state(false);
	let fileError = $state<string | null>(null);

	const cardCount = $derived(cardList.length);
	// Cheap live summary: custom rarities present in the list (Master Duel
	// rarities live in apiData and are not part of the wire card list).
	const rarityCounts = $derived.by(() => {
		const counts: Record<string, number> = {};
		for (const card of cardList)
			if (card.custom_rarity) counts[card.custom_rarity] = (counts[card.custom_rarity] ?? 0) + 1;
		return Object.entries(counts);
	});

	// Reuse the one existing parsing path — never a second CSV parser.
	async function handleFile(event: Event) {
		const file = (event.target as HTMLInputElement).files?.[0];
		if (!file) return;
		uploading = true;
		fileError = null;
		try {
			const { processCubeFile } = await import('#lib/utils/cubeProcessor.ts');
			cardList = processedToCubeInput(await processCubeFile(file));
		} catch (e) {
			fileError = e instanceof Error ? e.message : 'Could not read that cube file.';
		} finally {
			uploading = false;
		}
	}
</script>

<div class="gap-gutter-md flex flex-col" data-testid="cube-form">
	<CubePublishForm
		{cubeId}
		{name}
		{description}
		{visibility}
		cards={cardList}
		{onSaved}
		{onCancel}
		{onDelete}
	>
		{#snippet cardSection()}
			<div class="gap-gutter-sm flex flex-col">
				<Field
					label="Card list"
					id="cube-form-file"
					hint="Upload a YGOProdeck cube CSV — it replaces the current card list."
				>
					<FileInput
						id="cube-form-file"
						accept=".csv"
						onchange={handleFile}
						disabled={uploading}
						data-testid="cube-form-file"
					/>
				</Field>

				{#if uploading}
					<Loading label="Reading the cube file…" />
				{/if}

				<div class="gap-gutter-xs flex flex-wrap items-center">
					<Pill variant="muted">{cardCount} {cardCount === 1 ? 'card' : 'cards'}</Pill>
					{#each rarityCounts as [rarity, count] (rarity)}
						<Pill variant="muted">{rarity}: {count}</Pill>
					{/each}
					{#if cardCount > 0}
						<Button variant="ghost" size="sm" onclick={() => (cardList = [])}>Clear cards</Button>
					{/if}
				</div>

				{#if fileError}
					<Alert variant="error" data-testid="cube-form-file-error">{fileError}</Alert>
				{/if}
			</div>
		{/snippet}
	</CubePublishForm>
</div>
