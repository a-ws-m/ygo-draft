<script lang="ts">
	import type { PageProps } from './$types';
	import { ApiError, favouriteCube, listCubes } from '#lib/api/index.ts';
	import {
		CUBE_PAGE_SIZE,
		type CubeSort,
		type CubeWindow,
		type ListCubesParams,
		type PublicCubeRow
	} from '#lib/api/types.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import CubeCard from '#lib/components/CubeCard.svelte';
	import Card from '#lib/ui/Card.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import SignInAction from '#lib/components/SignInAction.svelte';
	import ResendVerificationAction from '#lib/components/ResendVerificationAction.svelte';

	// Fixed canonical origin — the site is also served on workers.dev, so crawlers
	// must be pointed at the custom domain (never `window.location`).
	const ORIGIN = 'https://ygo.moriarty-media.uk';
	const TITLE = 'Browse Yu-Gi-Oh! Cube Drafts — YGO Draft';
	const DESCRIPTION =
		'Explore Yu-Gi-Oh! cubes shared by the community. Sort by upvotes, usage or recency, search by name or the cards inside, and open any cube to draft from its full card list.';

	const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

	// The client session type doesn't know the server's extra fields, so read the
	// verification flags through a shape (mirrors the root layout).
	type SessionUser = { isAnonymous?: boolean; emailVerified?: boolean };

	let { data }: PageProps = $props();

	// The list is the only thing this page owns; the load seeds it server-side.
	// `result`/`favouritesOverride` are null until a control re-fetches or the
	// visitor toggles a star, so the server-rendered data stays the source until then.
	let result = $state<PublicCubeRow[] | null>(null);
	let fetchError = $state<string | null>(null);
	let favouritesOverride = $state<string[] | null>(null);
	let loading = $state(false);
	// The server sends one page; "Load more" appends the next one.
	let hasMore = $state(untrack(() => data.cubes.length === CUBE_PAGE_SIZE));

	const cubes = $derived(result ?? data.cubes);
	const error = $derived(result === null ? data.error : fetchError);
	const favouritedIds = $derived(favouritesOverride ?? data.favouritedIds);

	// Controls are client-side state only — never encoded in the URL, so the
	// canonical `/cubes` stays clean. `mine` is the one exception: `?mine=1`
	// deep-links from the draft screen, so it seeds the switch once (the house
	// `$state(untrack(...))` seed pattern — the switch owns the state after that).
	// The load reads the same param to SSR the scoped list; this page is
	// `prerender = false`, so `page.url` is available here.
	let sort = $state('upvotes');
	let timeWindow = $state('30d');
	let q = $state('');
	let mineOnly = $state(untrack(() => page.url.searchParams.get('mine') === '1'));
	let favouritesOnly = $state(false);
	let showFilters = $state(false);
	let archetype = $state('');
	let cardsInput = $state('');
	let cardIdMin = $state('');
	let cardIdMax = $state('');
	let tcgDateMin = $state('');
	let tcgDateMax = $state('');

	// A search/filter is what makes an empty list "no matches" rather than "none
	// published", so the mine empty state only claims the latter when nothing
	// else is narrowing the list.
	const filtersActive = $derived(
		!!q.trim() ||
			!!archetype.trim() ||
			!!cardsInput.trim() ||
			cardIdMin.trim() !== '' ||
			cardIdMax.trim() !== '' ||
			DATE_RE.test(tcgDateMin) ||
			DATE_RE.test(tcgDateMax) ||
			favouritesOnly
	);

	const sessionUser = $derived(authStore.session?.user as SessionUser | undefined);
	// Favourites are a private bookmark: any signed-in session (anonymous
	// included) may save them. Publishing still requires a verified account.
	const signedIn = $derived(!!sessionUser);
	const verified = $derived(
		!!sessionUser && !sessionUser.isAnonymous && !!sessionUser.emailVerified
	);

	let debounce: ReturnType<typeof setTimeout> | undefined;

	function currentParams(): ListCubesParams {
		const params: ListCubesParams = { sort: sort as CubeSort, window: timeWindow as CubeWindow };
		if (q.trim()) params.q = q.trim();
		if (mineOnly) params.mine = true;
		if (favouritesOnly) params.favourites = true;
		if (archetype.trim()) params.archetype = archetype.trim();
		const cards = cardsInput
			.split(',')
			.map((s) => Number(s.trim()))
			.filter((n) => Number.isInteger(n) && n > 0);
		if (cards.length) params.cards = cards;
		const min = Number(cardIdMin);
		if (cardIdMin.trim() !== '' && Number.isInteger(min) && min >= 0) params.card_id_min = min;
		const max = Number(cardIdMax);
		if (cardIdMax.trim() !== '' && Number.isInteger(max) && max >= 0) params.card_id_max = max;
		if (DATE_RE.test(tcgDateMin)) params.tcg_date_min = tcgDateMin;
		if (DATE_RE.test(tcgDateMax)) params.tcg_date_max = tcgDateMax;
		return params;
	}

	async function reload() {
		loading = true;
		fetchError = null;
		try {
			const page = await listCubes({ ...currentParams(), limit: CUBE_PAGE_SIZE });
			result = page;
			hasMore = page.length === CUBE_PAGE_SIZE;
		} catch (e) {
			result = [];
			hasMore = false;
			fetchError = e instanceof ApiError ? e.message : 'Could not load cubes right now.';
		} finally {
			loading = false;
		}
	}

	async function loadMore() {
		if (loading || !hasMore) return;
		loading = true;
		fetchError = null;
		try {
			const page = await listCubes({
				...currentParams(),
				limit: CUBE_PAGE_SIZE,
				offset: cubes.length
			});
			result = [...cubes, ...page];
			hasMore = page.length === CUBE_PAGE_SIZE;
		} catch (e) {
			fetchError = e instanceof ApiError ? e.message : 'Could not load cubes right now.';
		} finally {
			loading = false;
		}
	}

	function scheduleReload() {
		clearTimeout(debounce);
		debounce = setTimeout(reload, 300);
	}

	function clearFilters() {
		archetype = '';
		cardsInput = '';
		cardIdMin = '';
		cardIdMax = '';
		tcgDateMin = '';
		tcgDateMax = '';
		reload();
	}

	function setFavourite(id: string, on: boolean) {
		if (favouritedIds.includes(id) === on) return;
		favouritesOverride = on
			? [...favouritedIds, id]
			: favouritedIds.filter((favouriteId) => favouriteId !== id);
	}

	async function toggleFavourite(id: string) {
		const wasFavourited = favouritedIds.includes(id);
		setFavourite(id, !wasFavourited);
		try {
			const { favourited } = await favouriteCube(id);
			setFavourite(id, favourited);
		} catch {
			setFavourite(id, wasFavourited);
		}
	}

	// ── Author-only edit (F5-6) ──────────────────────────────────────────────
	// Edit opens the full cube builder (`/builder?edit=<id>`) — the same surface
	// the library's cube detail page links into. Delete lives there too, behind
	// the builder's own confirmation.
	const userId = $derived((authStore.session?.user as { id?: string } | undefined)?.id);
	const isMine = (cube: PublicCubeRow) => !!userId && cube.author_id === userId;

	function openBuilder(id: string) {
		goto(resolve(`/builder?edit=${id}`));
	}
