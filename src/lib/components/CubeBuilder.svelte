<script lang="ts">
	import { browser } from '$app/env';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		ApiError,
		deleteCube,
		getCards,
		getCube,
		listCubes,
		searchCards
	} from '#lib/api/index.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import type {
		CardRow,
		CardSearchResult,
		CubeInput,
		CubeVisibility,
		PublicCubeRow
	} from '#lib/api/types.ts';
	import { formatCardsFromDatabase } from '#lib/services/cardService.ts';
	import CardChart from '#lib/components/CardChart.svelte';
	import CardList from '#lib/components/CardList.svelte';
	import RaritySelect from '#lib/components/RaritySelect.svelte';
	import CubePublishForm from '#lib/components/CubePublishForm.svelte';
	import UnsavedChangesModal from '#lib/components/UnsavedChangesModal.svelte';
	import { processedToCubeInput } from '#lib/components/CubeForm.svelte';
	import { createUnsavedGuard } from '#lib/utils/unsaved-guard.svelte.ts';
	import Card from '#lib/ui/Card.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Input from '#lib/ui/Input.svelte';
	import FileInput from '#lib/ui/FileInput.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import { focusRing } from '#lib/ui/shared.ts';

	/**
	 * The working set: one row per card id.
	 *  - `quantity` is how many copies the cube holds (publish expands it to one
	 *    wire row per copy, and the draft handover sends one entry per copy).
	 *  - `custom_rarity` is the optional per-card rarity (CSV's 5th column).
	 *
	 * Add/dedupe rule: a card id appears **at most once**. Search-add on a card
	 * already present bumps its quantity (a deliberate second copy), it never
	 * creates a second row. Imports merge the same way — an existing row keeps the
	 * higher quantity and its non-null rarity, so re-importing a file never
	 * doubles the cube.
	 */
	type Entry = { card_id: number; quantity: number; custom_rarity: string | null };

	// A quiet inline link that carries the app's shared focus + hover states.
	const linkClass = [
		focusRing,
		'text-[var(--primary)] hover:text-primary-container rounded-sm font-semibold underline underline-offset-2'
	].join(' ');

	let entries = $state<Entry[]>([]);
	let name = $state('');
	let description = $state('');
	let visibility = $state<CubeVisibility>('public');

	// ── Card bodies (hydration) ───────────────────────────────────────────────
	// The working set carries ids only; bodies are fetched once and cached by id,
	// then formatted through the shared formatter the rest of the app uses.
	let cardRows = $state<Map<number, CardRow>>(new Map());

	const uniqueIds = $derived([...new Set(entries.map((e) => e.card_id))]);

	$effect(() => {
		const missing = uniqueIds.filter((id) => !cardRows.has(id));
		if (missing.length === 0) return;
		let cancelled = false;
		getCards(missing)
			.then((rows) => {
				if (cancelled || rows.length === 0) return;
				const next = new Map(cardRows);
				for (const row of rows) next.set(row.id, row);
				cardRows = next;
			})
			.catch(() => {
				/* unhydrated rows show their bare id */
			});
		return () => {
			cancelled = true;
		};
	});

	const formatted = $derived.by(() =>
		formatCardsFromDatabase(
			entries.flatMap((entry) => {
				const row = cardRows.get(entry.card_id);
				return row
					? [{ ...row, quantity: entry.quantity, custom_rarity: entry.custom_rarity }]
					: [];
			})
		)
	);

	const totalCount = $derived(entries.reduce((sum, entry) => sum + entry.quantity, 0));
	// The wire shape publish/save expects (one row per copy, unique index).
	const cubeInput = $derived(
		processedToCubeInput(
			entries.map((e) => ({ id: e.card_id, quantity: e.quantity, custom_rarity: e.custom_rarity }))
		)
	);

	// ── Working-set mutations ─────────────────────────────────────────────────
	function addCard(cardId: number) {
		const existing = entries.find((entry) => entry.card_id === cardId);
		entries = existing
			? entries.map((entry) =>
					entry.card_id === cardId ? { ...entry, quantity: entry.quantity + 1 } : entry
				)
			: [...entries, { card_id: cardId, quantity: 1, custom_rarity: null }];
	}

	function removeCard(cardId: number) {
		entries = entries.filter((entry) => entry.card_id !== cardId);
	}

	/** Raise/lower one card's copy count. Never below 1 — the ✕ removes it. */
	function changeQuantity(cardId: number, delta: number) {
		entries = entries.map((entry) =>
			entry.card_id === cardId ? { ...entry, quantity: Math.max(1, entry.quantity + delta) } : entry
		);
	}

	/** Set (or clear, for null) one card's `custom_rarity` — the CSV's fifth column. */
	function setRarity(cardId: number, rarity: string | null) {
		entries = entries.map((entry) =>
			entry.card_id === cardId ? { ...entry, custom_rarity: rarity } : entry
		);
	}

	// Destructive and unrecoverable, so the button opens a confirm modal first.
	let clearOpen = $state(false);

	function clearAll() {
		entries = [];
		clearOpen = false;
	}

	/** Additive merge — see the `Entry` doc comment for the exact rule. */
	function importEntries(incoming: Entry[]) {
		const byId = new Map(entries.map((entry) => [entry.card_id, { ...entry }]));
		for (const add of incoming) {
			const existing = byId.get(add.card_id);
			byId.set(
				add.card_id,
				existing
					? {
							...existing,
							quantity: Math.max(existing.quantity, add.quantity),
							custom_rarity: existing.custom_rarity ?? add.custom_rarity
						}
					: { ...add }
			);
		}
		entries = [...byId.values()];
	}

	/** One wire row per copy → one working-set row per id. */
	function entriesFromCubeCards(cards: CubeInput[]): Entry[] {
		const byId = new Map<number, Entry>();
		for (const card of cards) {
			const existing = byId.get(card.card_id);
			if (existing) existing.quantity += 1;
			else
				byId.set(card.card_id, {
					card_id: card.card_id,
					quantity: 1,
					custom_rarity: card.custom_rarity ?? null
				});
		}
		return [...byId.values()];
	}

	// ── Autocomplete (GET /api/cards/search) ──────────────────────────────────
	let query = $state('');
	let results = $state<CardSearchResult[]>([]);
	let searching = $state(false);
	let open = $state(false);
	let activeIndex = $state(-1);
	let searchError = $state<string | null>(null);

	let debounce: ReturnType<typeof setTimeout> | undefined;
	let searchToken = 0;

	function onSearchInput() {
		clearTimeout(debounce);
		const q = query.trim();
		if (q.length < 2) {
			results = [];
			open = false;
			activeIndex = -1;
			return;
		}
		debounce = setTimeout(() => runSearch(q), 200);
	}

	async function runSearch(q: string) {
		const token = ++searchToken;
		searching = true;
		searchError = null;
		try {
			const found = await searchCards(q);
			if (token !== searchToken) return; // a newer query already won
			results = found;
			open = true;
			activeIndex = -1;
		} catch {
			if (token !== searchToken) return;
			searchError = 'Card search is unavailable right now.';
			results = [];
			open = false;
		} finally {
			if (token === searchToken) searching = false;
		}
	}

	function addResult(result: CardSearchResult) {
		addCard(result.id);
		query = '';
		results = [];
		open = false;
		activeIndex = -1;
	}

	function onSearchKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			if (!open && results.length) open = true;
			activeIndex = Math.min(activeIndex + 1, results.length - 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			activeIndex = Math.max(activeIndex - 1, -1);
		} else if (event.key === 'Enter') {
			if (open && activeIndex >= 0 && results[activeIndex]) {
				event.preventDefault();
				addResult(results[activeIndex]);
			}
		} else if (event.key === 'Escape') {
			open = false;
			activeIndex = -1;
		}
	}

	function onSearchFocusOut(event: FocusEvent) {
		const container = event.currentTarget as HTMLElement;
		const next = event.relatedTarget as Node | null;
		if (next && container.contains(next)) return;
		open = false;
		activeIndex = -1;
	}

	// Announced to assistive tech while typing (the listbox itself is described
	// by aria-activedescendant).
	const liveMessage = $derived(
		searching
			? 'Searching for cards…'
			: open
				? results.length === 0
					? `No cards match ${query}`
					: `${results.length} ${results.length === 1 ? 'card' : 'cards'} found`
				: ''
	);

	// ── Additive imports (CSV via processCubeFile, YDK parsed inline) ─────────
	let importing = $state(false);
	let importError = $state<string | null>(null);

	async function onImportFile(event: Event) {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		importing = true;
		importError = null;
		try {
			const incoming = file.name.toLowerCase().endsWith('.ydk')
				? await parseYdkFile(file)
				: await parseCsvFile(file);
			if (incoming.length === 0) importError = 'No cards found in that file.';
			else importEntries(incoming);
		} catch (e) {
			importError = e instanceof Error ? e.message : 'Could not read that file.';
		} finally {
			importing = false;
			input.value = '';
		}
	}

	async function parseCsvFile(file: File): Promise<Entry[]> {
		const { processCubeFile } = await import('#lib/utils/cubeProcessor.ts');
		const processed = await processCubeFile(file);
		return processed.map((card) => ({
			card_id: card.id,
			quantity: Number.isInteger(card.quantity) && card.quantity > 0 ? card.quantity : 1,
			custom_rarity: card.custom_rarity ?? null
		}));
	}

	// A .ydk is a flat list of card ids under #main/#extra/#side headers; a
	// repeated id is a second copy. The format carries no rarity.
	async function parseYdkFile(file: File): Promise<Entry[]> {
		const text = await file.text();
		const counts = new Map<number, number>();
		for (const line of text.split(/\r?\n/)) {
			const id = Number(line.trim());
			if (Number.isInteger(id) && id > 0) counts.set(id, (counts.get(id) ?? 0) + 1);
		}
		return [...counts].map(([card_id, quantity]) => ({ card_id, quantity, custom_rarity: null }));
	}

	// ── Fork from the public library ──────────────────────────────────────────
	let forkOpen = $state(false);
	let forkQuery = $state('');
	let forkResults = $state<PublicCubeRow[]>([]);
	let forkLoading = $state(false);
	let forkError = $state<string | null>(null);
	let forkDebounce: ReturnType<typeof setTimeout> | undefined;

	async function loadForkResults(q: string) {
		forkLoading = true;
		forkError = null;
		try {
			forkResults = await listCubes(q.trim() ? { q: q.trim() } : {});
		} catch (e) {
			forkError = e instanceof ApiError ? e.message : 'Could not load cubes.';
			forkResults = [];
		} finally {
			forkLoading = false;
		}
	}

	function openFork() {
		forkOpen = true;
		forkQuery = '';
		loadForkResults('');
	}

	function onForkSearch() {
		clearTimeout(forkDebounce);
		forkDebounce = setTimeout(() => loadForkResults(forkQuery), 300);
	}

	// A fork replaces the working set — it is a starting point, not an import.
	async function forkChoose(id: string) {
		forkLoading = true;
		forkError = null;
		try {
			const cube = await getCube(id);
			entries = entriesFromCubeCards(cube.cards);
			forkOpen = false;
		} catch (e) {
			forkError = e instanceof ApiError ? e.message : 'Could not load that cube.';
		} finally {
			forkLoading = false;
		}
	}

	// ── Edit mode (?edit=<id>) ────────────────────────────────────────────────
	// The route is `prerender = false`, so `url.searchParams` is available during
	// SSR too — reading it directly (not behind a `browser` guard) keeps the SSR
	// and first client render identical, so a non-author never flashes the editor.
	const editId = $derived(page.url.searchParams.get('edit') ?? undefined);
	let loadedEditId = $state<string | null>(null);
	let editLoading = $state(false);
	let editError = $state<string | null>(null);
	// The loaded cube's author, used to decide whether the viewer may edit it.
	let editCubeAuthorId = $state<string | null>(null);
	let editCubeName = $state<string | null>(null);
	let editCubeAuthorName = $state<string | null>(null);

	// ── Unsaved-changes guard ─────────────────────────────────────────────────
	// The working set and the metadata fields live only in memory until it is
	// published, so leaving the builder silently discards them. `dirty` is true
	// until the cube matches what was loaded (edit mode) or is empty/untouched (a
	// new cube); publishing/saving rebases the snapshots.
	let loadedKey = $state<string | null>(null);
	let loadedName = $state('');
	let loadedDescription = $state('');
	let loadedVisibility = $state<CubeVisibility>('public');

	/** Canonical, order-independent form of the working set (id + quantity + rarity). */
	function entryKey(list: Entry[]): string {
		return list
			.map((entry) => `${entry.card_id}:${entry.quantity}:${entry.custom_rarity ?? ''}`)
			.sort()
			.join('|');
	}

	const entriesKey = $derived(entryKey(entries));
	// Trimmed, because the publish payload trims — so trailing whitespace alone
	// never counts as an unsaved change.
	const metadataDirty = $derived(
		name.trim() !== loadedName.trim() ||
			description.trim() !== loadedDescription.trim() ||
			visibility !== loadedVisibility
	);
	// In edit mode nothing is dirty until the cube has loaded; a new cube is dirty
	// as soon as it holds a card or any metadata field is filled in (typing a name
	// and walking away still warns).
	const dirty = $derived(
		editId
			? loadedKey !== null && (entriesKey !== loadedKey || metadataDirty)
			: entries.length > 0 || metadataDirty
	);

	// The navigation plumbing lives in the shared guard so `/` uses the same one;
	// `dirty` above is this component's own contract for when leaving loses work.
	const guard = createUnsavedGuard({ isDirty: () => dirty });

	$effect(() => {
		const id = editId;
		if (!id || id === loadedEditId) return;
		loadedEditId = id;
		editLoading = true;
		editError = null;
		(async () => {
			try {
				const cube = await getCube(id);
				entries = entriesFromCubeCards(cube.cards);
				loadedKey = entryKey(entries);
				name = cube.name;
				description = cube.description;
				visibility = cube.visibility === 'unlisted' ? 'unlisted' : 'public';
				loadedName = name;
				loadedDescription = description;
				loadedVisibility = visibility;
				editCubeAuthorId = cube.author_id;
				editCubeName = cube.name;
				editCubeAuthorName = cube.author_name;
			} catch (e) {
				editError = e instanceof ApiError ? e.message : 'Could not load this cube.';
			} finally {
				editLoading = false;
			}
		})();
	});

	// Whether the viewer may edit the loaded cube. The server is the real guard
	// (author-only PATCH/DELETE); this only avoids offering an action that cannot
	// succeed. Editing needs a signed-in (non-anonymous) account that owns the cube.
	const sessionUser = $derived(
		authStore.session?.user as { id?: string; isAnonymous?: boolean } | undefined
	);
	const sessionUserId = $derived(sessionUser?.id ?? null);
	const signedIn = $derived(!!sessionUser && !sessionUser.isAnonymous);

	type EditState = 'none' | 'loading' | 'error' | 'anonymous' | 'not-author' | 'author';
	const editState = $derived.by<EditState>(() => {
		if (!editId) return 'none';
		if (editLoading) return 'loading';
		if (editError) return 'error';
		if (authStore.loading) return 'loading';
		if (!signedIn) return 'anonymous';
		if (editCubeAuthorId !== sessionUserId) return 'not-author';
		return 'author';
	});

	function onSaved(id: string) {
		// The saved state is the new baseline, so the guard stops warning.
		loadedKey = entryKey(entries);
		loadedName = name;
		loadedDescription = description;
		loadedVisibility = visibility;
		// A new publish has a home of its own; an edit stays put (the form shows
		// the saved alert).
		if (!editId) {
			guard.bypass();
			goto(`/cubes/${id}`);
		}
	}

	// ── Delete (edit mode) ────────────────────────────────────────────────────
	let deleteTarget = $state<{ id: string; name: string } | null>(null);
	let deleting = $state(false);
	let deleteError = $state<string | null>(null);

	function requestDelete() {
		if (editId) deleteTarget = { id: editId, name: name.trim() || 'this cube' };
	}

	async function confirmDelete() {
		if (!deleteTarget) return;
		deleting = true;
		deleteError = null;
		try {
			await deleteCube(deleteTarget.id);
			deleteTarget = null;
			guard.bypass();
			goto('/cubes');
		} catch (e) {
			deleteError = e instanceof ApiError ? e.message : 'Could not delete this cube.';
		} finally {
			deleting = false;
		}
	}

	// ── "Draft it now" handover ───────────────────────────────────────────────
	/**
	 * Handover contract for the "Draft it now" lane. A **one-shot**
	 * `sessionStorage` key `pendingCube` carries exactly:
	 *
	 *   {
	 *     name?: string;
	 *     description?: string;
	 *     visibility?: 'public' | 'unlisted';
	 *     cards: { card_id: number; custom_rarity: string | null }[]
	 *   }
	 *
	 * — the metadata the visitor already typed here (so the publish form is
	 * pre-filled), plus ids only (never card bodies), one entry per copy (a card
	 * played twice appears twice; there is no index or quantity). The receiving
	 * lane reads and removes the key, then seeds the draft form; we `goto('/')`
	 * right after writing it.
	 */
	function draftNow() {
		if (!browser || totalCount === 0) return;
		const payload = {
			name: name.trim() || undefined,
			description: description.trim() || undefined,
			visibility,
			cards: entries.flatMap((entry) =>
				Array.from({ length: entry.quantity }, () => ({
					card_id: entry.card_id,
					custom_rarity: entry.custom_rarity
				}))
			)
		};
		sessionStorage.setItem('pendingCube', JSON.stringify(payload));
		guard.bypass();
		goto('/');
	}
