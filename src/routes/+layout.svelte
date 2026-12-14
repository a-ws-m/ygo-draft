<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import {
		store as authStore,
		initializeAuth,
		subscribeToAuthChanges
	} from '#lib/stores/authStore.svelte.ts';
	import { resolve } from '$app/paths';
	import { updated } from '$app/state';
	import PrivacyPolicyModal from '#lib/components/PrivacyPolicyModal.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import 'tippy.js/animations/shift-away.css';
	import ThemeChanger from '#lib/components/ThemeChanger.svelte';
	import Avatar from '#lib/components/Avatar.svelte';
	import { initDarkMode } from '#lib/utils/theme.svelte.ts';
	import { initChunkReloadRecovery } from '#lib/utils/chunk-reload.svelte.ts';
	import Button from '#lib/ui/Button.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Toast from '#lib/ui/Toast.svelte';
	import ToastContainer from '#lib/ui/ToastContainer.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import SignInAction from '#lib/components/SignInAction.svelte';
	import { heartbeat } from '#lib/api/friends.ts';
	import { registerServiceWorker } from '#lib/push-client.ts';
	import { armChime } from '#lib/utils/chime.ts';

	let { children } = $props();
	let showPrivacyPolicy = $state(false);
	// Set when the user closes the "new version" notice; the notice also needs
	// `updated.current` (a reactive SvelteKit value) to be true.
	let updateDismissed = $state(false);

	// The session user carries the profile fields at runtime; the client type
	// doesn't know the server's `additionalFields`, so read them through a shape.
	type ProfileUser = {
		name?: string | null;
		pfp_card_id?: number | null;
		pfp_crop?: unknown;
		isAnonymous?: boolean;
	};
	const profileUser = $derived(authStore.session?.user as ProfileUser | undefined);
	const profileLabel = $derived(profileUser?.name || 'Account');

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

	function togglePrivacyPolicy() {
		showPrivacyPolicy = !showPrivacyPolicy;
	}

	// `<summary>` can't be the `Button` primitive, so it mirrors the button recipe.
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
	// The profile chip: avatar + display name, links to the account page.
	const profileChip =
		'gap-gutter-xs rounded-base border-ink bg-surface-lowest text-on-surface hover:bg-surface-container shadow-ink-sm focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none motion-safe:active:translate-x-px motion-safe:active:translate-y-px inline-flex h-8 max-w-44 cursor-pointer items-center border-2 pl-gutter-xs pr-gutter-sm font-body text-label-sm font-semibold transition-[color,background-color,border-color,transform] duration-100 ease-state-change';

	onMount(() => {
		// Initialize auth and subscribe to better-auth's reactive session atom
		initializeAuth();
		const unsubscribe = subscribeToAuthChanges();

		if (typeof window !== 'undefined') {
			initDarkMode();
		}

		// PWA shell: register the pass-through service worker (push + installability).
		// Idempotent and silent — the page works without it.
		void registerServiceWorker();

		// Browsers only start audio after a gesture, so arm the "your turn" chime on
		// the first interaction; it stays silent until then.
		const arm = () => armChime();
		window.addEventListener('pointerdown', arm, { once: true });
		window.addEventListener('keydown', arm, { once: true });

		// Stale-tab recovery: reload once if a lazy chunk from an old build 404s.
		initChunkReloadRecovery();

		return () => {
			unsubscribe();
		};
	});
</script>

