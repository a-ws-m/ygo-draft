<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';
	import { guides } from '#lib/content/guides.ts';
	import Icon from '#lib/components/Icon.svelte';

	let { data }: PageProps = $props();

	const others = $derived(guides.filter((g) => g.slug !== data.guide.slug));
</script>

<svelte:head>
	<title>{data.guide.title}</title>
	<meta name="description" content={data.guide.description} />
	<link rel="canonical" href="{data.origin}/guides/{data.guide.slug}" />
	<meta property="og:title" content={data.guide.title} />
	<meta property="og:description" content={data.guide.description} />
	<meta property="og:url" content="{data.origin}/guides/{data.guide.slug}" />
	<meta property="og:type" content="article" />
</svelte:head>

<div class="bg-surface">
	<article class="px-page-margin py-section mx-auto flex max-w-3xl flex-col">
		<a
			href={resolve('/guides')}
			class="rounded-base font-body text-label-lg text-on-surface-variant hover:text-on-surface mb-gutter-md gap-gutter-xs inline-flex w-fit items-center transition-colors focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none"
		>
			<Icon name="arrow-down" size="16" class="rotate-90" />
			All draft guides
		</a>

		<h1 class="font-display text-display-lg-mobile text-on-surface mb-gutter-sm md:text-display-lg">
			{data.guide.name} Draft
		</h1>
		<p class="font-body text-body-lg text-on-surface-variant mb-section">{data.guide.lead}</p>

		<div class="prose prose-sm max-w-none">
			{#each data.guide.blocks as block, i (i)}
				{#if block.kind === 'h2'}
					<h2>{block.text}</h2>
				{:else if block.kind === 'p'}
					<p>{block.text}</p>
				{:else}
					<ol>
						{#each block.items as item, j (j)}
							<li>{item}</li>
						{/each}
					</ol>
				{/if}
			{/each}
		</div>

		<nav
			aria-label="Other draft guides"
			class="border-outline-variant mt-section pt-gutter-lg border-t"
		>
			<h2 class="font-body text-label-sm text-on-surface-variant mb-gutter-sm uppercase">
				Other draft methods
			</h2>
			<ul class="gap-gutter-sm flex list-none flex-wrap">
				{#each others as guide (guide.slug)}
					<li>
						<a
							href={resolve('/guides/[slug]', { slug: guide.slug })}
							class="rounded-base border-outline-variant bg-surface-low hover:bg-surface-container font-body text-label-lg text-on-surface gap-gutter-xs px-gutter-sm py-gutter-xs inline-flex items-center border transition-colors focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none"
						>
							{guide.name} Draft
						</a>
					</li>
				{/each}
			</ul>
		</nav>
	</article>
</div>
