<script lang="ts">
	import DraftForm from '#lib/forms/DraftForm.svelte';
	import CubeForm, { processedToCubeInput } from '#lib/components/CubeForm.svelte';
	import { ApiError, getCards, getCube } from '#lib/api/index.ts';
	import { formatCardsFromDatabase } from '#lib/services/cardService.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import Card from '#lib/ui/Card.svelte';
	import Pill from '#lib/ui/Pill.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { focusRing, stateChange } from '#lib/ui/shared.ts';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { browser } from '$app/env';

	// Set when arriving from a published cube's "Draft this cube" link.
	// `url.searchParams` throws during prerender, so read it client-side only.
	const sourceCubeId = $derived(
		browser ? (page.url.searchParams.get('cube') ?? undefined) : undefined
	);

	// The cube the visitor loaded into the draft form, then optionally publishes.
	let loadedCube = $state<any[] | null>(null);
	let showPublish = $state(false);
	let publishedId = $state<string | null>(null);

	// `?cube=<id>`: fetch the cube and hydrate its cards so the form can start
	// from it. Any failure leaves the plain upload form — never a dead form.
	let cubeCards = $state<any[] | null>(null);
	let cubeName = $state<string | null>(null);
	let cubeError = $state<string | null>(null);
	let cubeLoading = $state(false);

	$effect(() => {
		const id = sourceCubeId;
		if (!id) return;
		let cancelled = false;
		cubeLoading = true;
		cubeCards = null;
		cubeName = null;
		cubeError = null;

		(async () => {
			try {
				const cube = await getCube(id);
				if (cancelled) return;
				// Unlisted cubes stay reachable by link but are not draftable here.
				if (cube.visibility !== 'public') {
					cubeError = `“${cube.name}” isn't a public cube, so it can't be drafted from the library.`;
					return;
				}
				// Same hydration the cube detail page uses: ids → card bodies.
				const rows = await getCards([...new Set(cube.cards.map((c) => c.card_id))]);
				if (cancelled) return;
				const byId = new Map(rows.map((row) => [row.id, row]));
				const merged = [...cube.cards]
					.sort((a, b) => a.index - b.index)
					.flatMap((c) => {
						const row = byId.get(c.card_id);
						return row ? [{ ...row, custom_rarity: c.custom_rarity ?? null }] : [];
					});
				cubeCards = formatCardsFromDatabase(merged);
				cubeName = cube.name;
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
		'Build a Yu-Gi-Oh! cube and start a draft: upload your card list as a CSV, pick Rochester, Winston, Grid or asynchronous drafting, then invite players to a shareable room.';

	// A quiet inline link that carries the app's shared focus + hover states.
	const linkClass = [
		focusRing,
		stateChange,
		'text-[var(--primary)] hover:text-primary-container rounded-sm font-semibold underline underline-offset-2'
	].join(' ');
</script>

<svelte:head>
	<title>Create a Yu-Gi-Oh! Cube Draft — YGO Draft</title>
	<meta name="description" content={DESCRIPTION} />
	<link rel="canonical" href="{ORIGIN}/create" />
</svelte:head>

<div class="bg-surface min-h-screen">
	<div
		class="max-w-site px-page-margin py-section gap-gutter-xl mx-auto flex flex-col items-center"
	>
		<!-- Intro -->
		<header class="gap-gutter-md flex max-w-2xl flex-col items-center text-center">
			<Pill variant="primary">Cube Creator</Pill>
			<h1 class="font-display text-display-lg-mobile text-on-surface md:text-display-lg">
				Create a Yu-Gi-Oh! cube draft
			</h1>
			<p class="font-body text-body-lg text-on-surface-variant">
				A cube is your own hand-picked set of Yu-Gi-Oh! cards that players draft from instead of
				opening booster packs. Upload yours, choose how you want to draft, and invite your friends.
			</p>
		</header>

		<!-- What a cube is + how to build one -->
		<div
			class="prose prose-headings:font-display prose-headings:text-on-surface prose-p:text-on-surface-variant prose-li:text-on-surface-variant prose-strong:text-on-surface prose-a:text-[var(--primary)] w-full max-w-2xl"
		>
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
					<strong>Build the card list.</strong> The easiest way is the
					<a href="https://ygoprodeck.com/cube/" target="_blank" rel="noopener noreferrer">
						YGOProdeck cube builder</a
					>: search for cards, add them to your cube, and save it.
				</li>
				<li><strong>Download the cube as a CSV file.</strong></li>
				<li>
					<strong>Optional — add rarities.</strong> Add a fifth column to the CSV with
					<em>Common</em>, <em>Rare</em>, <em>Super Rare</em> or <em>Ultra Rare</em> (or the short
					forms <em>c</em>, <em>r</em>, <em>sr</em>, <em>ur</em>) to set each card's rarity for
					rarity-based drafting.
				</li>
				<li>
					<strong>Upload the CSV below</strong> — or browse the
					<a href={resolve('/cubes')}>public cube library</a> and start from one of those cubes — then
					choose a draft method and settings. Starting the draft gives you a shareable room link for
					your players.
				</li>
			</ol>
		</div>

		<!-- The cube-creator flow. Sign-in is only required for the create action. -->
		{#if sourceCubeId}
			{#if cubeError}
				<Alert variant="error" title="Couldn't load that cube" class="w-full max-w-xl">
					{cubeError} You can still upload your own cube below.
				</Alert>
			{:else if cubeLoading}
				<div class="flex w-full max-w-xl justify-center">
					<Loading label="Loading the cube…" />
				</div>
			{:else if cubeName}
				<p class="font-body text-body-md text-on-surface-variant" data-testid="cube-source-notice">
					Drafting from the public cube <strong class="text-on-surface">{cubeName}</strong>.
				</p>
			{/if}
		{/if}
		<Card class="w-full max-w-xl">
			<DraftForm
				{sourceCubeId}
				initialCube={cubeCards ?? undefined}
				onCubeUploaded={(cube) => (loadedCube = cube)}
			/>
		</Card>

		<!-- Publish entry: appears once a cube is loaded. Anonymous/unverified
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

					{#if !loadedCube}
						<p class="font-body text-body-md text-on-surface-variant">
							Upload a cube above to publish it to the library.
						</p>
					{:else if publishedId}
						<Alert variant="success">
							Published! <a href="/cubes/{publishedId}" class={linkClass}>View it in the library</a
							>.
						</Alert>
					{:else if canPublish}
						{#if showPublish}
							<CubeForm
								cards={processedToCubeInput(loadedCube)}
								onSaved={(id) => {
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
							Sign in with a free account to publish this cube to the public library.
						</Alert>
					{:else}
						<Alert variant="info">
							Verify your email address to publish this cube to the public library.
						</Alert>
					{/if}
				</div>
			</Card>
		{/if}

		<!-- Cross-links -->
		<nav
			class="gap-gutter-md font-body text-body-md text-on-surface-variant flex flex-wrap items-center justify-center"
			aria-label="More information"
		>
			<a href={resolve('/guides')} class={[linkClass, 'gap-gutter-xs inline-flex items-center']}>
				New to cubes? Read the guides
				<span aria-hidden="true"><Icon name="arrow-right" size="1em" /></span>
			</a>
			<a href={resolve('/')} class={linkClass}>Back to home</a>
		</nav>
	</div>
</div>
