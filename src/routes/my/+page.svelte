<script lang="ts">
	import { ApiError } from '#lib/api/index.ts';
	import {
		getFriends,
		sendFriendRequest,
		respondToFriend,
		type FriendsResponse
	} from '#lib/api/friends.ts';
	import { store as authStore, resendVerificationEmail } from '#lib/stores/authStore.svelte.ts';
	import Avatar from '#lib/components/Avatar.svelte';
	import LoginPrompt from '#lib/components/LoginPrompt.svelte';
	import Panel from '#lib/ui/Panel.svelte';
	import Card from '#lib/ui/Card.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Pill from '#lib/ui/Pill.svelte';
	import Tabs from '#lib/ui/Tabs.svelte';

	// The client session type doesn't know the server's extra fields, so read the
	// verification flags through a shape (mirrors the root layout and `/cubes`).
	type SessionUser = {
		isAnonymous?: boolean;
		emailVerified?: boolean;
		email?: string | null;
	};
	const sessionUser = $derived(authStore.session?.user as SessionUser | undefined);
	const signedIn = $derived(!!authStore.session);
	// Friends need a verified account — same check as `canPublish` on the server.
	const verified = $derived(
		!!sessionUser && !sessionUser.isAnonymous && !!sessionUser.emailVerified
	);

	let tab = $state('friends');
	let data = $state<FriendsResponse | null>(null);
	let loadError = $state<string | null>(null);
	let actionError = $state<string | null>(null);

	// Load the lists whenever the visitor becomes verified. Anonymous /
	// signed-out visitors never hit the API (it would just 403).
	$effect(() => {
		if (!verified) {
			data = null;
			loadError = null;
			return;
		}
		loadFriends();
	});

	async function loadFriends() {
		loadError = null;
		try {
			data = await getFriends();
		} catch (e) {
			loadError = e instanceof ApiError ? e.message : 'Could not load your friends right now.';
		}
	}

	// ── Add a friend ─────────────────────────────────────────────────────────
	let handle = $state('');
	let addBusy = $state(false);
	let addError = $state<string | null>(null);
	let addSuccess = $state<string | null>(null);

	async function addFriend() {
		const h = handle.trim().replace(/^@/, '');
		addError = null;
		addSuccess = null;
		if (!h) {
			addError = 'Enter their handle first.';
			return;
		}
		addBusy = true;
		try {
			await sendFriendRequest(h);
			handle = '';
			addSuccess = `Friend request sent to @${h}.`;
			await loadFriends();
		} catch (e) {
			addError = describeAddError(e, h);
		} finally {
			addBusy = false;
		}
	}

	// Surface the API's distinct failures instead of one generic message.
	function describeAddError(e: unknown, h: string): string {
		if (!(e instanceof ApiError)) return 'Something went wrong. Please try again.';
		switch (e.status) {
			case 404:
				return `No account with the handle @${h}.`;
			case 409:
				return `You've already sent @${h} a request, or you're already friends.`;
			case 400:
				return e.message;
			case 403:
				return 'You need a verified account to add friends.';
			default:
				return e.message;
		}
	}

	// ── Accept / decline ─────────────────────────────────────────────────────
	let respondingId = $state<string | null>(null);

	async function respond(id: string, accept: boolean) {
		respondingId = id;
		actionError = null;
		try {
			await respondToFriend(id, accept);
			await loadFriends();
		} catch (e) {
			actionError =
				e instanceof ApiError ? e.message : 'Could not update that request. Please try again.';
		} finally {
			respondingId = null;
		}
	}

	// ── Unverified (permanent account): resend the verification email ─────────
	let resending = $state(false);
	let resendMsg = $state<string | null>(null);
	let resendErr = $state<string | null>(null);

	async function resend() {
		const email = sessionUser?.email;
		if (!email) return;
		resending = true;
		resendErr = null;
		resendMsg = null;
		try {
			const r = await resendVerificationEmail(email);
			if (r.success) resendMsg = `Verification email sent to ${email}.`;
			else resendErr = 'Could not resend the verification email.';
		} finally {
			resending = false;
		}
	}
</script>

