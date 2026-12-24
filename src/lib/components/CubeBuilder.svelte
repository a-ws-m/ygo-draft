<script lang="ts">
	import { browser } from '$app/env';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { tick } from 'svelte';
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
	import BundlePreview from '#lib/components/BundlePreview.svelte';
	import CardSearchDropdown from '#lib/components/CardSearchDropdown.svelte';
	import RaritySelect from '#lib/components/RaritySelect.svelte';
	import CubePublishForm from '#lib/components/CubePublishForm.svelte';
	import UnsavedChangesModal from '#lib/components/UnsavedChangesModal.svelte';
	import { processedToCubeInput } from '#lib/components/CubeForm.svelte';
	import { createUnsavedGuard } from '#lib/utils/unsaved-guard.svelte.ts';
	import Card from '#lib/ui/Card.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Badge from '#lib/ui/Badge.svelte';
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
	type Entry = {
		card_id: number;
		quantity: number;
		custom_rarity: string | null;
		/** Set on an attached child row: the parent card's id. */
		parent_card_id: number | null;
		/** True for a free card included in every deck. */
		is_free: boolean;
	};

	/** A stable key for one working-set row (pool, attached, or free). */
	const entryRoleKey = (entry: Pick<Entry, 'card_id' | 'parent_card_id' | 'is_free'>) =>
		`${entry.card_id}:${entry.parent_card_id ?? ''}:${entry.is_free ? 'free' : ''}`;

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
					? [
							{
								...row,
								quantity: entry.quantity,
								custom_rarity: entry.custom_rarity,
								role_key: entryRoleKey(entry)
							}
						]
					: [];
			})
		)
	);

	const groupedCards = $derived.by(() => {
		const byRole = new Map(entries.map((entry) => [entryRoleKey(entry), entry]));
		const children = new Map<number, any[]>();
		for (const card of formatted) {
			const parentId = byRole.get(card.role_key)?.parent_card_id;
			if (parentId == null) continue;
			const list = children.get(parentId) ?? [];
			list.push(card);
			children.set(parentId, list);
		}
		return formatted
			.filter((card) => byRole.get(card.role_key)?.parent_card_id == null)
			.map((card) => ({ ...card, bundle: children.get(card.id) }));
	});

	const totalCount = $derived(entries.reduce((sum, entry) => sum + entry.quantity, 0));
	const poolCount = $derived(
		entries
			.filter((entry) => entry.parent_card_id == null && !entry.is_free)
			.reduce((sum, entry) => sum + entry.quantity, 0)
	);
	const freeCount = $derived(
		entries.filter((entry) => entry.is_free).reduce((sum, entry) => sum + entry.quantity, 0)
	);
	const bundleCount = $derived.by(() => {
		const copies = new Map(
			entries
				.filter((entry) => entry.parent_card_id == null && !entry.is_free)
				.map((entry) => [entry.card_id, entry.quantity])
		);
		return entries
			.filter((entry) => entry.parent_card_id != null)
			.reduce((sum, entry) => sum + entry.quantity * (copies.get(entry.parent_card_id!) ?? 1), 0);
	});
	// The wire shape publish/save expects (one row per copy, unique index).
	const cubeInput = $derived(processedToCubeInput(entries));

	// ── Working-set mutations ─────────────────────────────────────────────────
	// While a parent is selected, search-adds become its attached children.
	let attachTarget = $state<number | null>(null);
	let attachError = $state('');
	// Announced after an edit removes a row (the removed control takes focus with it).
	let editStatus = $state('');
	const attachName = $derived(
		formatted.find((card) => card.id === attachTarget)?.name ?? 'this card'
	);

	function addCard(cardId: number) {
		attachError = '';
		if (attachTarget != null) {
			const parent = entries.find(
				(entry) => entry.card_id === attachTarget && entry.parent_card_id == null && !entry.is_free
			);
			if (!parent) {
				attachTarget = null;
				return;
			}
			const sameParent = entries.find(
				(entry) =>
					entry.card_id === cardId && entry.parent_card_id === attachTarget && !entry.is_free
			);
			if (sameParent) {
				entries = entries.map((entry) =>
					entry === sameParent ? { ...entry, quantity: entry.quantity + 1 } : entry
				);
				return;
			}
			if (entries.some((entry) => entry.card_id === cardId && entry.parent_card_id == null)) {
				attachError = 'That card is already a pool card. Remove it first, then attach it.';
				return;
			}
			if (entries.some((entry) => entry.card_id === cardId && entry.is_free)) {
				attachError = 'That card is already a free card. Remove it first, then attach it.';
				return;
			}
			attachError = '';
			entries = [
				...entries,
				{
					card_id: cardId,
					quantity: 1,
					custom_rarity: null,
					parent_card_id: attachTarget,
					is_free: false
				}
			];
			return;
		}

		const existing = entries.find(
			(entry) => entry.card_id === cardId && entry.parent_card_id == null && !entry.is_free
		);
		if (existing) {
			entries = entries.map((entry) =>
				entry === existing ? { ...entry, quantity: entry.quantity + 1 } : entry
			);
			return;
		}
		if (entries.some((entry) => entry.card_id === cardId)) {
			attachError = 'That card is already attached or free in this cube.';
			return;
		}
		entries = [
			...entries,
			{ card_id: cardId, quantity: 1, custom_rarity: null, parent_card_id: null, is_free: false }
		];
	}

	function entryByKey(roleKey: string): Entry | undefined {
		return entries.find((entry) => entryRoleKey(entry) === roleKey);
	}

	function removeEntry(roleKey: string) {
		const target = entryByKey(roleKey);
		if (!target) return;

		// Capture what the DOM needs for focus restoration before the rows go.
		const removedName = formatted.find((card: any) => card.role_key === roleKey)?.name ?? 'card';
		const parentEntry =
			target.parent_card_id != null
				? entries.find(
						(entry) =>
							entry.parent_card_id == null &&
							!entry.is_free &&
							entry.card_id === target.parent_card_id
					)
				: undefined;
		const parentKey = parentEntry ? entryRoleKey(parentEntry) : undefined;
		const removedAt =
			target.parent_card_id != null
				? entries
						.filter((entry) => entry.parent_card_id === target.parent_card_id)
						.map(entryRoleKey)
						.indexOf(roleKey)
				: -1;

		// Removing a pool parent also removes its attached children.
		entries = entries.filter(
			(entry) =>
				entryRoleKey(entry) !== roleKey &&
				(target.is_free || target.parent_card_id != null
					? true
					: entry.parent_card_id !== target.card_id)
		);
		if (attachTarget === target.card_id && target.parent_card_id == null) attachTarget = null;

		editStatus = `Removed ${removedName}`;
		if (!parentKey) return;
		// Focus the row that took this one's place, the previous row, or the
		// parent's attach button when the bundle is now empty.
		tick().then(() => {
			const list = document.querySelector<HTMLElement>(
				`[data-attached-parent="${CSS.escape(parentKey)}"]`
			);
			const rows = list
				? Array.from(list.querySelectorAll<HTMLElement>('[data-attached-row]'))
				: [];
			const nextRow = rows[Math.min(removedAt, rows.length - 1)];
			const focusTarget =
				nextRow?.querySelector<HTMLElement>('summary') ??
				document.querySelector<HTMLElement>(`[data-attach-button="${CSS.escape(parentKey)}"]`);
			focusTarget?.focus();
		});
	}

	/** Raise/lower one row's copy count. Never below 1 — the ✕ removes it. */
	function changeQuantity(roleKey: string, delta: number) {
		entries = entries.map((entry) =>
			entryRoleKey(entry) === roleKey
				? { ...entry, quantity: Math.max(1, entry.quantity + delta) }
				: entry
		);
	}

	/** Set (or clear, for null) one row's `custom_rarity` — the CSV's fifth column. */
	function setRarity(roleKey: string, rarity: string | null) {
		entries = entries.map((entry) =>
			entryRoleKey(entry) === roleKey ? { ...entry, custom_rarity: rarity } : entry
		);
	}

	/** Toggle the free flag. A parent with attached cards cannot become free. */
	function toggleFree(roleKey: string) {
		const entry = entryByKey(roleKey);
		if (!entry || entry.parent_card_id != null) return;
		if (!entry.is_free && entries.some((e) => e.parent_card_id === entry.card_id)) {
			attachError = 'Remove the attached cards before marking this card free.';
			return;
		}
		attachError = '';
		entries = entries.map((e) => (entryRoleKey(e) === roleKey ? { ...e, is_free: !e.is_free } : e));
	}

	function toggleAttach(roleKey: string) {
		const entry = entryByKey(roleKey);
		if (!entry || entry.is_free || entry.parent_card_id != null) return;
		attachError = '';
		attachTarget = attachTarget === entry.card_id ? null : entry.card_id;
	}

	// Destructive and unrecoverable, so the button opens a confirm modal first.
	let clearOpen = $state(false);

	function clearAll() {
		entries = [];
		attachTarget = null;
		clearOpen = false;
	}

	/** Additive merge by role; imported CSV/YDK rows are always pool cards. */
	function importEntries(incoming: Entry[]) {
		const byKey = new Map(entries.map((entry) => [entryRoleKey(entry), { ...entry }]));
		const blocked = new Set(
			entries.filter((e) => e.parent_card_id != null || e.is_free).map((e) => e.card_id)
		);
		for (const add of incoming) {
			if (blocked.has(add.card_id)) continue;
			const key = entryRoleKey(add);
			const existing = byKey.get(key);
			byKey.set(
				key,
				existing
					? {
							...existing,
							quantity: Math.max(existing.quantity, add.quantity),
							custom_rarity: existing.custom_rarity ?? add.custom_rarity
						}
					: { ...add }
			);
		}
		entries = [...byKey.values()];
	}

	/** One wire row per copy → one working-set row per card + role. */
	function entriesFromCubeCards(cards: CubeInput[]): Entry[] {
		const cardIdByIndex = new Map(cards.map((c) => [c.index, c.card_id]));
		const poolCopies = new Map<number, number>();
		for (const card of cards) {
			if (card.bundle_parent_index == null && !card.is_free)
				poolCopies.set(card.card_id, (poolCopies.get(card.card_id) ?? 0) + 1);
		}

		const groups = new Map<string, { entry: Entry; count: number }>();
		for (const card of cards) {
			const free = card.is_free === true;
			const parent =
				card.bundle_parent_index != null
					? (cardIdByIndex.get(card.bundle_parent_index) ?? null)
					: null;
			const key = entryRoleKey({ card_id: card.card_id, parent_card_id: parent, is_free: free });
			const existing = groups.get(key);
			if (existing) existing.count += 1;
			else
				groups.set(key, {
					count: 1,
					entry: {
						card_id: card.card_id,
						quantity: 1,
						// Attached rows carry no rarity: it only shapes the dealt pool.
						custom_rarity: parent != null ? null : (card.custom_rarity ?? null),
						parent_card_id: parent,
						is_free: free
					}
				});
		}

		return [...groups.values()].map(({ entry, count }) => {
			if (entry.parent_card_id == null) return { ...entry, quantity: count };
			// Child rows are per parent copy. The builder stores copies *per parent
			// copy*, so divide the imported row count by the parent's copy count.
			const copies = poolCopies.get(entry.parent_card_id) ?? 1;
			return { ...entry, quantity: Math.max(1, Math.round(count / copies)) };
		});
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

	/** The results, formatted for the dropdown (image URLs + CardDetails shape). */
	const resultCards = $derived(formatCardsFromDatabase(results));

	const dropdownChrome =
		'rounded-base border-ink bg-surface-lowest shadow-ink-lg mt-gutter-xs absolute z-20 max-h-80 w-full overflow-hidden';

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

	function addResult({ id }: { id: number }) {
		addCard(id);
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
			custom_rarity: card.custom_rarity ?? null,
			parent_card_id: null,
			is_free: false
		}));
	}

	// A .ydk is a flat list of card ids under #main/#extra/!side headers; a
	// repeated id is a second copy. The format carries no rarity.
	async function parseYdkFile(file: File): Promise<Entry[]> {
		const text = await file.text();
		const counts = new Map<number, number>();
		for (const line of text.split(/\r?\n/)) {
			const id = Number(line.trim());
			if (Number.isInteger(id) && id > 0) counts.set(id, (counts.get(id) ?? 0) + 1);
		}
		return [...counts].map(([card_id, quantity]) => ({
			card_id,
			quantity,
			custom_rarity: null,
			parent_card_id: null,
			is_free: false
		}));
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
			attachTarget = null;
			attachError = '';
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
			.map((entry) => `${entryRoleKey(entry)}:${entry.quantity}:${entry.custom_rarity ?? ''}`)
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
				attachTarget = null;
				attachError = '';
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
			goto(resolve('/cubes/[id]', { id }));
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
			goto(resolve('/cubes'));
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
		if (!browser || poolCount === 0) return;
		const payload = {
			name: name.trim() || undefined,
			description: description.trim() || undefined,
			visibility,
			cards: cubeInput
		};
		sessionStorage.setItem('pendingCube', JSON.stringify(payload));
		guard.bypass();
		goto(resolve('/'));
	}
