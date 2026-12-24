<script module lang="ts">
	/** The wire card shape publish expects (structurally a `CubeInput`). */
	type CubeInputLite = {
		card_id: number;
		index: number;
		custom_rarity: string | null;
		bundle_parent_index?: number | null;
		is_free?: boolean;
	};

	/**
	 * Flatten a working set into the wire card list publish expects, one entry per
	 * copy with a unique index. Pool rows come first, then one attached set per
	 * parent copy, then the free rows.
	 */
	export function processedToCubeInput(cards: any[]): CubeInputLite[] {
		const out: CubeInputLite[] = [];
		const cardIdByIndex = new Map<number, number>();
		for (const card of cards) {
			if (typeof card?.index === 'number') cardIdByIndex.set(card.index, card.id ?? card.card_id);
		}

		// Collapse rows by role so both builder entries (already grouped) and
		// hydrated public-cube rows (one per copy) expand the same way.
		type Group = {
			card_id: number;
			parent_card_id: number | null;
			is_free: boolean;
			quantity: number;
			custom_rarity: string | null;
			/** Row-based input (public-cube rows) counts rows, not copies per parent. */
			row_based: boolean;
		};
		const groups = new Map<string, Group>();
		for (const card of cards) {
			const cardId = card.id ?? card.card_id;
			if (cardId == null) continue;
			const free = card.is_free === true || card.isFree === true;
			const parentId =
				card.parent_card_id ??
				(card.bundle_parent_index != null
					? (cardIdByIndex.get(card.bundle_parent_index) ?? null)
					: null);
			// Attached rows carry no rarity (see `cardControls` in CubeBuilder).
			const rarity = parentId != null ? null : (card.custom_rarity ?? null);
			const key = `${cardId}:${parentId ?? ''}:${free ? 'free' : ''}:${rarity ?? ''}`;
			const rowBased = card.parent_card_id == null && card.bundle_parent_index != null;
			const quantity = rowBased
				? 1
				: Number.isInteger(card?.quantity) && card.quantity > 0
					? card.quantity
					: 1;
			const existing = groups.get(key);
			if (existing) existing.quantity += quantity;
			else
				groups.set(key, {
					card_id: cardId,
					parent_card_id: parentId,
					is_free: free,
					quantity,
					custom_rarity: rarity,
					row_based: rowBased
				});
		}

		const all = [...groups.values()];
		const parentCopies = new Map<number, number>();
		for (const group of all) {
			if (group.parent_card_id != null || group.is_free) continue;
			parentCopies.set(group.card_id, (parentCopies.get(group.card_id) ?? 0) + group.quantity);
		}
		for (const group of all) {
			if (group.parent_card_id == null || !group.row_based) continue;
			const copies = parentCopies.get(group.parent_card_id) ?? 1;
			group.quantity = Math.max(1, Math.round(group.quantity / copies));
		}
		const pool = all.filter((g) => g.parent_card_id == null && !g.is_free);
		const attached = new Map<number, Group[]>();
		for (const group of all) {
			if (group.parent_card_id == null || group.is_free) continue;
			const list = attached.get(group.parent_card_id) ?? [];
			list.push(group);
			attached.set(group.parent_card_id, list);
		}

		const parentIndexes = new Map<number, number[]>();
		for (const group of pool) {
			const indexes = parentIndexes.get(group.card_id) ?? [];
			for (let i = 0; i < group.quantity; i++) {
				indexes.push(out.length);
				out.push({
					card_id: group.card_id,
					index: out.length,
					custom_rarity: group.custom_rarity
				});
			}
			parentIndexes.set(group.card_id, indexes);
		}

		for (const [cardId, children] of attached) {
			for (const parentIndex of parentIndexes.get(cardId) ?? []) {
				for (const child of children) {
					for (let i = 0; i < child.quantity; i++)
						out.push({
							card_id: child.card_id,
							index: out.length,
							custom_rarity: child.custom_rarity,
							bundle_parent_index: parentIndex
						});
				}
			}
		}

		for (const group of all) {
			if (!group.is_free) continue;
			for (let i = 0; i < group.quantity; i++)
				out.push({
					card_id: group.card_id,
					index: out.length,
					custom_rarity: group.custom_rarity,
					is_free: true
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

	const cardCount = $derived(
		cardList.filter((card) => !card.is_free && card.bundle_parent_index == null).length
	);
	// Cheap live summary: custom rarities present in the list (Master Duel
	// rarities live in apiData and are not part of the wire card list).
	const rarityCounts = $derived.by(() => {
		const counts: Record<string, number> = {};
		for (const card of cardList)
			if (!card.is_free && card.bundle_parent_index == null && card.custom_rarity)
				counts[card.custom_rarity] = (counts[card.custom_rarity] ?? 0) + 1;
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
