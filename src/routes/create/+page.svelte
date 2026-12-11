<script lang="ts">
	import DraftForm from '#lib/forms/DraftForm.svelte';
	import Card from '#lib/ui/Card.svelte';
	import Pill from '#lib/ui/Pill.svelte';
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
					<strong>Upload the CSV below</strong> — or start from one of the built-in pre-made cubes —
					then choose a draft method and settings. Starting the draft gives you a shareable room link
					for your players.
				</li>
			</ol>
		</div>

		<!-- The cube-creator flow. Sign-in is only required for the create action. -->
		{#if sourceCubeId}
			<p class="font-body text-body-md text-on-surface-variant">Drafting from a published cube.</p>
		{/if}
		<Card class="w-full max-w-xl">
			<DraftForm {sourceCubeId} />
		</Card>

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