<svelte:head>
	<title>Friends — YGO Draft</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="bg-surface">
	<div class="max-w-site px-page-margin py-section mx-auto flex flex-col items-center">
		<header class="gap-gutter-sm mb-section flex w-full max-w-2xl flex-col">
			<Pill variant="primary">My account</Pill>
			<h1 class="font-display text-display-lg-mobile text-on-surface md:text-display-lg">
				Friends
			</h1>
			<p class="font-body text-body-lg text-on-surface-variant">
				Add friends by their handle, accept requests, and see who's online right now.
			</p>
		</header>

		<Tabs
			items={[{ value: 'friends', label: 'Friends' }]}
			bind:value={tab}
			label="Account sections"
			class="mb-gutter-lg"
		/>

		{#if authStore.loading}
			<div class="py-section flex w-full justify-center">
				<Loading label="Loading…" />
			</div>
		{:else if !verified}
			<div class="gap-gutter-lg flex w-full max-w-2xl flex-col">
				<Alert variant="info" title="Friends need a verified account">
					{#if !signedIn}
						Sign in with a free account to add friends and see who's online.
					{:else if sessionUser?.isAnonymous}
						You're browsing anonymously. Create a free account to add friends and see who's online.
					{:else}
						Verify your email address to add friends and see who's online.
					{/if}
				</Alert>

				{#if !signedIn || sessionUser?.isAnonymous}
					<Card>
						<LoginPrompt />
					</Card>
				{:else}
					<Card class="gap-gutter-md flex flex-col">
						{#if resendMsg}<Alert variant="success">{resendMsg}</Alert>{/if}
						{#if resendErr}<Alert variant="error">{resendErr}</Alert>{/if}
						<Button variant="primary" icon="shield" loading={resending} onclick={resend}>
							Resend verification email
						</Button>
					</Card>
				{/if}
			</div>
		{:else if data}
			<div data-testid="my-friends" class="gap-gutter-lg flex w-full max-w-2xl flex-col">
				{#if actionError}
					<Alert variant="error">{actionError}</Alert>
				{/if}

				<!-- Add a friend -->
				<Panel title="Add a friend">
					<form
						data-testid="friend-add"
						class="gap-gutter-md flex flex-col sm:flex-row sm:items-end"
						onsubmit={(e) => {
							e.preventDefault();
							addFriend();
						}}
					>
						<div class="flex-1">
							<Field
								label="Their handle"
								id="friend-add-input"
								hint="The @handle from their profile."
							>
								<Input
									id="friend-add-input"
									bind:value={handle}
									placeholder="e.g. blue-eyes"
									autocomplete="off"
									invalid={!!addError}
									data-testid="friend-add-input"
								/>
							</Field>
						</div>
						<Button
							type="submit"
							variant="primary"
							icon="user"
							loading={addBusy}
							data-testid="friend-add-submit"
						>
							Send request
						</Button>
					</form>
					{#if addError}<Alert variant="error" class="mt-gutter-md">{addError}</Alert>{/if}
					{#if addSuccess}<Alert variant="success" class="mt-gutter-md">{addSuccess}</Alert>{/if}
				</Panel>

				<!-- Incoming requests -->
				<Panel title="Friend requests">
					{#if data.incoming.length}
						<ul class="gap-gutter-sm flex list-none flex-col">
							{#each data.incoming as req (req.id)}
								<li
									data-testid="friend-incoming"
									class="rounded-base border-outline-variant bg-surface-lowest gap-gutter-sm p-gutter-sm flex items-center border"
								>
									<Avatar name={req.name ?? req.handle} size={36} />
									<div class="min-w-0 flex-1">
										<p class="font-body text-label-lg text-on-surface truncate">
											{req.name ?? req.handle ?? 'Unknown'}
										</p>
										{#if req.handle}
											<p class="font-body text-label-sm text-on-surface-variant truncate">
												@{req.handle}
											</p>
										{/if}
									</div>
									<div class="gap-gutter-xs flex shrink-0">
										<Button
											size="sm"
											variant="success"
											loading={respondingId === req.id}
											onclick={() => respond(req.id, true)}
											data-testid="friend-accept"
										>
											Accept
										</Button>
										<Button
											size="sm"
											variant="ghost"
											loading={respondingId === req.id}
											onclick={() => respond(req.id, false)}
											data-testid="friend-decline"
										>
											Decline
										</Button>
									</div>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="font-body text-body-md text-on-surface-variant">No pending requests.</p>
					{/if}
				</Panel>

				<!-- Accepted friends -->
				<Panel title="Your friends">
					{#if data.friends.length}
						<ul data-testid="friends-list" class="gap-gutter-sm flex list-none flex-col">
							{#each data.friends as friend (friend.id)}
								<li
									data-testid="friend-row"
									class="rounded-base border-outline-variant bg-surface-lowest gap-gutter-sm p-gutter-sm flex items-center border"
								>
									<Avatar name={friend.name ?? friend.handle} size={40} />
									<div class="min-w-0 flex-1">
										<p class="font-body text-label-lg text-on-surface truncate">
											{friend.name ?? friend.handle ?? 'Unknown'}
										</p>
										{#if friend.handle}
											<p class="font-body text-label-sm text-on-surface-variant truncate">
												@{friend.handle}
											</p>
										{/if}
									</div>
									{#if friend.online}
										<span
											data-testid="friend-online"
											role="img"
											aria-label="Online"
											title="Online"
											class="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--tertiary)]"
										></span>
									{:else}
										<span
											aria-label="Offline"
											title="Offline"
											class="border-outline-variant h-2.5 w-2.5 shrink-0 rounded-full border-2"
										></span>
									{/if}
								</li>
							{/each}
						</ul>
					{:else}
						<p class="font-body text-body-md text-on-surface-variant">
							No friends yet — add someone by their handle.
						</p>
					{/if}
				</Panel>

				<!-- Outgoing requests -->
				<Panel title="Requests you've sent">
					{#if data.outgoing.length}
						<ul class="gap-gutter-sm flex list-none flex-col">
							{#each data.outgoing as req (req.id)}
								<li
									data-testid="friend-outgoing"
									class="rounded-base border-outline-variant bg-surface-lowest gap-gutter-sm p-gutter-sm flex items-center border"
								>
									<Avatar name={req.name ?? req.handle} size={36} />
									<div class="min-w-0 flex-1">
										<p class="font-body text-label-lg text-on-surface truncate">
											{req.name ?? req.handle ?? 'Unknown'}
										</p>
										{#if req.handle}
											<p class="font-body text-label-sm text-on-surface-variant truncate">
												@{req.handle}
											</p>
										{/if}
									</div>
									<span class="text-on-surface-variant font-body text-label-sm shrink-0">
										Waiting for them to accept
									</span>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="font-body text-body-md text-on-surface-variant">
							No requests waiting on others.
						</p>
					{/if}
				</Panel>
			</div>
		{:else if loadError}
			<Alert variant="error" title="Couldn't load your friends" class="w-full max-w-2xl"
				>{loadError}</Alert
			>
		{:else}
			<div class="py-section flex w-full justify-center">
				<Loading label="Loading your friends…" />
			</div>
		{/if}
	</div>
</div>