</script>

<div class="bg-surface" data-testid="builder">
	<div class="max-w-site px-page-margin py-section mx-auto flex flex-col">
		<header class="gap-gutter-sm mb-section flex max-w-2xl flex-col">
			<h1 class="font-display text-display-lg-mobile text-on-surface md:text-display-lg">
				Build a Yu-Gi-Oh! cube
			</h1>
			<p class="font-body text-body-lg text-on-surface-variant">
				Search for cards and add them, import a file, or start from a cube in the public library.
				The chart and card list update as you build.
			</p>
		</header>

		{#if editState === 'error'}
			<Alert variant="error" title="Couldn't load that cube" class="mb-gutter-lg">{editError}</Alert
			>
		{:else if editState === 'loading'}
			<div class="mb-gutter-lg flex justify-center">
				<Loading label="Loading your cube…" />
			</div>
		{:else if editState === 'anonymous'}
			<Alert variant="info" title="Sign in to edit this cube" class="mb-gutter-lg">
				Editing a cube needs a signed-in account that published it, and you're browsing as a guest.
				<a href="/cubes/{editId}" class={linkClass}>View the cube</a>, or sign in to
				<a href="/builder" class={linkClass}>build your own</a>.
			</Alert>
		{:else if editState === 'not-author'}
			<Alert
				variant="warning"
				title="You can only edit cubes you published"
				data-testid="builder-not-author"
				class="mb-gutter-lg"
			>
				{#if editCubeName}“{editCubeName}”{:else}This cube{/if} was published by {editCubeAuthorName ??
					'another player'}. Only its author can edit it.
				<a href="/cubes/{editId}" class={linkClass}>View the cube</a>, or
				<a href="/builder" class={linkClass}>start a new cube</a> of your own.
			</Alert>
		{:else}
			<div class="gap-gutter-xl grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
				<div class="gap-gutter-lg flex min-w-0 flex-col">
					<!-- Search-add -->
					<Card>
						<Field
							label="Add a card from the database"
							id="builder-search-input"
							hint="Searches every card by name — click a result to add it, or use ↑/↓ and Enter."
						>
							<div class="relative" onfocusout={onSearchFocusOut}>
								<Input
									id="builder-search-input"
									bind:value={query}
									oninput={onSearchInput}
									onkeydown={onSearchKeydown}
									role="combobox"
									aria-expanded={open}
									aria-controls="builder-results"
									aria-autocomplete="list"
									aria-activedescendant={activeIndex >= 0
										? `builder-option-${activeIndex}`
										: undefined}
									placeholder="e.g. Blue-Eyes White Dragon"
									autocomplete="off"
									data-testid="builder-search"
								/>
								<p class="sr-only" aria-live="polite">{liveMessage}</p>

								{#if open}
									<ul
										id="builder-results"
										role="listbox"
										data-testid="builder-results"
										class="rounded-base border-ink bg-surface-lowest shadow-ink-lg mt-gutter-xs absolute z-20 max-h-80 w-full overflow-y-auto border-2"
									>
										{#if searching && results.length === 0}
											<li class="p-gutter-md">
												<Loading size="sm" label="Searching…" />
											</li>
										{:else if results.length === 0}
											<li class="p-gutter-md font-body text-body-md text-on-surface-variant">
												No cards match “{query}”.
											</li>
										{:else}
											{#each results as result, i (result.id)}
												<li
													id={`builder-option-${i}`}
													role="option"
													aria-selected={i === activeIndex}
													class={[
														'gap-gutter-xs px-gutter-md py-gutter-sm flex cursor-pointer flex-col',
														i === activeIndex ? 'bg-surface-container' : 'hover:bg-surface-low'
													]}
													onmousedown={(event) => {
														event.preventDefault();
														addResult(result);
													}}
													data-testid="builder-add"
												>
													<span class="font-body text-body-md text-on-surface">{result.name}</span>
													<span class="font-body text-label-sm text-on-surface-variant"
														>{result.type}</span
													>
												</li>
											{/each}
										{/if}
									</ul>
								{/if}
							</div>
						</Field>
						{#if searchError}
							<Alert variant="error" class="mt-gutter-sm">{searchError}</Alert>
						{/if}
					</Card>

					<!-- Imports -->
					<Card>
						<div class="gap-gutter-md flex flex-col">
							<Field
								label="Import a card list (adds to your cube)"
								id="builder-import-file"
								hint="A YGOProdeck CSV or a .ydk deck list. Cards already in the cube are not duplicated."
							>
								<FileInput
									id="builder-import-file"
									accept=".csv,.ydk"
									onchange={onImportFile}
									disabled={importing}
									data-testid="builder-import-file"
								/>
							</Field>
							{#if importing}
								<Loading label="Reading the file…" />
							{/if}
							{#if importError}
								<Alert variant="error">{importError}</Alert>
							{/if}
							<div>
								<Button
									variant="secondary"
									icon="download"
									onclick={openFork}
									data-testid="builder-fork"
								>
									Import from the library
								</Button>
							</div>
						</div>
					</Card>

					<!-- One tile per card in the working set — the same grid the cube
					     pages render, with quantity editing slotted in under each card. -->
					{#snippet cardActions({ card }: { card: any })}
						<div class="mt-gutter-xs gap-gutter-xs flex flex-wrap items-center justify-center">
							<div class="w-44">
								<RaritySelect
									value={card.custom_rarity}
									name={card.name}
									onchange={(rarity) => setRarity(card.id, rarity)}
									data-testid="builder-rarity"
								/>
							</div>
							<div
								class="gap-gutter-xs flex items-center"
								role="group"
								aria-label={`Copies of ${card.name}`}
								data-testid="builder-card"
								data-card-id={card.id}
							>
								<Button
									variant="ghost"
									size="sm"
									aria-label={`Decrease copies of ${card.name}`}
									disabled={card.quantity <= 1}
									onclick={() => changeQuantity(card.id, -1)}
									data-testid="builder-qty-dec"
								>
									−
								</Button>
								<span
									class="font-body text-label-lg text-on-surface min-w-6 text-center tabular-nums"
									data-testid="builder-qty-value"
								>
									{card.quantity}
								</span>
								<Button
									variant="ghost"
									size="sm"
									aria-label={`Increase copies of ${card.name}`}
									onclick={() => changeQuantity(card.id, 1)}
									data-testid="builder-qty-inc"
								>
									+
								</Button>
								<IconButton
									icon="x"
									label={`Remove ${card.name}`}
									size="sm"
									variant="ghost"
									onclick={() => removeCard(card.id)}
									data-testid="builder-remove"
								/>
								<span class="sr-only" aria-live="polite">
									{card.quantity}
									{card.quantity === 1 ? 'copy' : 'copies'} of {card.name}
								</span>
							</div>
						</div>
					{/snippet}

					<!-- Live composition -->
					{#if formatted.length > 0}
						<CardChart cube={formatted} />
					{/if}

					<!-- Working set — one editable library surface: the same tile grid the
					     cube pages render, with editing inline. -->
					<Card>
						<div class="gap-gutter-md flex flex-col">
							<!-- The card count now lives in CardList's header (total + unique). -->
							<div class="gap-gutter-sm flex flex-wrap items-center justify-end">
								{#if entries.length > 0}
									<Button
										variant="ghost"
										size="sm"
										icon="trash"
										onclick={() => (clearOpen = true)}
										data-testid="builder-clear"
									>
										Clear all
									</Button>
								{/if}
							</div>

							{#if entries.length === 0}
								<Alert variant="info">
									Your cube is empty. Search for cards above, import a file, or fork a cube from the
									library.
								</Alert>
							{:else if formatted.length === 0}
								<Loading label="Loading cards…" />
							{:else}
								<p class="font-body text-label-sm text-on-surface-variant">
									Search and filter the cards already in your cube below.
								</p>
								<CardList cube={formatted} border={false} {cardActions} />
							{/if}
						</div>
					</Card>
				</div>

				<!-- Publish + draft -->
				<aside class="gap-gutter-lg lg:top-gutter-lg flex h-fit flex-col lg:sticky">
					<Card>
						<div class="gap-gutter-md flex flex-col">
							<h2 class="font-display text-title-lg text-on-surface">Publish to the library</h2>
							<CubePublishForm
								bind:name
								bind:description
								bind:visibility
								cards={cubeInput}
								cubeId={editId}
								idPrefix="builder"
								submitTestId="builder-publish"
								submitLabel={editId ? 'Save changes' : 'Publish cube'}
								{onSaved}
								onDelete={editId ? requestDelete : undefined}
							/>

							<div class="border-outline-variant pt-gutter-md gap-gutter-xs flex flex-col border-t">
								<Button
									variant="primary"
									icon="play-circle"
									disabled={totalCount === 0}
									onclick={draftNow}
									data-testid="builder-draft-now"
								>
									Draft it now
								</Button>
								<p class="font-body text-label-sm text-on-surface-variant">
									Start a draft from this cube without publishing it — no account needed.
								</p>
							</div>
						</div>
					</Card>
				</aside>
			</div>
		{/if}
	</div>

	<!-- Fork picker -->
	<Modal bind:open={forkOpen} title="Import from the public library" size="lg">
		{#if forkOpen}
			<div class="gap-gutter-md flex flex-col">
				<Field
					label="Search cubes"
					id="builder-fork-search"
					hint="Choosing one replaces your card list."
				>
					<Input
						id="builder-fork-search"
						bind:value={forkQuery}
						oninput={onForkSearch}
						placeholder="Cube name or description"
						data-testid="builder-fork-search"
					/>
				</Field>

				{#if forkError}
					<Alert variant="error">{forkError}</Alert>
				{/if}

				{#if forkLoading}
					<div class="py-gutter-lg flex justify-center">
						<Loading label="Loading cubes…" />
					</div>
				{:else if forkResults.length === 0}
					<p class="font-body text-body-md text-on-surface-variant">No cubes match that search.</p>
				{:else}
					<ul class="gap-gutter-xs flex list-none flex-col">
						{#each forkResults as cube (cube.id)}
							<li
								class="rounded-base border-outline-variant gap-gutter-sm p-gutter-sm flex items-center justify-between border"
							>
								<span class="flex min-w-0 flex-col">
									<span class="font-body text-body-md text-on-surface truncate">{cube.name}</span>
									<span class="font-body text-label-sm text-on-surface-variant"
										>{cube.card_count ?? 0} cards</span
									>
								</span>
								<Button
									variant="secondary"
									size="sm"
									onclick={() => forkChoose(cube.id)}
									data-testid="builder-fork-use"
								>
									Use this cube
								</Button>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}
	</Modal>

	<!-- Clear-all confirmation (the button only appears with cards to clear) -->
	<Modal open={clearOpen} onclose={() => (clearOpen = false)} title="Clear this cube?" size="sm">
		<div data-testid="builder-clear-modal">
			<p class="font-body text-body-md text-on-surface-variant">
				Remove all {totalCount}
				{totalCount === 1 ? 'card' : 'cards'} from this cube? This can't be undone.
			</p>
		</div>
		{#snippet footer()}
			<Button variant="ghost" onclick={() => (clearOpen = false)}>Cancel</Button>
			<Button variant="danger" icon="trash" onclick={clearAll} data-testid="builder-clear-confirm">
				Clear all
			</Button>
		{/snippet}
	</Modal>

	<!-- Delete confirmation (edit mode) -->
	<Modal
		open={deleteTarget !== null}
		onclose={() => (deleteTarget = null)}
		title="Delete this cube?"
		size="sm"
	>
		<p class="font-body text-body-md text-on-surface-variant">
			“{deleteTarget?.name}” will be removed from the library. You can publish it again later.
		</p>
		{#if deleteError}
			<Alert variant="error" class="mt-gutter-md">{deleteError}</Alert>
		{/if}
		{#snippet footer()}
			<Button variant="ghost" onclick={() => (deleteTarget = null)} disabled={deleting}>
				Cancel
			</Button>
			<Button
				variant="danger"
				icon="trash"
				loading={deleting}
				onclick={confirmDelete}
				data-testid="cube-delete-confirm"
			>
				Delete cube
			</Button>
		{/snippet}
	</Modal>

	<!-- Unsaved-changes confirmation (in-app navigation while dirty) -->
	<UnsavedChangesModal
		open={guard.open}
		testIdPrefix="builder-unsaved"
		title="Leave the cube builder?"
		message="Your cube isn't saved — it only exists in this tab. Leaving will discard it."
		onstay={guard.stay}
		onleave={guard.leave}
	/>
</div>