</script>

<svelte:head>
	<title>{TITLE}</title>
	<meta name="description" content={DESCRIPTION} />
	<link rel="canonical" href="{ORIGIN}/cubes" />
	<meta property="og:title" content={TITLE} />
	<meta property="og:description" content={DESCRIPTION} />
	<meta property="og:url" content="{ORIGIN}/cubes" />
	<meta property="og:type" content="website" />
</svelte:head>

<div class="bg-surface">
	<div class="max-w-site px-page-margin py-section mx-auto flex flex-col">
		<header class="gap-gutter-sm mb-section flex max-w-2xl flex-col">
			<h1 class="font-display text-display-lg-mobile text-on-surface md:text-display-lg">
				Browse Yu-Gi-Oh! cube drafts
			</h1>
			<p class="font-body text-body-lg text-on-surface-variant">
				Cubes shared by the community. Sort by upvotes, usage or recency, search by name or the
				cards inside, then open any cube to see its full card list and draft from it.
			</p>
		</header>

		<Card class="mb-gutter-lg">
			<div class="gap-gutter-md flex flex-wrap items-end">
				<div class="min-w-56 flex-1">
					<Field label="Search" id="cubes-search">
						<Input
							id="cubes-search"
							type="search"
							bind:value={q}
							oninput={scheduleReload}
							placeholder="Cube name or description"
							data-testid="cubes-search"
						/>
					</Field>
				</div>
				<div class="min-w-40">
					<Field label="Sort by" id="cubes-sort">
						<Select id="cubes-sort" bind:value={sort} onchange={reload} data-testid="cubes-sort">
							<option value="upvotes">Most upvoted</option>
							<option value="uses">Most drafted</option>
							<option value="recent">Most recent</option>
						</Select>
					</Field>
				</div>
				<div class="min-w-36">
					<Field label="Time window" id="cubes-window">
						<Select
							id="cubes-window"
							bind:value={timeWindow}
							onchange={reload}
							data-testid="cubes-window"
						>
							<option value="7d">Last 7 days</option>
							<option value="30d">Last 30 days</option>
							<option value="all">All time</option>
						</Select>
					</Field>
				</div>
				<div class="pb-gutter-sm">
					<Button
						variant="secondary"
						onclick={() => (showFilters = !showFilters)}
						aria-expanded={showFilters}
						aria-controls="cubes-filters"
						data-testid="cubes-filters-toggle"
					>
						Advanced filters
					</Button>
				</div>
			</div>

			{#if !authStore.loading && signedIn}
				<div
					class="border-outline-variant mt-gutter-md gap-gutter-lg pt-gutter-md flex flex-wrap items-center border-t"
				>
					<Switch
						bind:checked={mineOnly}
						onchange={reload}
						label="My cubes only"
						data-testid="cubes-mine"
					/>
					<Switch
						bind:checked={favouritesOnly}
						onchange={reload}
						label="Favourites only"
						data-testid="cubes-favourites"
					/>
				</div>
			{/if}

			{#if showFilters}
				<div
					id="cubes-filters"
					class="border-outline-variant mt-gutter-md gap-gutter-md pt-gutter-md grid border-t sm:grid-cols-2 lg:grid-cols-3"
				>
					<Field label="Archetype" id="cubes-archetype" hint="Cubes with a card of this archetype">
						<Input
							id="cubes-archetype"
							bind:value={archetype}
							oninput={scheduleReload}
							placeholder="e.g. Blue-Eyes"
							data-testid="cubes-archetype"
						/>
					</Field>
					<Field label="Contains card IDs" id="cubes-cards" hint="Comma-separated card ids">
						<Input
							id="cubes-cards"
							bind:value={cardsInput}
							oninput={scheduleReload}
							placeholder="e.g. 89631139, 89631140"
							data-testid="cubes-cards"
						/>
					</Field>
					<Field
						label="Card ID range"
						id="cubes-card-id-min"
						hint="Cards numbered within the range"
					>
						<div class="gap-gutter-sm flex items-center">
							<Input
								id="cubes-card-id-min"
								type="number"
								bind:value={cardIdMin}
								oninput={scheduleReload}
								placeholder="Min"
								data-testid="cubes-card-id-min"
							/>
							<span class="text-on-surface-variant" aria-hidden="true">–</span>
							<Input
								id="cubes-card-id-max"
								type="number"
								bind:value={cardIdMax}
								oninput={scheduleReload}
								placeholder="Max"
								data-testid="cubes-card-id-max"
							/>
						</div>
					</Field>
					<Field
						label="Release date range"
						id="cubes-tcg-date-min"
						hint="Cards released within the range"
					>
						<div class="gap-gutter-sm flex items-center">
							<Input
								id="cubes-tcg-date-min"
								type="date"
								bind:value={tcgDateMin}
								onchange={reload}
								data-testid="cubes-tcg-date-min"
							/>
							<span class="text-on-surface-variant" aria-hidden="true">–</span>
							<Input
								id="cubes-tcg-date-max"
								type="date"
								bind:value={tcgDateMax}
								onchange={reload}
								data-testid="cubes-tcg-date-max"
							/>
						</div>
					</Field>
					<div class="flex items-end">
						<Button
							variant="ghost"
							size="sm"
							onclick={clearFilters}
							data-testid="cubes-filters-clear"
						>
							Clear filters
						</Button>
					</div>
				</div>
			{/if}
		</Card>

		{#if !authStore.loading && !verified}
			<Alert variant="info" class="mb-gutter-lg">
				{#if signedIn && !sessionUser?.isAnonymous}
					Publishing and upvoting need an account with a
					<ResendVerificationAction>verified email</ResendVerificationAction>; saving favourites
					only needs a session.
				{:else}
					Publishing and upvoting need
					<SignInAction>an account</SignInAction> with a verified email; saving favourites only needs
					a session.
				{/if}
			</Alert>
		{/if}

		{#if error}
			<Alert variant="error" title="Couldn't load cubes">{error}</Alert>
		{:else if cubes.length === 0}
			{#if loading}
				<div class="py-section flex justify-center">
					<Loading label="Loading cubes…" />
				</div>
			{:else if mineOnly && !filtersActive}
				<Card variant="tonal" class="gap-gutter-xs flex flex-col items-center text-center">
					<p class="font-body text-body-lg text-on-surface">You haven't published any cubes yet.</p>
					<p class="font-body text-body-md text-on-surface-variant">
						<a href={resolve('/builder')} class="text-[var(--primary)] underline">Build a cube</a>
						in the builder, or
						<a href={resolve('/')} class="text-[var(--primary)] underline">upload a cube file</a> and
						publish it to the public library.
					</p>
				</Card>
			{:else}
				<Card variant="tonal" class="gap-gutter-xs flex flex-col items-center text-center">
					<p class="font-body text-body-lg text-on-surface">No cubes match your search yet.</p>
					<p class="font-body text-body-md text-on-surface-variant">
						Try a different search, widen the time window, or clear the filters.
					</p>
				</Card>
			{/if}
		{:else}
			<div class="mb-gutter-md flex items-center justify-between">
				<p class="font-body text-label-lg text-on-surface-variant">
					{cubes.length}{hasMore ? '+' : ''}
					{cubes.length === 1 && !hasMore ? 'cube' : 'cubes'}
				</p>
				{#if loading}<Loading size="sm" label="Updating…" />{/if}
			</div>
			<ul class="gap-gutter-lg grid list-none grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
				{#each cubes as cube (cube.id)}
					<li>
						<CubeCard
							{cube}
							favourited={favouritedIds.includes(cube.id)}
							onToggleFavourite={signedIn ? toggleFavourite : undefined}
							onEdit={isMine(cube) ? openBuilder : undefined}
						/>
					</li>
				{/each}
			</ul>
			{#if hasMore}
				<div class="mt-gutter-lg flex justify-center">
					<Button variant="secondary" onclick={loadMore} {loading} data-testid="cubes-load-more">
						Load more cubes
					</Button>
				</div>
			{/if}
		{/if}
	</div>
</div>
