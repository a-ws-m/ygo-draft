<script lang="ts">
	import DraftForm from '#lib/forms/DraftForm.svelte';
	import CubeForm, { processedToCubeInput } from '#lib/components/CubeForm.svelte';
	import CardList from '#lib/components/CardList.svelte';
	import UnsavedChangesModal from '#lib/components/UnsavedChangesModal.svelte';
	import { ApiError, getCards, getCube, getDraft } from '#lib/api/index.ts';
	import type { CubeVisibility } from '#lib/api/types.ts';
	import { createUnsavedGuard } from '#lib/utils/unsaved-guard.svelte.ts';
	import { formatCardsFromDatabase } from '#lib/services/cardService.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import Card from '#lib/ui/Card.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import SignInAction from '#lib/components/SignInAction.svelte';
	import ResendVerificationAction from '#lib/components/ResendVerificationAction.svelte';
	import { focusRing, stateChange } from '#lib/ui/shared.ts';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { browser } from '$app/env';
	import { onMount } from 'svelte';

	// Set when arriving from a published cube's "Draft this cube" link.
	// `url.searchParams` throws during prerender, so read it client-side only.
	const sourceCubeId = $derived(
		browser ? (page.url.searchParams.get('cube') ?? undefined) : undefined
	);

	// Set when arriving from a "My drafts" row's settings link: reopen that
	// draft's setup, pre-configured from what it was created with.
	const fromDraftId = $derived(
		browser ? (page.url.searchParams.get('fromDraft') ?? undefined) : undefined
	);

	// The cube loaded into the draft form: shown in the preview and, once
	// published, carried into the publish panel below.
	let cube = $state<any[]>([]);
	let isAuthenticated = $derived(!!authStore.session);

	let showPublish = $state(false);
	let publishedId = $state<string | null>(null);

	// ── Unsaved-changes guard ─────────────────────────────────────────────────
	// A cube loaded here (from the builder hand-over or an upload) lives only in
	// this tab until it is published, so leaving silently discards it. A draft
	// start is the exception: the draft form saves the cube into the draft before
	// it navigates, so by then it is no longer only in memory. A cube opened from
	// the public library (`?cube=<id>`) is also exempt — it still exists in the
	// library, so leaving costs nothing and warning would be noise.
	const guard = createUnsavedGuard({
		isDirty: () => cube.length > 0 && !publishedId && !sourceCubeId && !fromDraftId,
		allow: (to) => to.url.pathname.endsWith('/draft') || to.url.pathname.endsWith('/async-draft')
	});

	// `?cube=<id>`: fetch the cube and hydrate its cards so the form can start
	// from it. Any failure leaves the plain upload form — never a dead form.
	let cubeCards = $state<any[] | null>(null);
	let cubeName = $state<string | null>(null);
	// Carried alongside the name so the publish form starts from the cube's own
	// details instead of a blank one.
	let cubeDescription = $state<string | null>(null);
	let cubeVisibility = $state<CubeVisibility | null>(null);
	let cubeError = $state<string | null>(null);
	let cubeLoading = $state(false);

	$effect(() => {
		const id = sourceCubeId;
		if (!id) return;
		let cancelled = false;
		cubeLoading = true;
		cubeCards = null;
		cubeName = null;
		cubeDescription = null;
		cubeVisibility = null;
		cubeError = null;

		(async () => {
			try {
				const loaded = await getCube(id);
				if (cancelled) return;
				// Unlisted cubes stay reachable by link but are not draftable here.
				if (loaded.visibility !== 'public') {
					cubeError = `“${loaded.name}” isn't a public cube, so it can't be drafted from the library.`;
					return;
				}
				// Same hydration the cube detail page uses: ids → card bodies.
				const rows = await getCards([...new Set(loaded.cards.map((c) => c.card_id))]);
				if (cancelled) return;
				const byId = new Map(rows.map((row) => [row.id, row]));
				const merged = [...loaded.cards]
					.sort((a, b) => a.index - b.index)
					.flatMap((c) => {
						const row = byId.get(c.card_id);
						return row
							? [
									{
										...row,
										index: c.index,
										custom_rarity: c.custom_rarity ?? null,
										bundle_parent_index: c.bundle_parent_index ?? null,
										is_free: c.is_free === true
									}
								]
							: [];
					});
				cubeCards = formatCardsFromDatabase(merged);
				cubeName = loaded.name;
				cubeDescription = loaded.description;
				// Only public cubes reach here (checked above), so this is 'public'.
				cubeVisibility = loaded.visibility;
			} catch (e) {
				if (!cancelled) cubeError = e instanceof ApiError ? e.message : 'Could not load this cube.';
			} finally {
				if (!cancelled) cubeLoading = false;
			}
		})();

		return () => {
			cancelled = true;
		};
	});

	// `?fromDraft=<id>`: reopen a past draft's setup with its settings applied.
	// Same shape as the `?cube=` reader — client-only, and any failure leaves the
	// ordinary form on screen rather than a broken one.
	let draftSettings = $state<Record<string, unknown> | null>(null);
	let draftError = $state<string | null>(null);
	let draftLoading = $state(false);
	let fromDraftCubeId = $state<string | null>(null);

	$effect(() => {
		const id = fromDraftId;
		// Ownership can't be judged until the session is known.
		if (!id || authStore.loading) return;
		let cancelled = false;
		draftLoading = true;
		draftSettings = null;
		draftError = null;

		(async () => {
			try {
				const { draft } = await getDraft(id);
				if (cancelled) return;
				// The draft read is public, so ownership is checked here: only the
				// draft's creator may seed a setup from it.
				const userId = authStore.session?.user?.id;
				if (!userId) {
					draftError = 'Sign in to load a draft’s settings.';
					return;
				}
				if (draft.created_by !== userId) {
					draftError = 'That draft isn’t yours, so its settings can’t be loaded.';
					return;
				}
				draftSettings = {
					draftMethod: draft.draft_method,
					poolSize: draft.pool_size,
					draftedDeckSize: draft.drafted_deck_size,
					numberOfPlayers: draft.number_of_players,
					// A grid draft stores its grid size in `number_of_piles`.
					numberOfPiles: draft.draft_method === 'grid' ? undefined : draft.number_of_piles,
					gridSize: draft.draft_method === 'grid' ? draft.number_of_piles : undefined,
					packSize: draft.pack_size,
					picksPerPack: draft.picks_per_pack,
					showAllDecks: draft.show_all_decks,
					fairRochesterOrder: draft.fair_rochester_order,
					bundleSkipTurn: draft.bundle_skip_turn,
					// Round-trips the draft's label back into the form.
					name: draft.name ?? undefined
				};

				// The cube a draft launched from isn't one of its settings, but
				// loading it makes the link reopen the whole setup.
				const cubeId = draft.source_cube_id;
				if (!cubeId) return;
				fromDraftCubeId = cubeId;
				const loaded = await getCube(cubeId);
				if (cancelled) return;
				// Same hydration the cube detail page uses: ids → card bodies.
				const rows = await getCards([...new Set(loaded.cards.map((c) => c.card_id))]);
				if (cancelled) return;
				const byId = new Map(rows.map((row) => [row.id, row]));
				const merged = [...loaded.cards]
					.sort((a, b) => a.index - b.index)
					.flatMap((c) => {
						const row = byId.get(c.card_id);
						return row
							? [
									{
										...row,
										index: c.index,
										custom_rarity: c.custom_rarity ?? null,
										bundle_parent_index: c.bundle_parent_index ?? null,
										is_free: c.is_free === true
									}
								]
							: [];
					});
				cubeCards = formatCardsFromDatabase(merged);
				cubeName = loaded.name;
				cubeDescription = loaded.description;
				cubeVisibility = loaded.visibility === 'public' ? 'public' : 'unlisted';
			} catch (e) {
				if (!cancelled)
					draftError = e instanceof ApiError ? e.message : 'Could not load that draft.';
			} finally {
				if (!cancelled) draftLoading = false;
			}
		})();

		return () => {
			cancelled = true;
		};
	});

	// Builder handoff: /builder writes a one-shot `pendingCube` and sends the
	// visitor here. Read and clear it once on mount — a refresh must not reload
	// it — then hydrate it the same way the `?cube=` path does. The value is
	// user-writable, so it is validated before any of it is trusted.
	let fromBuilder = $state(false);

	type PendingCube = {
		name?: string;
		description?: string;
		visibility?: CubeVisibility;
		cards: {
			card_id: number;
			custom_rarity: string | null;
			index?: number;
			bundle_parent_index?: number | null;
			is_free?: boolean;
		}[];
	};

	function parsePendingCube(raw: string): PendingCube | null {
		let data: unknown;
		try {
			data = JSON.parse(raw);
		} catch {
			return null;
		}
		if (!data || typeof data !== 'object') return null;
		const d = data as Record<string, unknown>;
		if (!Array.isArray(d.cards) || d.cards.length === 0) return null;
		const cards: PendingCube['cards'] = [];
		for (const entry of d.cards) {
			if (!entry || typeof entry !== 'object') return null;
			const c = entry as Record<string, unknown>;
			if (typeof c.card_id !== 'number' || !Number.isFinite(c.card_id)) return null;
			cards.push({
				card_id: c.card_id,
				custom_rarity: typeof c.custom_rarity === 'string' ? c.custom_rarity : null,
				index: typeof c.index === 'number' ? c.index : undefined,
				bundle_parent_index:
					typeof c.bundle_parent_index === 'number' ? c.bundle_parent_index : null,
				is_free: c.is_free === true
			});
		}
		return {
			name: typeof d.name === 'string' ? d.name : undefined,
			description: typeof d.description === 'string' ? d.description : undefined,
			visibility:
				d.visibility === 'public' || d.visibility === 'unlisted' ? d.visibility : undefined,
			cards
		};
	}

	onMount(() => {
		const raw = sessionStorage.getItem('pendingCube');
		if (raw === null) return;
		sessionStorage.removeItem('pendingCube');
		const pending = parsePendingCube(raw);
		if (!pending) return;
		fromBuilder = true;
		cubeName = pending.name ?? null;
		cubeDescription = pending.description ?? null;
		cubeVisibility = pending.visibility ?? null;
		cubeLoading = true;

		(async () => {
			try {
				// Same hydration the cube detail page uses: ids → card bodies.
				const rows = await getCards([...new Set(pending.cards.map((c) => c.card_id))]);
				const byId = new Map(rows.map((row) => [row.id, row]));
				const merged = pending.cards.flatMap((c) => {
					const row = byId.get(c.card_id);
					return row
						? [
								{
									...row,
									index: c.index,
									custom_rarity: c.custom_rarity,
									bundle_parent_index: c.bundle_parent_index ?? null,
									is_free: c.is_free === true
								}
							]
						: [];
				});
				cubeCards = formatCardsFromDatabase(merged);
			} catch (e) {
				cubeError = e instanceof ApiError ? e.message : 'Could not load this cube.';
			} finally {
				cubeLoading = false;
			}
		})();
	});

	// Publishing needs a permanent, email-verified account (server `canPublish`).
	type SessionUser = { isAnonymous?: boolean; emailVerified?: boolean };
	const sessionUser = $derived(authStore.session?.user as SessionUser | undefined);
	const canPublish = $derived(
		!!sessionUser && !sessionUser.isAnonymous && !!sessionUser.emailVerified
	);

	// Canonical origin is fixed (never window.location): the site is also served
	// on workers.dev, and crawlers must be pointed at the custom domain.
	const ORIGIN = 'https://ygo.moriarty-media.uk';
	const DESCRIPTION =
		'Build a Yu-Gi-Oh! cube or start from one in the public library, then draft it with friends in real time: upload a card list, pick Rochester, Winston, Grid or asynchronous drafting, and invite players to a shareable room.';

	// A quiet inline link that carries the app's shared focus + hover states.
	const linkClass = [
		focusRing,
		stateChange,
		'text-[var(--primary)] hover:text-primary-container rounded-sm font-semibold underline underline-offset-2'
	].join(' ');
