<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';
	import { ApiError, favouriteCube, getCards, upvoteCube } from '#lib/api/index.ts';
	import { formatCardsFromDatabase } from '#lib/services/cardService.ts';
	import { downloadCubeCsv } from '#lib/utils/cubeProcessor.ts';
	import { cardImageUrl } from '#lib/card-image.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import CardList from '#lib/components/CardList.svelte';
	import CardChart from '#lib/components/CardChart.svelte';
	import CubeForm from '#lib/components/CubeForm.svelte';
	import Card from '#lib/ui/Card.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Pill from '#lib/ui/Pill.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import SignInAction from '#lib/components/SignInAction.svelte';
	import { focusRing, stateChange } from '#lib/ui/shared.ts';

	// Fixed canonical origin — the site is also served on workers.dev, so
	// crawlers and the share link must point at the custom domain.
	const ORIGIN = 'https://ygo.moriarty-media.uk';
	const DESC_MAX = 160;

	let { data }: PageProps = $props();
	const cube = $derived(data.cube);

	// Verified = a permanent, email-verified account; upvoting requires one.
	// Favourites are a private bookmark, so any signed-in session may toggle one.
	type SessionUser = { isAnonymous?: boolean; emailVerified?: boolean };
	const sessionUser = $derived(authStore.session?.user as SessionUser | undefined);
	const signedIn = $derived(!!sessionUser);
	const verified = $derived(
		!!sessionUser && !sessionUser.isAnonymous && !!sessionUser.emailVerified
	);

	// Optimistic overrides — null until a control toggles, so the SSR'd server
	// state stays the source of truth until then. Each override carries the cube
	// id it belongs to, so navigating to another cube leaves it inert (no reset
	// effect needed).
	let upvoteOverride = $state<{ id: string; upvoted: boolean; count: number } | null>(null);
	let favouriteOverride = $state<{ id: string; favourited: boolean } | null>(null);
	const upvoted = $derived(
		upvoteOverride && upvoteOverride.id === cube.id ? upvoteOverride.upvoted : cube.has_upvoted
	);
	const upvotes = $derived(
		upvoteOverride && upvoteOverride.id === cube.id ? upvoteOverride.count : cube.upvotes
	);
	const favourited = $derived(
		favouriteOverride && favouriteOverride.id === cube.id
			? favouriteOverride.favourited
			: cube.has_favourited
	);

	let upvoting = $state(false);
	let favouriting = $state(false);
	let copied = $state(false);

	// Import: open the shared form prefilled with this cube's cards, then publish
	// it as a new cube authored by the viewer (duplicate warning still applies).
	let showImport = $state(false);
	let importedId = $state<string | null>(null);

	// Deterministic ISO date (no locale/ICU drift across SSR + hydration).
	const created = $derived(new Date(cube.created_at * 1000).toISOString().slice(0, 10));

	const author = $derived(cube.author_name ?? 'Unknown author');

	const title = $derived(`${cube.name} — Yu-Gi-Oh! Cube — YGO Draft`);
	const description = $derived.by(() => {
		const text = cube.description?.trim();
		if (text) return text.length > DESC_MAX ? `${text.slice(0, DESC_MAX - 1).trimEnd()}…` : text;
		return `${cube.card_count ?? 0} cards by ${author}. A Yu-Gi-Oh! cube you can draft on YGO Draft.`;
	});
	const canonical = $derived(`${ORIGIN}/cubes/${cube.id}`);
	const ogImage = $derived(
		cube.cards.length ? cardImageUrl(cube.cards[0].card_id) : `${ORIGIN}/og-image.jpg`
	);

	// Card bodies hydrate on the client — the SSR'd cube carries only ids — then
	// render through the same formatter the rest of the app uses. Duplicate ids
	// (a card played more than once) expand to one entry per blob row.
	let cards = $state<any[] | null>(null);
	let cardsError = $state<string | null>(null);

	$effect(() => {
		const entries = cube.cards;
		let cancelled = false;
		cards = null;
		cardsError = null;

		(async () => {
			try {
				const rows = await getCards([...new Set(entries.map((c) => c.card_id))]);
				if (cancelled) return;
				const byId = new Map(rows.map((row) => [row.id, row]));
				const merged = [...entries]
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
				cards = formatCardsFromDatabase(merged);
			} catch (e) {
				if (!cancelled)
					cardsError = e instanceof ApiError ? e.message : 'Could not load the cards.';
			}
		})();

		return () => {
			cancelled = true;
		};
	});

	async function toggleUpvote() {
		if (upvoting || !verified) return;
		const prev = { upvoted, count: upvotes };
		upvoting = true;
		upvoteOverride = {
			id: cube.id,
			upvoted: !prev.upvoted,
			count: prev.count + (prev.upvoted ? -1 : 1)
		};
		try {
			upvoteOverride = { id: cube.id, ...(await upvoteCube(cube.id)) };
		} catch {
			upvoteOverride = { id: cube.id, ...prev };
		} finally {
			upvoting = false;
		}
	}

	async function toggleFavourite() {
		if (favouriting || !signedIn) return;
		const prev = favourited;
		favouriting = true;
		favouriteOverride = { id: cube.id, favourited: !prev };
		try {
			favouriteOverride = { id: cube.id, favourited: (await favouriteCube(cube.id)).favourited };
		} catch {
			favouriteOverride = { id: cube.id, favourited: prev };
		} finally {
			favouriting = false;
		}
	}

	async function copyLink() {
		try {
			await navigator.clipboard.writeText(canonical);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			/* clipboard unavailable (insecure context / denied) — the URL is in the bar */
		}
	}

	// The primary CTA is an anchor (crawlable internal link), so it mirrors the
	// `Button` primary recipe rather than using the primitive.
	const primaryCta = [
		focusRing,
		stateChange,
		'shadow-ink-sm rounded-base border-ink bg-[var(--primary)] text-on-primary hover:bg-primary-container font-body inline-flex h-11 shrink-0 items-center justify-center gap-gutter-sm border-2 px-gutter-lg text-label-lg font-semibold whitespace-nowrap select-none'
	].join(' ');

	const starButton = [
		focusRing,
		stateChange,
		'rounded-base border-outline-variant text-on-surface-variant inline-flex h-10 w-10 shrink-0 items-center justify-center border hover:text-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50'
	].join(' ');

	const linkClass = [
		focusRing,
		'text-[var(--primary)] hover:text-primary-container rounded-sm font-semibold underline underline-offset-2'
	].join(' ');
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={canonical} />
	<meta property="og:type" content="article" />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={canonical} />
	<meta property="og:image" content={ogImage} />
	{#if cube.visibility !== 'public'}
		<meta name="robots" content="noindex" />
	{/if}
</svelte:head>

<!-- `min-h-dvh` keeps the footer below the fold while the cards load, so the
     footer does not jump when the grid replaces the loading state (CLS). -->
<div class="bg-surface min-h-dvh" data-testid="cube-detail">
	<div class="max-w-site px-page-margin py-section mx-auto flex flex-col">
		<a
			href={resolve('/cubes')}
			class="rounded-base font-body text-label-lg text-on-surface-variant hover:text-on-surface gap-gutter-xs inline-flex w-fit items-center transition-colors {focusRing}"
		>
			<Icon name="arrow-down" size="16" class="rotate-90" />
			All cubes
		</a>

		<header class="mt-gutter-lg">
			<div class="gap-gutter-lg flex flex-col lg:flex-row lg:items-start lg:justify-between">
				<div class="gap-gutter-sm flex min-w-0 flex-col lg:flex-1">
					{#if cube.visibility !== 'public'}
						<Pill variant="muted">Unlisted cube</Pill>
					{/if}
					<h1
						class="font-display text-display-lg-mobile text-on-surface md:text-display-lg"
						data-testid="cube-name"
					>
						{cube.name}
					</h1>
					<p class="font-body text-body-lg text-on-surface-variant" data-testid="cube-author">
						{author}
					</p>
					<!-- Untrusted plain text: rendered as text (never {@html}), with
					     pre-line so the textarea's blank lines survive as paragraphs. -->
					{#if cube.description.trim()}
						<p
							class="font-body text-body-lg text-on-surface-variant max-w-2xl whitespace-pre-line"
							data-testid="cube-description"
						>
							{cube.description.trim()}
						</p>
					{/if}
					<div class="gap-gutter-xs mt-gutter-xs flex flex-wrap">
						<Pill variant="muted" data-testid="cube-card-count">{cube.card_count ?? 0} cards</Pill>
						<Pill variant="muted">{created}</Pill>
						<Pill variant="muted" data-testid="cube-upvotes">{upvotes} upvotes</Pill>
						<Pill variant="muted" data-testid="cube-uses">{cube.uses} drafts</Pill>
					</div>
				</div>

				<div class="gap-gutter-md flex shrink-0 flex-col">
					<div
						class="gap-gutter-md flex flex-col sm:flex-row sm:flex-wrap sm:items-center lg:flex-col lg:items-end"
					>
						<a href={resolve(`/?cube=${cube.id}`)} class={primaryCta} data-testid="cube-draft-cta">
							<Icon name="play-circle" size="1em" />
							Draft this cube
						</a>

						<div class="gap-gutter-sm flex flex-wrap items-center">
							{#if verified}
								<Button
									variant={upvoted ? 'primary' : 'secondary'}
									size="sm"
									icon="zap"
									loading={upvoting}
									aria-pressed={upvoted}
									onclick={toggleUpvote}
									data-testid="cube-upvote"
								>
									{upvoted ? 'Upvoted' : 'Upvote'}
								</Button>
							{/if}

							{#if signedIn}
								<button
									type="button"
									class={[
										starButton,
										favourited ? 'border-[var(--primary)] text-[var(--primary)]' : ''
									]}
									aria-pressed={favourited}
									aria-label={favourited
										? `Remove ${cube.name} from favourites`
										: `Add ${cube.name} to favourites`}
									disabled={favouriting}
									onclick={toggleFavourite}
									data-testid="cube-favourite"
								>
									<Icon name="star" size="1em" class={favourited ? 'fill-current' : ''} />
								</button>
							{/if}

							<Button
								variant="ghost"
								size="sm"
								icon="clipboard"
								onclick={copyLink}
								data-testid="cube-share"
							>
								{copied ? 'Copied!' : 'Copy link'}
							</Button>

							<Button
								variant="ghost"
								size="sm"
								icon="download"
								disabled={!cards?.length}
								onclick={() =>
									cards &&
									downloadCubeCsv(
										cards.filter((c) => !c.isFree && c.bundle_parent_index == null),
										cube.name
									)}
								data-testid="cube-download-csv"
							>
								Download CSV
							</Button>

							<Button
								variant="secondary"
								size="sm"
								icon="download"
								onclick={() => (showImport = true)}
								data-testid="cube-import"
							>
								Import / copy to my cubes
							</Button>
						</div>
					</div>

					<!-- Gates for anonymous/unverified visitors: informational, so they
					     sit below the actions (capped) rather than widening the button row. -->
					{#if !verified || !signedIn}
						<div
							class="gap-gutter-xs font-body text-label-sm text-on-surface-variant flex max-w-xs flex-col lg:self-end"
						>
							{#if !verified}
								<span data-testid="cube-upvote">
									<SignInAction>Sign in</SignInAction> to upvote — you'll need a verified email.
								</span>
							{/if}
							{#if !signedIn}
								<span data-testid="cube-favourite">
									<SignInAction>Sign in</SignInAction> to save favourites.
								</span>
							{/if}
						</div>
					{/if}
				</div>
			</div>
		</header>

		{#if importedId}
			<Alert variant="success" class="mt-gutter-lg">
				Copied to your cubes. <a
					href={resolve('/cubes/[id]', { id: importedId })}
					class={linkClass}
				>
					View your copy
				</a>.
			</Alert>
		{/if}

		<section class="mt-section flex flex-col">
			{#if cardsError}
				<Alert variant="error" title="Couldn't load the cards">{cardsError}</Alert>
			{:else if cards === null}
				<div class="py-section flex justify-center">
					<Loading label="Loading the card list…" />
				</div>
			{:else if cards.length === 0}
				<Alert variant="info">This cube has no cards yet.</Alert>
			{:else}
				<CardChart cube={cards} />
				<Card class="mt-gutter-lg">
					<CardList cube={cards} border={false} />
				</Card>
			{/if}
		</section>

		<!-- Import: publish this cube's cards as a new cube of your own. -->
		<Modal bind:open={showImport} title="Import this cube" size="lg">
			{#if showImport}
				<CubeForm
					name={cube.name}
					description={cube.description}
					cards={cube.cards}
					onSaved={(id) => {
						importedId = id;
						showImport = false;
					}}
					onCancel={() => (showImport = false)}
				/>
			{/if}
		</Modal>
	</div>
</div>
