<script lang="ts">
	import CubeBuilder from '#lib/components/CubeBuilder.svelte';

	// Fixed canonical origin — the site is also served on workers.dev, so crawlers
	// and the share link must point at the custom domain (never `window.location`).
	const ORIGIN = 'https://ygo.moriarty-media.uk';
	const TITLE = 'Cube Builder — YGO Draft';
	const DESCRIPTION =
		'Build a Yu-Gi-Oh! cube: search for cards and add them, import a CSV or YDK list, or fork a public cube, and watch the composition update live before you publish or draft.';
</script>

<svelte:head>
	<title>{TITLE}</title>
	<meta name="description" content={DESCRIPTION} />
	<link rel="canonical" href="{ORIGIN}/builder" />
	<!-- A tool page with no public content of its own (and an author-only edit
	     mode), so it is deliberately kept out of search indexes. -->
	<meta name="robots" content="noindex" />
</svelte:head>

<CubeBuilder />