</script>

<svelte:head>
	<title>YGO Draft — Build, Browse and Draft Yu-Gi-Oh! Cubes</title>
	<meta name="description" content={DESCRIPTION} />
	<link rel="canonical" href="{ORIGIN}/" />

	<meta property="og:title" content="YGO Draft — Build, Browse and Draft Yu-Gi-Oh! Cubes" />
	<meta property="og:description" content={DESCRIPTION} />
	<meta property="og:url" content="{ORIGIN}/" />
	<meta property="og:type" content="website" />
	<meta property="og:image" content="{ORIGIN}/og-image.jpg" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta
		property="og:image:alt"
		content="A deck of Yu-Gi-Oh! cards with a question mark on the back"
	/>
</svelte:head>

<div class="bg-surface min-h-screen">
	<div
		class="max-w-site gap-gutter-xl px-page-margin py-section mx-auto flex flex-col items-center"
	>
		<!-- Landing Page Text -->
		<div class="gap-gutter-md flex max-w-2xl flex-col items-center text-center">
			<h1 class="font-display text-display-lg-mobile md:text-display-lg text-on-surface">
				Welcome to YGO Draft
			</h1>
			<p class="font-body text-body-lg text-on-surface-variant">
				Create your own Yu-Gi-Oh! draft. A cube is your own hand-picked set of cards that players
				draft from instead of opening booster packs — upload yours, choose how you want to draft,
				and invite your friends.
			</p>
		</div>

		<!-- Cube source: a public cube opened by link, or one handed over from the builder. -->
		{#if sourceCubeId || fromBuilder || fromDraftId}
			{#if cubeError}
				<Alert variant="error" title="Couldn't load that cube" class="w-full max-w-xl">
					{cubeError} You can still upload your own cube below.
				</Alert>
			{:else if cubeLoading}
				<div class="flex w-full max-w-xl justify-center">
					<Loading label="Loading the cube…" />
				</div>
			{:else if fromBuilder}
				<p class="font-body text-body-md text-on-surface-variant" data-testid="cube-source-notice">
					{#if cubeName}
						Drafting from <strong class="text-on-surface">{cubeName}</strong>.
					{:else}
						Drafting from the cube you just built.
					{/if}
				</p>
			{:else if fromDraftId}
				{#if draftLoading}
					<div class="flex w-full max-w-xl justify-center">
						<Loading label="Loading your draft's settings…" />
					</div>
				{:else if draftError}
					<Alert
						variant="error"
						title="Couldn't load that draft"
						class="w-full max-w-xl"
						data-testid="from-draft-error"
					>
						{draftError} You can still set up a new draft below.
					</Alert>
				{:else}
					<p class="font-body text-body-md text-on-surface-variant" data-testid="from-draft-notice">
						Loaded the settings from your draft
						{#if cubeName}
							and its cube <strong class="text-on-surface">{cubeName}</strong>.
						{:else}
							.
						{/if}
					</p>
				{/if}
			{:else if cubeName}
				<p class="font-body text-body-md text-on-surface-variant" data-testid="cube-source-notice">
					Drafting from the public cube <strong class="text-on-surface">{cubeName}</strong>.
				</p>
			{/if}
		{/if}

		<div class="gap-gutter-lg flex w-full flex-col items-start justify-center lg:flex-row">
			<!-- Draft Form - using callback prop instead of event -->
			<Card class="w-full max-w-lg">
				<DraftForm
					sourceCubeId={sourceCubeId ?? fromDraftCubeId ?? undefined}
					initialCube={cubeCards ?? undefined}
					initialCubeName={cubeName ?? undefined}
					initialSettings={draftSettings ?? undefined}
					onCubeUploaded={(uploadedCube) => (cube = uploadedCube)}
				/>
			</Card>

			<!-- Cube Preview - only show if authenticated and cube has cards -->
			{#if isAuthenticated && cube.length > 0}
				<Card class="w-full max-w-lg">
					<CardList {cube} eagerCount={4} showYdkDownload={false} showChart={true} />
				</Card>
			{/if}
		</div>

		<!-- Publish entry: publishing is always an explicit, separate action — loading a
		     cube (build, browse or upload) never publishes it. Anonymous/unverified
		     visitors see why they can't publish instead of a failing request. -->
		{#if !authStore.loading}
			<Card class="w-full max-w-xl">
				<div class="gap-gutter-md flex flex-col">
					<div class="gap-gutter-xs flex flex-col">
						<h2 class="font-display text-title-lg text-on-surface">Publish to the library</h2>
						<p class="font-body text-body-md text-on-surface-variant">
							Share your cube so other players can browse it and draft from it.
						</p>
					</div>

					{#if cube.length === 0}
						<p class="font-body text-body-md text-on-surface-variant">
							Load a cube above first — then you can publish it here.
						</p>
					{:else if publishedId}
						<Alert variant="success">
							Published! <a href={resolve('/cubes/[id]', { id: publishedId })} class={linkClass}>
								View it in the library
							</a>.
						</Alert>
					{:else if canPublish}
						{#if showPublish}
							<CubeForm
								name={cubeName ?? ''}
								description={cubeDescription ?? ''}
								visibility={cubeVisibility ?? 'public'}
								cards={processedToCubeInput(cube)}
								onSaved={(id) => {
									// A published cube now lives in the library, so the guard
									// stops warning: `publishedId` clears `isDirty`.
									publishedId = id;
									showPublish = false;
								}}
								onCancel={() => (showPublish = false)}
							/>
						{:else}
							<Button
								variant="secondary"
								icon="package"
								onclick={() => (showPublish = true)}
								data-testid="cube-publish"
							>
								Publish this cube to the library
							</Button>
						{/if}
					{:else if sessionUser?.isAnonymous}
						<Alert variant="info">
							<SignInAction>Sign in</SignInAction> to publish this cube — you'll need a verified email.
						</Alert>
					{:else}
						<Alert variant="info">
							<ResendVerificationAction>Verify your email</ResendVerificationAction> address to publish
							this cube to the public library.
						</Alert>
					{/if}
				</div>
			</Card>
		{/if}

		<!-- What a cube is + how to build one, for a first-time visitor. -->
		<div class="prose prose-headings:font-display w-full max-w-2xl">
			<h2>What is a cube?</h2>
			<p>
				A Yu-Gi-Oh! cube is a custom collection of cards — usually a few hundred — that you assemble
				yourself. Everyone drafts from the cube instead of opening booster packs, so the card pool
				is the same every time and entirely up to you. Rarity can be handled the same way: by
				default the app uses each card's Master Duel rarity, or you can set your own per-card
				rarities.
			</p>
			<p>
				On YGO Draft, everyone drafts in the browser. Create a room from your cube, share the link,
				and players pick their cards in real time — or use an asynchronous draft so everyone can
				take their picks on their own schedule.
			</p>

			<h2>How to build and upload a cube</h2>
			<ol>
				<li>
					<strong>Build the card list.</strong> The easiest way is our
					<a href={resolve('/builder')}>cube builder</a>: search for cards, add them to your cube,
					and set each card's rarity there. Publish the cube to the library, or just save your
					changes.
				</li>
				<li>
					<strong>Choose a draft method.</strong> From your cube, pick Rochester, Winston, Grid or asynchronous
					drafting and set the options. Starting the draft gives you a shareable room link for your players.
				</li>
				<li>
					<strong>Coming from another tool?</strong> Building in the builder is the quick path, but
					you can also upload a cube as a CSV. Download any cube — including one you built here — as
					a CSV from its page in the <a href={resolve('/cubes')}>public library</a>, edit it
					elsewhere, and upload it above.
				</li>
			</ol>
		</div>

		<!-- Cross-links -->
		<nav
			class="gap-gutter-md font-body text-body-md text-on-surface-variant flex flex-wrap items-center justify-center"
			aria-label="More information"
		>
			<a href={resolve('/guides')} class={[linkClass, 'gap-gutter-xs inline-flex items-center']}>
				New to cubes? Read the guides
				<span aria-hidden="true"><Icon name="arrow-right" size="1em" /></span>
			</a>
			<a href={resolve('/cubes')} class={linkClass}>Browse public cubes</a>
		</nav>
	</div>

	<!-- Unsaved-changes confirmation (in-app navigation while the cube is unpublished) -->
	<UnsavedChangesModal
		open={guard.open}
		testIdPrefix="page-unsaved"
		title="Leave this cube?"
		message="This cube isn't published — it only exists in this tab. Leaving will discard it."
		onstay={guard.stay}
		onleave={guard.leave}
	/>
</div>
