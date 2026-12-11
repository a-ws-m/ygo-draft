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
	import { store as themeStore } from '#lib/stores/themeStore.svelte.ts';
	import { setContentColors } from '#lib/utils/setContentColor.svelte.ts';

	let { children } = $props();
	let showPrivacyPolicy = $state(false);

	function confirmDeleteAccount() {
		if (confirm('Are you sure you want to delete your account? This action cannot be undone.')) {
			deleteAccount();
		}
	}

	function togglePrivacyPolicy() {
		showPrivacyPolicy = !showPrivacyPolicy;
	}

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

<div class="flex min-h-screen flex-col">
	{#if !authStore.loading}
		<!-- Display the navigation bar if user is authenticated -->
		{#if authStore.session}
			<header class="navbar bg-base-200 flex items-center shadow">
				<div class="navbar-start">
					<a href={resolve('/')} class="btn btn-ghost text-primary font-bold">
						<!-- Show home icon on mobile, text on larger screens -->
						<span class="md:hidden">
							<Icon name="home" size="1rem" />
						</span>
						<span class="hidden text-xl md:block">YGO Draft</span>
					</a>
				</div>
				<div class="navbar-end">
					<!-- Account dropdown using details/summary -->
					<details class="dropdown dropdown-end">
						<summary class="btn btn-primary btn-sm m-1">
							<div class="flex items-center">
								<Icon name="user" size="16" class="mr-1" />
								Account
							</div>
						</summary>
						<ul class="menu dropdown-content bg-base-200 rounded-box z-[1] mt-3 w-52 p-2 shadow">
							{#if authStore.session.user.email}
								<li class="menu-title text-base-content/70 px-4 py-2 text-xs">
									{authStore.session.user.email}
								</li>
							{/if}
							<li>
								<button onclick={signOut} class="text-base-content">
									<div class="flex items-center">
										<Icon name="log-out" size="16" class="mr-2" />
										Sign Out
									</div>
								</button>
							</li>
							<li>
								<button onclick={confirmDeleteAccount} class="text-error">
									<div class="flex items-center">
										<Icon name="trash" size="16" class="mr-2" />
										Delete Account
									</div>
								</button>
							</li>
						</ul>
					</details>

					<!-- Privacy Policy - always visible -->
					<button onclick={togglePrivacyPolicy} class="btn btn-ghost btn-sm">
						<div class="flex items-center">
							<Icon name="shield" size="16" class="mr-1" />
							Privacy Policy
						</div>
					</button>

					<!-- Mobile menu drawer using details/summary -->
					<details class="dropdown dropdown-end md:hidden">
						<summary class="btn btn-ghost btn-circle m-1">
							<Icon name="menu" size="1rem" />
						</summary>
						<ul
							class="menu menu-sm dropdown-content bg-base-200 rounded-box z-[1] mt-3 w-52 p-2 shadow"
							role="menu"
						>
							<li role="menuitem"><ThemeChanger /></li>

							<li role="menuitem">
								<a href="https://github.com/a-ws-m/ygo-draft/issues" target="_blank">
									<div class="flex items-center">
										<Icon name="alert-circle" size="16" class="mr-2" />
										Bug reports
									</div>
								</a>
							</li>
							<li role="menuitem">
								<a href="https://github.com/a-ws-m/ygo-draft" target="_blank">
									<div class="flex items-center">
										<Icon name="github" size="16" class="mr-2" />
										GitHub
									</div>
								</a>
							</li>
							<li role="menuitem">
								<a href="https://www.buymeacoffee.com/a.ws.m" target="_blank">
									<div class="flex items-center">
										<Icon name="coffee" size="16" class="mr-2" />
										Buy Me A Coffee
									</div>
								</a>
							</li>
						</ul>
					</details>

					<!-- Desktop navigation options -->
					<div class="hidden items-center md:flex">
						<ThemeChanger />
						<a
							href="https://github.com/a-ws-m/ygo-draft/issues"
							target="_blank"
							class="btn btn-ghost btn-sm"
						>
							<div class="flex items-center">
								<Icon name="alert-circle" size="16" class="mr-1" />
								Bug reports
							</div>
						</a>
						<a
							href="https://github.com/a-ws-m/ygo-draft"
							target="_blank"
							class="btn btn-ghost btn-circle"
							aria-label="GitHub"
						>
							<Icon name="github" size="16" />
						</a>

						<a
							href="https://www.buymeacoffee.com/a.ws.m"
							target="_blank"
							class="mx-2 flex items-center"
						>
							<img
								src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png"
								alt="Buy Me A Coffee"
								class="max-w-28"
							/>
						</a>
					</div>
				</div>
			</header>
		{/if}

		<!-- Render the page content -->
		<main class="flex-1">
			{@render children()}
		</main>

		<!-- Privacy Policy Modal -->
		{#if showPrivacyPolicy}
			<PrivacyPolicyModal onClose={togglePrivacyPolicy} />
		{/if}

		<!-- Footer could go here -->
	{:else}
		<!-- Loading state -->
		<div class="flex h-screen w-full items-center justify-center">
			<Icon name="loader" size="48" class="text-primary animate-spin" />
		</div>
	{/if}
</div>
