<script lang="ts">
	import DraftForm from '#lib/forms/DraftForm.svelte';
	import CardList from '#lib/components/CardList.svelte';
	import Card from '#lib/ui/Card.svelte';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';

	// Canonical origin is fixed (never window.location): the site is also served
	// on workers.dev, and crawlers must be pointed at the custom domain.
	const ORIGIN = 'https://ygo.moriarty-media.uk';
	const DESCRIPTION =
		'Create and join custom Yu-Gi-Oh! cube drafts with your friends: upload a cube, choose Rochester, Winston, Grid or asynchronous drafting, and draft together in real time.';

	let cube = $state<any[]>([]); // Store the cube data from the form
	let isAuthenticated = $derived(!!authStore.session);

	// Callback function to handle cube uploads
	function handleCubeUploaded(uploadedCube: any[]) {
		cube = uploadedCube;
	}
</script>

<svelte:head>
	<title>YGO Draft — Draft Your Own Yu-Gi-Oh! Cube</title>
	<meta name="description" content={DESCRIPTION} />
	<link rel="canonical" href="{ORIGIN}/" />

	<meta property="og:title" content="YGO Draft — Draft Your Own Yu-Gi-Oh! Cube" />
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
		class="max-w-site gap-gutter-lg px-page-margin py-section mx-auto flex flex-col items-center"
	>
		<!-- Landing Page Text -->
		<div class="gap-gutter-md flex flex-col items-center text-center">
			<h1 class="font-display text-display-lg-mobile md:text-display-lg text-on-surface">
				Welcome to YGO Draft
			</h1>
			<p class="font-body text-body-lg text-on-surface-variant max-w-2xl">
				Create your custom Yu-Gi-Oh! draft experience. Upload your cube, configure your draft
				settings, and start drafting with your friends. Get started by uploading your cube file
				below.
			</p>
		</div>

		<div class="gap-gutter-lg flex w-full flex-col items-start justify-center lg:flex-row">
			<!-- Draft Form - using callback prop instead of event -->
			<Card class="w-full max-w-lg">
				<DraftForm onCubeUploaded={handleCubeUploaded} />
			</Card>

			<!-- Cube Preview - only show if authenticated and cube has cards -->
			{#if isAuthenticated && cube.length > 0}
				<Card class="w-full max-w-lg">
					<CardList {cube} eagerCount={4} showYdkDownload={false} showChart={true} />
				</Card>
			{/if}
		</div>
	</div>
</div>