</script>

<div class="bg-surface" data-testid="builder">
	<p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{editStatus}</p>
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
			<Alert variant="error" title="Couldn't load that cube" class="mb-gutter-lg">
				{editError}
			</Alert>
		{:else if editState === 'loading'}
			<div class="mb-gutter-lg flex justify-center">
				<Loading label="Loading your cube…" />
			</div>
		{:else if editState === 'anonymous'}
			<Alert variant="info" title="Sign in to edit this cube" class="mb-gutter-lg">
				Editing a cube needs a signed-in account that published it, and you're browsing as a guest.
				<a href={resolve('/cubes/[id]', { id: editId! })} class={linkClass}>View the cube</a>, or
				sign in to
				<a href={resolve('/builder')} class={linkClass}>build your own</a>.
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
				<a href={resolve('/cubes/[id]', { id: editId! })} class={linkClass}>View the cube</a>, or
				<a href={resolve('/builder')} class={linkClass}>start a new cube</a> of your own.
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
										? `builder-results-option-${activeIndex}`
										: undefined}
									placeholder="e.g. Blue-Eyes White Dragon"
									autocomplete="off"
									data-testid="builder-search"
								/>
								<p class="sr-only" aria-live="polite">{liveMessage}</p>

								{#if open}
									{#if results.length === 0}
										<ul
											id="builder-results"
											role="listbox"
											data-testid="builder-results"
											class={dropdownChrome}
										>
											<li class="p-gutter-md font-body text-body-md text-on-surface-variant">
												{#if searching}
													<Loading size="sm" label="Searching…" />
												{:else}
													No cards match “{query}”.
												{/if}
											</li>
										</ul>
									{:else}
										<CardSearchDropdown
											id="builder-results"
											cards={resultCards}
											details
											rowTestId="builder-add"
											bind:activeIndex
											class={dropdownChrome}
											onselect={addResult}
										/>
									{/if}
								{/if}
							</div>
						</Field>
						{#if attachTarget != null}
							<Alert variant="info" class="mt-gutter-sm">
								Adding cards attached to <strong>{attachName}</strong>. Search and click a result to
								attach it.
								<Button variant="ghost" size="sm" onclick={() => (attachTarget = null)}>
									Done
								</Button>
							</Alert>
						{/if}
						{#if attachError}
							<Alert variant="error" class="mt-gutter-sm">{attachError}</Alert>
						{/if}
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
					{#snippet cardControls(card: any)}
						{@const attached = entryByKey(card.role_key)?.parent_card_id != null}
						<div class="gap-gutter-xs flex w-full flex-wrap items-center justify-center">
							<!-- Rarity shapes the dealt pool only (draftCreator splits attached
							     rows out before pack collation), so attached cards have no
							     rarity override to set. -->
							{#if !attached}
								<div class="w-44 max-w-full">
									<RaritySelect
										value={card.custom_rarity}
										name={card.name}
										onchange={(rarity) => setRarity(card.role_key, rarity)}
										data-testid="builder-rarity"
									/>
								</div>
							{/if}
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
									onclick={() => changeQuantity(card.role_key, -1)}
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
									onclick={() => changeQuantity(card.role_key, 1)}
									data-testid="builder-qty-inc"
								>
									+
								</Button>
								<IconButton
									icon="x"
									label={`Remove ${card.name}`}
									size="sm"
									variant="ghost"
									onclick={() => removeEntry(card.role_key)}
									data-testid="builder-remove"
								/>
								<span class="sr-only" aria-live="polite">
									{card.quantity}
									{card.quantity === 1 ? 'copy' : 'copies'} of {card.name}
								</span>
							</div>
						</div>
					{/snippet}

					{#snippet cardActions({ card }: { card: any })}
						{@const entry = entryByKey(card.role_key)}
						<div class="mt-gutter-xs gap-gutter-xs flex w-full flex-col items-center">
							{#if entry?.is_free}
								<Badge variant="success" size="sm">Free card</Badge>
							{/if}
							{@render cardControls(card)}
							{#if entry && entry.parent_card_id == null}
								<div class="gap-gutter-xs flex flex-wrap items-center justify-center">
									<Button
										variant={attachTarget === card.id ? 'primary' : 'secondary'}
										size="sm"
										onclick={() => toggleAttach(card.role_key)}
										data-attach-button={card.role_key}
									>
										{attachTarget === card.id ? 'Attaching…' : 'Attach cards'}
									</Button>
									<Button
										variant="secondary"
										size="sm"
										disabled={!entry.is_free && !!card.bundle?.length}
										title={!entry.is_free && card.bundle?.length
											? 'Remove the attached cards before marking this card free.'
											: undefined}
										onclick={() => toggleFree(card.role_key)}
									>
										{entry.is_free ? 'Make draftable' : 'Mark free'}
									</Button>
								</div>
							{/if}
							{#if card.bundle?.length}
								<BundlePreview
									cards={card.bundle}
									editable
									actions={cardControls}
									groupKey={card.role_key}
								/>
							{/if}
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
								<Badge variant="primary">{poolCount} draftable</Badge>
								{#if freeCount > 0}<Badge variant="success">{freeCount} free</Badge>{/if}
								{#if bundleCount > 0}
									<Badge variant="outline">{bundleCount} attached</Badge>
								{/if}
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
								<CardList cube={groupedCards} border={false} {cardActions} />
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
									<span class="font-body text-label-sm text-on-surface-variant">
										{cube.card_count ?? 0} cards
									</span>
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
