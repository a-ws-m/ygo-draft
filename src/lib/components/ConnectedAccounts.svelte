<script lang="ts">
	import { page } from '$app/state';
	import { browser } from '$app/env';
	import Panel from '#lib/ui/Panel.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import {
		store as authStore,
		connectDiscord,
		listLinkedAccounts,
		unlinkAccount,
		type LinkedAccount
	} from '#lib/stores/authStore.svelte.ts';

	// The badge showing *which* providers sign you in, and the entry point for
	// connecting Discord to the current account. Works for a guest too: the
	// store's `connectDiscord` runs the upgrade path for an anonymous session, so
	// the session becomes permanent and their drafts/cubes/favourites migrate.

	// The session user carries `isAnonymous`.
	type SessionUser = { isAnonymous?: boolean; email?: string | null };
	const sessionUser = $derived(authStore.session?.user as SessionUser | undefined);
	const isAnonymous = $derived(!!sessionUser?.isAnonymous);

	// `/my` sets `prerender = false`, but `url.searchParams` still throws during
	// the prerender pass, so read it client-side only. The link result rides the
	// URL back from the provider callback.
	const connectParam = $derived(browser ? page.url.searchParams.get('connect') : null);
	const connectedParam = $derived(browser ? page.url.searchParams.get('connected') : null);
	const errorParam = $derived(browser ? page.url.searchParams.get('error') : null);

	let accounts = $state<LinkedAccount[]>([]);
	let loading = $state(true);
	let busy = $state(false);
	let actionError = $state<string | null>(null);
	// Run the `?connect=discord` auto-flow at most once per page load. A plain
	// (non-reactive) flag, so setting it doesn't re-trigger the effect.
	let autoStarted = false;

	const discord = $derived(accounts.find((a) => a.providerId === 'discord') ?? null);
	const github = $derived(accounts.find((a) => a.providerId === 'github') ?? null);
	// better-auth refuses to unlink a user's only account.
	const canUnlink = $derived(accounts.length > 1);
	const successMessage = $derived(connectedParam === 'discord' ? 'Discord is connected.' : null);
	const linkError = $derived(errorParam ? describeLinkError(errorParam) : null);
	// Discord is the only provider you can connect from here; GitHub is a plain
	// sign-in method.
	const providers = $derived([
		{ id: 'discord' as const, label: 'Discord', icon: 'discord' as const, account: discord },
		{ id: 'github' as const, label: 'GitHub', icon: 'github-mark' as const, account: github }
	]);

	$effect(() => {
		if (isAnonymous || !authStore.session) {
			accounts = [];
			loading = false;
			return;
		}
		void load();
	});

	// Auto-run the connect flow when arriving with `?connect=discord`: the bot
	// link (an already-signed-in visitor), or the return leg of a sign-in that
	// carried the intent (see `signInWithProvider`). The store's in-flight guard
	// prevents a second redirect if the store helper is completing it too.
	$effect(() => {
		if (autoStarted || connectParam !== 'discord') return;
		if (isAnonymous) {
			autoStarted = true;
			void runConnect();
			return;
		}
		if (!authStore.session || loading) return;
		autoStarted = true;
		if (!discord) void runConnect();
	});

	async function load() {
		loading = true;
		const r = await listLinkedAccounts();
		if (r.success) accounts = r.data;
		else actionError = 'Could not load your connected accounts. Please reload the page.';
		loading = false;
	}

	async function runConnect() {
		busy = true;
		actionError = null;
		const r = await connectDiscord();
		if (!r.success) actionError = describeConnectFailure(r.error);
		busy = false;
	}

	async function disconnect(account: LinkedAccount) {
		busy = true;
		actionError = null;
		const r = await unlinkAccount(account.id);
		if (r.success) await load();
		else
			actionError =
				r.error instanceof Error && r.error.message
					? r.error.message
					: 'Could not disconnect that account. Please try again.';
		busy = false;
	}

	// Link refusals come back as `?error=<code>` on the redirect (the client call
	// itself only fails pre-OAuth). Describe each in plain language.
	function describeLinkError(code: string): string {
		switch (code) {
			case 'email_does_not_match': {
				const email = sessionUser?.email;
				return email
					? `Discord's email doesn't match the email on this account (${email}). To connect it, use the same email on both.`
					: "Discord's email doesn't match the email on this account. Use the same email on both to connect.";
			}
			case 'account_already_linked_to_different_user':
				return 'That Discord account is already linked to a different YGO Draft account.';
			case 'unable_to_link_account':
				return 'Could not connect Discord to this account. Try again, or sign in with Discord instead.';
			default:
				return 'Could not connect Discord. Please try again.';
		}
	}

	function describeConnectFailure(error: unknown): string {
		const message = error instanceof Error ? error.message : '';
		if (message.includes('already'))
			return 'That Discord account is already linked to a different account.';
		return 'Could not start the Discord connection. Please try again.';
	}
</script>

<Panel title="Connected accounts" data-testid="connected-accounts">
	<div class="gap-gutter-md flex flex-col">
		{#if linkError}
			<Alert variant="error" title="Couldn't connect Discord" data-testid="connect-error">
				{linkError}
			</Alert>
		{:else if successMessage}
			<Alert variant="success" data-testid="connect-success">{successMessage}</Alert>
		{/if}
		{#if actionError}
			<Alert variant="error">{actionError}</Alert>
		{/if}

		{#if isAnonymous}
			<p class="text-body-md text-on-surface-variant">
				Connect Discord to make this a permanent account — your drafts, cubes and favourites come
				with you, and you can sign back in with Discord any time.
			</p>
			<div>
				<Button
					variant="secondary"
					icon="discord"
					loading={busy}
					onclick={runConnect}
					data-testid="connect-discord"
				>
					Connect Discord
				</Button>
			</div>
		{:else}
			<p class="text-body-md text-on-surface-variant">
				Sign in with a connected account and you'll come back to this profile.
			</p>
			{#if loading}
				<div class="py-gutter-md flex justify-center">
					<Loading label="Loading your accounts…" />
				</div>
			{:else}
				<ul class="gap-gutter-sm flex list-none flex-col">
					{#each providers as p (p.id)}
						<li
							data-testid={`connected-${p.id}`}
							class="rounded-base border-outline-variant bg-surface-lowest gap-gutter-sm p-gutter-sm flex items-center border"
						>
							<span class="text-on-surface shrink-0" aria-hidden="true"
								><Icon name={p.icon} size="1.25em" /></span
							>
							<span class="text-label-lg text-on-surface flex-1">{p.label}</span>
							{#if p.account}
								<Badge variant="success" size="sm">Connected</Badge>
								{#if canUnlink}
									<Button
										size="sm"
										variant="ghost"
										loading={busy}
										onclick={() => p.account && disconnect(p.account)}
										data-testid={`disconnect-${p.id}`}
									>
										Disconnect
									</Button>
								{/if}
							{:else if p.id === 'discord'}
								<Button
									size="sm"
									variant="secondary"
									loading={busy}
									onclick={runConnect}
									data-testid="connect-discord"
								>
									Connect
								</Button>
							{:else}
								<span class="text-label-sm text-on-surface-variant">Not connected</span>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</div>
</Panel>
