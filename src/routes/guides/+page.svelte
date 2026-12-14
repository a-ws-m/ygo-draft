<script lang="ts">
	import { resolve } from '$app/paths';
	import { ORIGIN, guides } from '#lib/content/guides.ts';
	import Card from '#lib/ui/Card.svelte';
	import Icon from '#lib/components/Icon.svelte';

	const TITLE = 'Draft Guides — YGO Draft';
	const DESCRIPTION =
		'Guides to the four Yu-Gi-Oh! cube draft methods: Winston, Rochester, Grid and asynchronous drafting. Setup, how a turn works, and strategy for each.';
</script>

<svelte:head>
	<title>{TITLE}</title>
	<meta name="description" content={DESCRIPTION} />
	<link rel="canonical" href="{ORIGIN}/guides" />
	<meta property="og:title" content={TITLE} />
	<meta property="og:description" content={DESCRIPTION} />
	<meta property="og:url" content="{ORIGIN}/guides" />
	<meta property="og:type" content="article" />
</svelte:head>

<div class="bg-surface">
	<div class="max-w-site px-page-margin py-section mx-auto flex flex-col">
		<header class="gap-gutter-sm mb-section flex max-w-2xl flex-col">
			<h1 class="font-display text-display-lg-mobile text-on-surface md:text-display-lg">
				Draft Guides
			</h1>
			<p class="font-body text-body-lg text-on-surface-variant">
				YGO Draft supports four ways to cube draft. Each guide covers what the method is, how a turn
				works, and a few strategy tips — all of it matching the rules used in the app.
			</p>
		</header>

		<ul class="gap-gutter-lg grid list-none grid-cols-1 sm:grid-cols-2">
			{#each guides as guide (guide.slug)}
				<li>
					<a
						href={resolve('/guides/[slug]', { slug: guide.slug })}
						class="rounded-card block h-full focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none"
					>
						<Card variant="interactive" class="h-full">
							<div class="gap-gutter-sm flex h-full flex-col">
								<span
									class="font-display text-title-lg text-on-surface gap-gutter-xs flex items-center"
								>
									<Icon name="package" size="18" />
									{guide.name} Draft
								</span>
								<p class="font-body text-body-md text-on-surface-variant mb-gutter-xs flex-1">
									{guide.summary}
								</p>
								<span
									class="font-body text-label-lg inline-flex items-center text-[var(--primary)]"
								>
									Read the guide
								</span>
							</div>
						</Card>
					</a>
				</li>
			{/each}
		</ul>
	</div>
</div>
