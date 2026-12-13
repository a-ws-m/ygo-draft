<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import {
		store as authStore,
		initializeAuth,
		subscribeToAuthChanges,
		signOut,
		deleteAccount
	} from '#lib/stores/authStore.svelte.ts';
	import { resolve } from '$app/paths';
	import PrivacyPolicyModal from '#lib/components/PrivacyPolicyModal.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import 'tippy.js/animations/shift-away.css';
	import ThemeChanger from '#lib/components/ThemeChanger.svelte';
	import Avatar from '#lib/components/Avatar.svelte';
	import ProfileEditor from '#lib/components/ProfileEditor.svelte';
	import { store as themeStore } from '#lib/stores/themeStore.svelte.ts';
	import { setContentColors } from '#lib/utils/setContentColor.svelte.ts';
	import Button from '#lib/ui/Button.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import { heartbeat } from '#lib/api/friends.ts';

	let { children } = $props();
	let showPrivacyPolicy = $state(false);
	let showProfileEditor = $state(false);

	// The session user carries the profile fields at runtime; the client type
	// doesn't know the server's `additionalFields`, so read them through a shape.
	type ProfileUser = {
		name?: string | null;
		handle?: string | null;
		pfp_card_id?: number | null;
		pfp_crop?: unknown;
		isAnonymous?: boolean;
	};
	const profileUser = $derived(authStore.session?.user as ProfileUser | undefined);
	const profileLabel = $derived(
		profileUser?.handle ? `@${profileUser.handle}` : profileUser?.name || 'Account'
	);

	// Presence heartbeat. Pings once when a non-anonymous session exists, then
	// every 60 s. Signed-out visitors never write, and neither do anonymous
	// sessions — a presence row would keep an anonymous user alive in the GDPR
	// sweep, and anonymous accounts cannot hold friends anyway.
	const HEARTBEAT_MS = 60_000;
	const shouldHeartbeat = $derived(!!authStore.session && !profileUser?.isAnonymous);

	$effect(() => {
		if (!shouldHeartbeat) return;
		// Presence is best-effort: a dropped ping must never surface to the user.
		const ping = () => heartbeat().catch(() => {});
		ping();
		const id = setInterval(ping, HEARTBEAT_MS);
		// Cleared on sign-out (session → null) and on layout destroy.
		return () => clearInterval(id);
	});

	function confirmDeleteAccount() {
		if (confirm('Are you sure you want to delete your account? This action cannot be undone.')) {
			deleteAccount();
		}
	}

	function togglePrivacyPolicy() {
		showPrivacyPolicy = !showPrivacyPolicy;
	}

	// `<summary>` can't be the `Button` primitive, so it mirrors the button recipe.
	const summaryPrimary =
		'rounded-base border-ink bg-[var(--primary)] text-on-primary hover:bg-primary-container shadow-ink-sm focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none motion-safe:active:translate-x-px motion-safe:active:translate-y-px inline-flex h-8 cursor-pointer items-center gap-gutter-xs border-2 px-gutter-sm font-body text-label-sm font-semibold transition-[color,background-color,border-color,transform] duration-100 ease-state-change select-none list-none [&::-webkit-details-marker]:hidden';
	const summaryGhost =
		'rounded-base border-transparent text-on-surface hover:bg-surface-container focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none motion-safe:active:translate-x-px motion-safe:active:translate-y-px inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center border-2 transition-[color,background-color,border-color,transform] duration-100 ease-state-change select-none list-none [&::-webkit-details-marker]:hidden';
	const menuPanel =
		'rounded-card border-ink bg-surface-lowest p-gutter-xs shadow-ink-sm absolute right-0 z-20 mt-gutter-sm w-52 border-2';
	const menuItem =
		'gap-gutter-sm rounded-base text-on-surface hover:bg-surface-container focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none flex w-full items-center px-gutter-sm py-gutter-xs font-body text-label-lg transition-colors duration-100 ease-state-change';
	const ghostLink =
		'gap-gutter-xs rounded-base text-on-surface hover:bg-surface-container focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none inline-flex h-8 shrink-0 items-center px-gutter-sm font-body text-label-sm font-semibold transition-colors duration-100 ease-state-change';
	const ghostIconLink =
		'rounded-base text-on-surface hover:bg-surface-container focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none inline-flex h-8 w-8 shrink-0 items-center justify-center transition-colors duration-100 ease-state-change';
	// The profile chip: avatar + handle/name, opens the profile editor.
	const profileChip =
		'gap-gutter-xs rounded-base border-ink bg-surface-lowest text-on-surface hover:bg-surface-container shadow-ink-sm focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none motion-safe:active:translate-x-px motion-safe:active:translate-y-px inline-flex h-8 max-w-44 cursor-pointer items-center border-2 pl-gutter-xs pr-gutter-sm font-body text-label-sm font-semibold transition-[color,background-color,border-color,transform] duration-100 ease-state-change';

	onMount(() => {
		// Initialize auth and subscribe to better-auth's reactive session atom
		initializeAuth();
		const unsubscribe = subscribeToAuthChanges();

		if (typeof window !== 'undefined') {
			const storedUseDark = window.localStorage.getItem('storedUseDark');
			if (storedUseDark) {
				themeStore.useDarkMode = storedUseDark === 'true';
			} else {
				themeStore.useDarkMode = window.matchMedia('(prefers-color-scheme: dark)').matches;
			}
			setContentColors();
		}

		return () => {
			unsubscribe();
		};
	});
</script>