<div class="bg-surface text-on-surface font-body flex min-h-screen flex-col">
	<!-- Header: rendered in every auth state, so navigation, the theme switcher
	     and the sign-in prompt are always reachable and the prerendered HTML
	     carries the public links. Only the account slot varies by session; the
	     loading indicator sits inside the header instead of replacing it, so the
	     chrome never pops in once the session resolves. -->
	<header class="border-ink bg-surface-low border-b-2">
		<div
			class="gap-gutter-md px-page-margin py-gutter-sm max-w-site mx-auto flex flex-wrap items-center justify-between"
		>
			<a
				href={resolve('/')}
				aria-label="YGO Draft — home"
				class="gap-gutter-sm rounded-base font-display text-title-lg inline-flex items-center text-[var(--primary)] focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none"
			>
				<!-- Show home icon on mobile, text on larger screens -->
				<span class="md:hidden">
					<Icon name="home" size="1rem" />
				</span>
				<span class="hidden md:block">YGO Draft</span>
			</a>
			<div class="gap-gutter-sm flex items-center">
				{#if authStore.session}
					<!-- Profile chip: avatar + display name → the account page
					     (profile editing, email verification, sign out). -->
					<a href={resolve('/my')} class={profileChip} data-testid="nav-my">
						<Avatar
							cardId={profileUser?.pfp_card_id ?? null}
							crop={profileUser?.pfp_crop}
							name={profileUser?.name}
							size={22}
						/>
						<span class="truncate">{profileLabel}</span>
					</a>
				{:else}
					<!-- Signed out (or auth still resolving): sign in in place. Never
					     `nav-my` here — that testid means a session is established. -->
					<span class="inline-flex" data-testid="nav-signin">
						<SignInAction>Sign in</SignInAction>
					</span>
				{/if}

				{#if authStore.loading}
					<Loading size="sm" />
				{/if}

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
							<a href={resolve('/builder')} class={menuItem} data-testid="nav-builder-mobile">
								<span aria-hidden="true"><Icon name="package" size="16" /></span>
								Build a cube
							</a>
						</li>
						<li role="menuitem">
							<a href={resolve('/cubes')} class={menuItem} data-testid="nav-cubes-mobile">
								<span aria-hidden="true"><Icon name="grid" size="16" /></span>
								Browse cubes
							</a>
						</li>
						<li role="menuitem">
							<a href="https://github.com/a-ws-m/ygo-draft/issues" target="_blank" class={menuItem}>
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
							<a
								href="https://discord.gg/atbNpQ4PVP"
								target="_blank"
								rel="noopener noreferrer"
								class={menuItem}
								data-testid="nav-discord-mobile"
							>
								<span aria-hidden="true"><Icon name="discord" size="16" /></span>
								Discord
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
					<a href={resolve('/builder')} class={ghostLink} data-testid="nav-builder">
						<span aria-hidden="true"><Icon name="package" size="16" /></span>
						Build a cube
					</a>
					<a href={resolve('/cubes')} class={ghostLink} data-testid="nav-cubes">
						<span aria-hidden="true"><Icon name="grid" size="16" /></span>
						Browse cubes
					</a>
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
						href="https://discord.gg/atbNpQ4PVP"
						target="_blank"
						rel="noopener noreferrer"
						class={ghostIconLink}
						aria-label="Discord"
						data-testid="nav-discord"
					>
						<Icon name="discord" size="16" />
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

	<!-- Page content. Never gated on auth: the prerendered HTML must carry the
	     page's own <svelte:head> and body for crawlers. -->
	<main class="flex-1">
		{@render children()}
	</main>

	<!-- Public footer: always rendered (never auth-gated) so the prerendered
	     HTML carries crawlable internal links to the guides and the cube pages. -->
	<SiteFooter />

	<!-- Privacy Policy Modal -->
	{#if showPrivacyPolicy}
		<PrivacyPolicyModal onClose={togglePrivacyPolicy} />
	{/if}

	<!-- A deploy happened while this tab was open. Offer a refresh — never force
	     one: someone mid-draft must not have the page pulled out from under them.
	     `updated.current` is SvelteKit's own "new version detected" signal. -->
	{#if updated.current && !updateDismissed}
		<ToastContainer position="bottom-center">
			<Toast
				variant="info"
				title="A new version is available"
				class="pointer-events-auto"
				ondismiss={() => (updateDismissed = true)}
			>
				<div class="gap-gutter-sm flex flex-wrap items-center justify-between">
					<span>Refresh to get the latest.</span>
					<Button size="sm" onclick={() => location.reload()}>Refresh</Button>
				</div>
			</Toast>
		</ToastContainer>
	{/if}
</div>
