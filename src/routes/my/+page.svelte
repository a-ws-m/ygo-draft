<script lang="ts">
	import { ApiError, listCubes, listMyDrafts } from '#lib/api/index.ts';
	import type { MyDraftRow, PublicCubeRow } from '#lib/api/types.ts';
	import {
		getFriends,
		sendFriendRequest,
		respondToFriend,
		type FriendsResponse
	} from '#lib/api/friends.ts';
	import {
		store as authStore,
		resendVerificationEmail,
		savePendingConnect
	} from '#lib/stores/authStore.svelte.ts';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { browser } from '$app/env';
	import Avatar from '#lib/components/Avatar.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import LoginPrompt from '#lib/components/LoginPrompt.svelte';
	import ProfileEditor from '#lib/components/ProfileEditor.svelte';
	import NotificationDevice from '#lib/components/NotificationDevice.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Panel from '#lib/ui/Panel.svelte';
	import Card from '#lib/ui/Card.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Pill from '#lib/ui/Pill.svelte';
	import Tabs from '#lib/ui/Tabs.svelte';
	import { focusRing, stateChange } from '#lib/ui/shared.ts';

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

	// The Discord bot links people here with `?connect=discord` to connect their
	// account. A signed-out visitor can't start the OAuth flow yet, so remember
	// the intent — the store finishes it once they sign in. `/my` sets
	// `prerender = false`, but `url.searchParams` still throws during the
	// prerender pass, so read it client-side only.
	const wantsConnect = $derived(browser && page.url.searchParams.get('connect') === 'discord');
	$effect(() => {
		if (!authStore.loading && !signedIn && wantsConnect) savePendingConnect();
	});

	// The nav's profile chip lands here, so the account tab is the default.
	let tab = $state('account');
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

	// ── My cubes ─────────────────────────────────────────────────────────────
	// `mine` only needs a session (friends need a verified email), so load for
	// any signed-in visitor; a signed-out one gets the sign-in prompt instead.
	let cubes = $state<PublicCubeRow[] | null>(null);
	let cubesError = $state<string | null>(null);

	$effect(() => {
		if (!signedIn) {
			cubes = null;
			cubesError = null;
			return;
		}
		loadCubes();
	});

	async function loadCubes() {
		cubesError = null;
		try {
			// `mine` also returns soft-deleted cubes. They 404 from `/api/cubes/[id]`
			// (so Draft/Edit would dead-end) and there is no restore UI, so hide them.
			cubes = (await listCubes({ mine: true })).filter((cube) => cube.status !== 'removed');
		} catch (e) {
			cubesError = e instanceof ApiError ? e.message : 'Could not load your cubes right now.';
		}
	}

	// ── My drafts ────────────────────────────────────────────────────────────
	// Same session-only gate as My cubes — the list route requires a session.
	let drafts = $state<MyDraftRow[] | null>(null);
	let draftsError = $state<string | null>(null);

	$effect(() => {
		if (!signedIn) {
			drafts = null;
			draftsError = null;
			return;
		}
		loadDrafts();
	});

	async function loadDrafts() {
		draftsError = null;
		try {
			drafts = await listMyDrafts();
		} catch (e) {
			draftsError = e instanceof ApiError ? e.message : 'Could not load your drafts right now.';
		}
	}

	const myUserId = $derived(authStore.session?.user?.id);
	// Label fallback: draft name → source cube name → "Draft".
	const draftTitle = (d: MyDraftRow) => d.name?.trim() || d.source_cube_name || 'Draft';
	const statusVariant = (status: string | null): 'success' | 'secondary' | 'outline' =>
		status === 'finished' ? 'success' : status === 'active' ? 'secondary' : 'outline';
	const formatCreated = (d: MyDraftRow) => {
		const when = new Date(d.created_at * 1000).toLocaleDateString();
		return d.finished_at ? `Created ${when} · finished` : `Created ${when} · in progress`;
	};
	const participantLabel = (d: MyDraftRow) =>
		d.participants.map((p) => (p.id === myUserId ? 'You' : p.name)).join(', ');
	// Async drafts live in their own room; every other method uses the draft room.
	const openHref = (d: MyDraftRow) =>
		d.draft_method === 'asynchronous'
			? resolve(`/async-draft?id=${d.id}`)
			: resolve(`/draft?id=${d.id}`);

	// Row actions are links (navigation, not commands) using the same recipe as
	// `CubeCard`'s draft CTA, so Draft/Edit match the library's buttons.
	const actionBase = [
		'rounded-base border-ink font-body inline-flex h-8 shrink-0 items-center justify-center gap-gutter-xs border-2 px-gutter-sm text-label-sm font-semibold whitespace-nowrap select-none shadow-ink-sm',
		stateChange,
		focusRing
	];
	const draftAction = [
		...actionBase,
		'bg-[var(--primary)] text-on-primary hover:bg-primary-container'
	].join(' ');
	const editAction = [...actionBase, 'bg-surface-lowest text-on-surface hover:bg-surface-low'].join(
		' '
	);

	// ── Add a friend ─────────────────────────────────────────────────────────
	let name = $state('');
	let addBusy = $state(false);
	let addError = $state<string | null>(null);
	let addSuccess = $state<string | null>(null);

	async function addFriend() {
		const n = name.trim();
		addError = null;
		addSuccess = null;
		if (!n) {
			addError = 'Enter their name first.';
			return;
		}
		addBusy = true;
		try {
			await sendFriendRequest(n);
			name = '';
			addSuccess = `Friend request sent to ${n}.`;
			await loadFriends();
		} catch (e) {
			addError = describeAddError(e, n);
		} finally {
			addBusy = false;
		}
	}

	// Surface the API's distinct failures instead of one generic message.
	function describeAddError(e: unknown, n: string): string {
		if (!(e instanceof ApiError)) return 'Something went wrong. Please try again.';
		switch (e.status) {
			case 404:
				return `No account with the name ${n}.`;
			case 409:
				return `You've already sent ${n} a request, or you're already friends.`;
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
	<title>My account — YGO Draft</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<!-- `min-h-dvh` reserves the viewport so the footer sits below the fold while
     the session resolves and the account panel replaces the spinner (CLS). -->
<div class="bg-surface min-h-dvh">
	<div class="max-w-site px-page-margin py-section mx-auto flex flex-col items-center">
		<header class="gap-gutter-sm mb-section flex w-full max-w-2xl flex-col">
			<h1 class="font-display text-display-lg-mobile text-on-surface md:text-display-lg">
				Your account
			</h1>
			<p class="font-body text-body-lg text-on-surface-variant">
				Edit your profile, add friends by their display name, and manage the cubes you've published.
			</p>
		</header>

		<Tabs
			items={[
				{ value: 'account', label: 'Account' },
				{ value: 'friends', label: 'Friends' },
				{ value: 'cubes', label: 'My cubes' },
				{ value: 'drafts', label: 'My drafts' }
			]}
			bind:value={tab}
			label="Account sections"
			class="mb-gutter-lg"
		/>

		{#if authStore.loading}
			<div class="py-section flex w-full justify-center">
				<Loading label="Loading…" />
			</div>
		{:else if tab === 'account'}
			{#if signedIn}
				<div class="gap-gutter-lg flex w-full max-w-2xl flex-col">
					<ProfileEditor />
					<NotificationDevice />
				</div>
			{:else}
				<div class="gap-gutter-lg flex w-full max-w-2xl flex-col">
					{#if wantsConnect}
						<Alert variant="info" title="Sign in to connect Discord">
							Sign in — or create an account — and we'll connect Discord to it. Use the same email
							on both and it links in one step.
						</Alert>
					{:else}
						<Alert variant="info" title="Sign in to manage your account">
							Sign in to set a profile picture and display name.
						</Alert>
					{/if}
					<Card>
						<LoginPrompt />
					</Card>
				</div>
			{/if}
		{:else if tab === 'cubes'}
			{#if !signedIn}
				<div class="gap-gutter-lg flex w-full max-w-2xl flex-col">
					<Alert variant="info" title="Sign in to see your cubes">
						Sign in to publish cubes and find them here again — you'll need a verified email.
					</Alert>
					<Card>
						<LoginPrompt />
					</Card>
				</div>
			{:else if cubesError}
				<Alert variant="error" title="Couldn't load your cubes" class="w-full max-w-2xl">
					{cubesError}
				</Alert>
			{:else if cubes}
				<div data-testid="my-cubes" class="w-full max-w-2xl">
					{#if cubes.length}
						<Panel title="Your cubes">
							<ul class="gap-gutter-sm flex list-none flex-col">
								{#each cubes as cube (cube.id)}
									<li
										data-testid="my-cube-row"
										class="rounded-base border-outline-variant bg-surface-lowest gap-gutter-md p-gutter-md flex flex-col border sm:flex-row sm:items-center sm:justify-between"
									>
										<div class="min-w-0 flex-1">
											<div class="gap-gutter-sm flex flex-wrap items-center">
												<h3 class="font-display text-title-md text-on-surface min-w-0">
													{#if cube.visibility === 'public'}
														<a
															href={resolve('/cubes/[id]', { id: cube.id })}
															class="rounded-sm hover:text-[var(--primary)] {focusRing}"
														>
															{cube.name}
														</a>
													{:else}
														{cube.name}
													{/if}
												</h3>
												<Badge
													variant={cube.visibility === 'public' ? 'success' : 'outline'}
													size="sm"
												>
													{cube.visibility === 'public' ? 'Public' : 'Unlisted'}
												</Badge>
											</div>
											<div class="gap-gutter-xs mt-gutter-xs flex flex-wrap">
												<Pill variant="muted">{cube.card_count ?? 0} cards</Pill>
												<Pill variant="muted">{cube.upvotes} upvotes</Pill>
												<Pill variant="muted">{cube.uses} drafts</Pill>
											</div>
										</div>
										<div class="gap-gutter-sm flex shrink-0 flex-wrap">
											<a
												href={resolve(`/?cube=${cube.id}`)}
												class={draftAction}
												data-testid="my-cube-draft"
											>
												<Icon name="play-circle" size="1em" />
												Draft
											</a>
											<a
												href={resolve(`/builder?edit=${cube.id}`)}
												class={editAction}
												data-testid="my-cube-edit"
											>
												Edit
											</a>
										</div>
									</li>
								{/each}
							</ul>
						</Panel>
					{:else}
						<Card variant="tonal" class="gap-gutter-sm flex flex-col items-center text-center">
							<p class="font-body text-body-lg text-on-surface">
								You haven't published a cube yet.
							</p>
							<p class="font-body text-body-md text-on-surface-variant">
								Build one in the cube builder, then publish it to share it with the community.
							</p>
							<a href={resolve('/builder')} class={draftAction}>Build a cube</a>
						</Card>
					{/if}
				</div>
			{:else}
				<div class="py-section flex w-full justify-center">
					<Loading label="Loading your cubes…" />
				</div>
			{/if}
		{:else if tab === 'drafts'}
			{#if !signedIn}
				<div class="gap-gutter-lg flex w-full max-w-2xl flex-col">
					<Alert variant="info" title="Sign in to see your drafts">
						Sign in to start drafts and find them here again.
					</Alert>
					<Card>
						<LoginPrompt />
					</Card>
				</div>
			{:else if draftsError}
				<Alert variant="error" title="Couldn't load your drafts" class="w-full max-w-2xl">
					{draftsError}
				</Alert>
			{:else if drafts}
				<div data-testid="my-drafts" class="w-full max-w-2xl">
					{#if drafts.length}
						<Panel title="Your drafts">
							<ul class="gap-gutter-sm flex list-none flex-col">
								{#each drafts as d (d.id)}
									<li
										data-testid="my-draft-row"
										class="rounded-base border-outline-variant bg-surface-lowest gap-gutter-md p-gutter-md flex flex-col border sm:flex-row sm:items-center sm:justify-between"
									>
										<div class="min-w-0 flex-1">
											<div class="gap-gutter-sm flex flex-wrap items-center">
												<h3 class="font-display text-title-md text-on-surface min-w-0">
													{draftTitle(d)}
												</h3>
												<Badge variant={statusVariant(d.status)} size="sm">
													{d.status ?? 'unknown'}
												</Badge>
											</div>
											<div class="gap-gutter-xs mt-gutter-xs flex flex-wrap">
												<Pill variant="muted">{formatCreated(d)}</Pill>
												{#if d.source_cube_id}
													<Pill variant="muted">
														<a
															href={resolve('/cubes/[id]', { id: d.source_cube_id })}
															class="rounded-sm hover:text-[var(--primary)] {focusRing}"
														>
															{d.source_cube_name ?? 'Cube'}
														</a>
													</Pill>
												{/if}
											</div>
											<p class="font-body text-label-sm text-on-surface-variant mt-gutter-xs">
												{d.participant_count}
												{d.participant_count === 1 ? 'participant' : 'participants'}: {participantLabel(
													d
												)}
											</p>
										</div>
										<div class="gap-gutter-sm flex shrink-0 flex-wrap">
											<a href={openHref(d)} class={draftAction} data-testid="my-draft-open">
												<Icon name="play-circle" size="1em" />
												Open
											</a>
											<a
												href={resolve(`/?fromDraft=${d.id}`)}
												class={editAction}
												data-testid="my-draft-settings"
											>
												Load settings
											</a>
										</div>
									</li>
								{/each}
							</ul>
						</Panel>
					{:else}
						<Card variant="tonal" class="gap-gutter-sm flex flex-col items-center text-center">
							<p class="font-body text-body-lg text-on-surface">You haven't started a draft yet.</p>
							<p class="font-body text-body-md text-on-surface-variant">
								Set one up on the home page, then find it here to reopen or reuse its settings.
							</p>
							<a href={resolve('/')} class={draftAction}>Start a draft</a>
						</Card>
					{/if}
				</div>
			{:else}
				<div class="py-section flex w-full justify-center">
					<Loading label="Loading your drafts…" />
				</div>
			{/if}
		{:else if !verified}
			<div class="gap-gutter-lg flex w-full max-w-2xl flex-col">
				<Alert variant="info" title="Friends need a verified account">
					{#if !signedIn}
						Sign in to add friends and see who's online — you'll need a verified email.
					{:else if sessionUser?.isAnonymous}
						You're browsing anonymously. Create an account to add friends and see who's online —
						verify your email.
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
								label="Their display name"
								id="friend-add-input"
								hint="Their display name from their profile."
							>
								<Input
									id="friend-add-input"
									bind:value={name}
									placeholder="e.g. Blue-Eyes"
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
									<Avatar name={req.name} size={36} />
									<div class="min-w-0 flex-1">
										<p class="font-body text-label-lg text-on-surface truncate">
											{req.name ?? 'Unknown'}
										</p>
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
									<Avatar name={friend.name} size={40} />
									<div class="min-w-0 flex-1">
										<p class="font-body text-label-lg text-on-surface truncate">
											{friend.name ?? 'Unknown'}
										</p>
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
							No friends yet — add someone by their display name.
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
									<Avatar name={req.name} size={36} />
									<div class="min-w-0 flex-1">
										<p class="font-body text-label-lg text-on-surface truncate">
											{req.name ?? 'Unknown'}
										</p>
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
			<Alert variant="error" title="Couldn't load your friends" class="w-full max-w-2xl">
				{loadError}
			</Alert>
		{:else}
			<div class="py-section flex w-full justify-center">
				<Loading label="Loading your friends…" />
			</div>
		{/if}
	</div>
</div>
