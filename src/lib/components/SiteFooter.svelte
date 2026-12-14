<script lang="ts">
	import { resolve } from '$app/paths';
	import { guides } from '#lib/content/guides.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import SignInAction from '#lib/components/SignInAction.svelte';

	const linkClass =
		'rounded-base font-body text-label-lg text-on-surface-variant hover:text-on-surface focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none transition-colors w-fit';
	const headingClass = 'font-body text-label-sm text-on-surface-variant mb-gutter-sm uppercase';
</script>

<footer class="border-ink bg-surface-low border-t-2">
	<div
		class="max-w-site px-page-margin py-gutter-lg gap-gutter-xl mx-auto flex flex-wrap justify-between"
	>
		<div class="gap-gutter-xs flex max-w-xs flex-col">
			<span class="font-display text-title-md text-on-surface">YGO Draft</span>
			<p class="font-body text-body-md text-on-surface-variant">
				A free tool for drafting your own Yu-Gi-Oh! cube with friends.
			</p>
			<p class="font-body text-body-md text-on-surface-variant">
				YGO Draft is an unofficial, non-commercial fan project. It is not produced by, endorsed by,
				supported by, or affiliated with Konami, Shueisha, Studio Dice, TV Tokyo or YGOProDeck.
				Yu-Gi-Oh! card names, text and artwork are the property of their respective owners (© Kazuki
				Takahashi / Studio Dice, Shueisha, TV Tokyo, Konami) and are shown only to identify the
				cards used in your drafts. Card data and card images come from the YGOProDeck API; we claim
				no ownership of them and will remove any material on request.
			</p>
		</div>

		<nav aria-label="Site">
			<h2 class={headingClass}>Site</h2>
			<ul class="gap-gutter-xs flex list-none flex-col">
				<li><a href={resolve('/')} class={linkClass}>Home</a></li>
				<li><a href={resolve('/cubes')} class={linkClass}>Browse cubes</a></li>
				<li><a href={resolve('/')} class={linkClass}>Create a draft</a></li>
				<li><a href={resolve('/guides')} class={linkClass}>Draft guides</a></li>
				{#if !authStore.session}
					<li><SignInAction>Sign in</SignInAction></li>
				{/if}
			</ul>
		</nav>

		<nav aria-label="Draft methods">
			<h2 class={headingClass}>Draft methods</h2>
			<ul class="gap-gutter-xs flex list-none flex-col">
				{#each guides as guide (guide.slug)}
					<li>
						<a href={resolve('/guides/[slug]', { slug: guide.slug })} class={linkClass}>
							{guide.name}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
	</div>
</footer>
