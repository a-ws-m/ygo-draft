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
	import {
		ApiError,
		DuplicateCubeError,
		NotVerifiedError,
		createCube,
		patchCube
	} from '#lib/api/index.ts';
	import type { CubeInput, CubeVisibility } from '#lib/api/types.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import Button from '#lib/ui/Button.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Textarea from '#lib/ui/Textarea.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import FileInput from '#lib/ui/FileInput.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Pill from '#lib/ui/Pill.svelte';
	import { focusRing } from '#lib/ui/shared.ts';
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

	// Snapshot the initial props into editable state (the form owns them from here;
	// callers mount a fresh CubeForm per cube, so props never need to re-sync).
	let cubeName = $state(untrack(() => name));
	let cubeDescription = $state(untrack(() => description));
	let cubeVisibility = $state<CubeVisibility>(untrack(() => visibility));
	let cardList = $state<CubeInput[]>(untrack(() => cards));

	let uploading = $state(false);
	let saving = $state(false);
	let errorMessage = $state<string | null>(null);
	let duplicate = $state<{ id: string; name: string } | null>(null);
	let savedId = $state<string | null>(null);

	// Publishing needs a permanent, email-verified account (mirrors the server's
	// `canPublish`). Unverified visitors see why instead of a failing request.
	type SessionUser = { isAnonymous?: boolean; emailVerified?: boolean };
	const sessionUser = $derived(authStore.session?.user as SessionUser | undefined);
	const canPublish = $derived(
		!!sessionUser && !sessionUser.isAnonymous && !!sessionUser.emailVerified
	);

	const cardCount = $derived(cardList.length);
	// Cheap live summary: custom rarities present in the list (Master Duel
	// rarities live in apiData and are not part of the wire card list).
	const rarityCounts = $derived.by(() => {
		const counts: Record<string, number> = {};
		for (const card of cardList)
			if (card.custom_rarity) counts[card.custom_rarity] = (counts[card.custom_rarity] ?? 0) + 1;
		return Object.entries(counts);
	});

	const linkClass = [
		focusRing,
		'text-[var(--primary)] hover:text-primary-container rounded-sm font-semibold underline underline-offset-2'
	].join(' ');

	// Reuse the one existing parsing path — never a second CSV parser.
	async function handleFile(event: Event) {
		const file = (event.target as HTMLInputElement).files?.[0];
		if (!file) return;
		uploading = true;
		errorMessage = null;
		try {
			const { processCubeFile } = await import('#lib/utils/cubeProcessor.ts');
			cardList = processedToCubeInput(await processCubeFile(file));
		} catch (e) {
			errorMessage = e instanceof Error ? e.message : 'Could not read that cube file.';
		} finally {
			uploading = false;
		}
	}

	async function submit(allowDuplicate = false) {
		if (saving || !canPublish) return;
		errorMessage = null;
		duplicate = null;
		savedId = null;

		const payload = {
			name: cubeName.trim(),
			description: cubeDescription.trim(),
			visibility: cubeVisibility,
			cards: cardList,
			allowDuplicate
		};
		if (!payload.name || cardList.length === 0) {
			errorMessage = 'Give the cube a name and load at least one card.';
			return;
		}

		saving = true;
		try {
			const id = cubeId ? (await patchCube(cubeId, payload)).id : await createCube(payload);
			savedId = id;
			onSaved?.(id);
		} catch (e) {
			if (e instanceof DuplicateCubeError) duplicate = e.existingCube;
			else if (e instanceof NotVerifiedError)
				errorMessage = 'Verify your email address to publish cubes to the public library.';
			else if (e instanceof ApiError && e.status === 429)
				errorMessage =
					"You've hit your publish limit. Try again later, or delete one of your published cubes.";
			else if (e instanceof ApiError) errorMessage = e.message;
			else errorMessage = 'Something went wrong. Please try again.';
		} finally {
			saving = false;
		}
	}
</script>

<div class="gap-gutter-md flex flex-col" data-testid="cube-form">
	{#if !authStore.loading && !canPublish}
		<Alert variant="info" data-testid="cube-form-not-verified">
			{sessionUser?.isAnonymous
				? 'Sign in with a free account to publish cubes to the public library.'
				: 'Verify your email address to publish cubes to the public library.'}
		</Alert>
	{/if}

	<Field label="Cube name" id="cube-form-name" required>
		<Input
			id="cube-form-name"
			bind:value={cubeName}
			maxlength={80}
			placeholder="e.g. Goat Format Cube"
			data-testid="cube-form-name"
		/>
	</Field>

	<Field
		label="Description"
		id="cube-form-description"
		hint="Optional — a sentence about what makes this cube special."
	>
		<Textarea
			id="cube-form-description"
			bind:value={cubeDescription}
			maxlength={2000}
			placeholder="A short description of the cube."
			data-testid="cube-form-description"
		/>
	</Field>

	<Field label="Visibility" id="cube-form-visibility">
		<Select
			id="cube-form-visibility"
			bind:value={cubeVisibility}
			data-testid="cube-form-visibility"
		>
			<option value="public">Public — listed in the library</option>
			<option value="unlisted">Unlisted — only people with the link</option>
		</Select>
	</Field>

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
	</div>

	{#if errorMessage}
		<Alert variant="error" data-testid="cube-form-error">{errorMessage}</Alert>
	{/if}

	{#if duplicate}
		<Alert
			variant="warning"
			title="An identical cube already exists"
			data-testid="cube-duplicate-warning"
		>
			<p class="mb-gutter-sm">
				An identical cube already exists: <a
					href="/cubes/{duplicate.id}"
					class={linkClass}
					data-testid="cube-duplicate-link">{duplicate.name}</a
				>
			</p>
			<Button
				variant="warning"
				size="sm"
				loading={saving}
				onclick={() => submit(true)}
				data-testid="cube-publish-anyway"
			>
				Publish anyway
			</Button>
		</Alert>
	{/if}

	{#if savedId}
		<Alert variant="success" data-testid="cube-form-saved">
			Saved. <a href="/cubes/{savedId}" class={linkClass}>View the cube</a>
		</Alert>
	{/if}

	<div class="gap-gutter-sm flex flex-wrap items-center justify-end">
		{#if onDelete}
			<Button
				variant="danger"
				size="sm"
				icon="trash"
				class="mr-auto"
				onclick={onDelete}
				data-testid="cube-delete"
			>
				Delete
			</Button>
		{/if}
		{#if onCancel}
			<Button variant="ghost" onclick={onCancel}>Cancel</Button>
		{/if}
		<Button
			variant="primary"
			loading={saving}
			disabled={!canPublish || cardCount === 0}
			onclick={() => submit(false)}
			data-testid="cube-form-submit"
		>
			{cubeId ? 'Save changes' : 'Publish cube'}
		</Button>
	</div>
</div>