<div class="bg-surface text-on-surface font-body flex min-h-screen flex-col">
	<!-- Auth-dependent chrome, inside the always-rendered tree so it can never
	     gate {@render children()} (prerender must emit the page's own head/body). -->
	{#if authStore.loading}
		<div class="px-page-margin py-gutter-sm flex justify-end" aria-hidden="true">
			<Loading size="sm" />
		</div>
	{:else if authStore.session}
		<header class="border-ink bg-surface-low border-b-2">
			<div
				class="gap-gutter-md px-page-margin py-gutter-sm max-w-site mx-auto flex flex-wrap items-center justify-between"
			>
				<a
					href={resolve('/')}
					class="gap-gutter-sm rounded-base font-display text-title-lg inline-flex items-center text-[var(--primary)] focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none"
				>
					<!-- Show home icon on mobile, text on larger screens -->
					<span class="md:hidden">
						<Icon name="home" size="1rem" />
					</span>
					<span class="hidden md:block">YGO Draft</span>
				</a>
				<div class="gap-gutter-sm flex items-center">
					<!-- Profile chip: avatar + handle/name → opens the profile editor -->
					<button
						onclick={() => (showProfileEditor = true)}
						class={profileChip}
						aria-label="Edit profile"
					>
						<Avatar
							cardId={profileUser?.pfp_card_id ?? null}
							crop={profileUser?.pfp_crop}
							name={profileUser?.handle ?? profileUser?.name}
							size={22}
						/>
						<span class="truncate">{profileLabel}</span>
					</button>

					<!-- Friends / account hub -->
					<a href="/my" class={ghostLink} data-testid="nav-my">
						<span aria-hidden="true"><Icon name="users" size="16" /></span>
						Friends
					</a>

					<!-- Account dropdown using details/summary -->
					<details class="relative">
						<summary class={summaryPrimary}>
							<span aria-hidden="true"><Icon name="user" size="16" /></span>
							Account
						</summary>
						<ul class={menuPanel} role="menu">
							{#if authStore.session.user.email}
								<li
									class="text-on-surface-variant px-gutter-sm py-gutter-xs font-body text-label-sm"
								>
									{authStore.session.user.email}
								</li>
							{/if}
							<li>
								<button onclick={signOut} class={menuItem}>
									<span aria-hidden="true"><Icon name="log-out" size="16" /></span>
									Sign Out
								</button>
							</li>
							<li>
								<button onclick={confirmDeleteAccount} class="{menuItem} text-[var(--error)]">
									<span aria-hidden="true"><Icon name="trash" size="16" /></span>
									Delete Account
								</button>
							</li>
						</ul>
					</details>

					<!-- Privacy Policy - always visible -->
					<Button variant="ghost" size="sm" icon="shield" onclick={togglePrivacyPolicy}>
						Privacy Policy
					</Button>

					<!-- Mobile menu drawer using details/summary -->
					<details class="relative md:hidden">
						<summary class={summaryGhost} aria-label="Menu">
							<Icon name="menu" size="1rem" />
						</summary>
						<ul class={menuPanel} role="menu">
							<li role="menuitem"><ThemeChanger /></li>

							<li role="menuitem">
								<a
									href="https://github.com/a-ws-m/ygo-draft/issues"
									target="_blank"
									class={menuItem}
								>
									<span aria-hidden="true"><Icon name="alert-circle" size="16" /></span>
									Bug reports
								</a>
							</li>
							<li role="menuitem">
								<a href="https://github.com/a-ws-m/ygo-draft" target="_blank" class={menuItem}>
									<span aria-hidden="true"><Icon name="github" size="16" /></span>
									GitHub
								</a>
							</li>
							<li role="menuitem">
								<a href="https://www.buymeacoffee.com/a.ws.m" target="_blank" class={menuItem}>
									<span aria-hidden="true"><Icon name="coffee" size="16" /></span>
									Buy Me A Coffee
								</a>
							</li>
						</ul>
					</details>

					<!-- Desktop navigation options -->
					<div class="gap-gutter-xs hidden items-center md:flex">
						<ThemeChanger />
						<a href="https://github.com/a-ws-m/ygo-draft/issues" target="_blank" class={ghostLink}>
							<span aria-hidden="true"><Icon name="alert-circle" size="16" /></span>
							Bug reports
						</a>
						<a
							href="https://github.com/a-ws-m/ygo-draft"
							target="_blank"
							class={ghostIconLink}
							aria-label="GitHub"
						>
							<Icon name="github" size="16" />
						</a>

						<a
							href="https://www.buymeacoffee.com/a.ws.m"
							target="_blank"
							class="mx-gutter-sm flex items-center"
						>
							<img
								src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png"
								alt="Buy Me A Coffee"
								class="max-w-28"
							/>
						</a>
					</div>
				</div>
			</div>
		</header>
	{/if}

	<!-- Page content. Never gated on auth: the prerendered HTML must carry the
	     page's own <svelte:head> and body for crawlers. -->
	<main class="flex-1">
		{@render children()}
	</main>

	<!-- Public footer: always rendered (never auth-gated) so the prerendered
	     HTML carries crawlable internal links to the guides and /create. -->
	<SiteFooter />

	<!-- Privacy Policy Modal -->
	{#if showPrivacyPolicy}
		<PrivacyPolicyModal onClose={togglePrivacyPolicy} />
	{/if}

	<!-- Profile editor Modal -->
	{#if showProfileEditor}
		<ProfileEditor onClose={() => (showProfileEditor = false)} />
	{/if}
</div>
