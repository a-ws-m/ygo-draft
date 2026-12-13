<script lang="ts">
	import Modal from '#lib/ui/Modal.svelte';
	import Panel from '#lib/ui/Panel.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Skeleton from '#lib/ui/Skeleton.svelte';
	import Avatar from '#lib/components/Avatar.svelte';
	import LoginPrompt from '#lib/components/LoginPrompt.svelte';
	import { normalizeCrop, percentToCrop } from '#lib/utils/pfp-crop.ts';
	import Cropper from 'svelte-easy-crop';
	import type { OnCropCompleteEvent } from 'svelte-easy-crop';
	import { cardImageUrl } from '#lib/card-image.ts';
	import { ApiError, patchProfile, searchCards } from '#lib/api/index.ts';
	import type { CardSearchResult, ProfileCrop, ProfilePatch } from '#lib/api/types.ts';
	import {
		store as authStore,
		signOut,
		deleteAccount,
		resendVerificationEmail
	} from '#lib/stores/authStore.svelte.ts';
	import { onDestroy } from 'svelte';

	// The account tab's inline panel on `/my` (the nav chip links there): edit the
	// display name and avatar, plus the account actions. Only the "create an
	// account" upgrade opens a modal, which hosts `LoginPrompt`.

	// The session user carries the profile fields at runtime; the client type
	// doesn't know the server's `additionalFields`, so read them through a shape.
	type ProfileUser = {
		name?: string | null;
		pfp_card_id?: number | null;
		pfp_crop?: unknown;
		isAnonymous?: boolean;
		emailVerified?: boolean;
		email?: string | null;
	};
	// Snapshot for the editable profile fields: their "original" values, taken
	// once when the panel mounts, for the save diff.
	const user = authStore.session?.user as ProfileUser | undefined;
	// Live view for the account section. An in-place upgrade swaps the session
	// user, and this section has to follow it without a remount.
	const sessionUser = $derived(authStore.session?.user as ProfileUser | undefined);
	const isAnonymous = $derived(!!sessionUser?.isAnonymous);
	const emailVerified = $derived(!!sessionUser?.emailVerified);
	const initialName = user?.name ?? '';
	const initialCardId = typeof user?.pfp_card_id === 'number' ? user.pfp_card_id : null;
	const initialCrop = normalizeCrop(user?.pfp_crop);

	let name = $state(initialName);
	// The name the next save diffs against. It moves with each successful save
	// because the panel stays mounted (the old modal unmounted, which reset it).
	let baseName = $state(initialName);
	let storedCrop = $state<ProfileCrop | null>(initialCrop);
	let storedCardId = $state<number | null>(initialCardId);

	// Avatar editing. `picking` turns on the search + cropper; until the user
	// picks a card the preview keeps showing the currently saved picture.
	let picking = $state(false);
	let removePfp = $state(false);
	let selected = $state<CardSearchResult | null>(null);
	let liveCrop = $state<ProfileCrop | null>(null);

	let q = $state('');
	let results = $state<CardSearchResult[]>([]);
	let searching = $state(false);
	let searchError = $state<string | null>(null);
	let seq = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(timer));

	// svelte-easy-crop pan/zoom state (pixels + a zoom factor, its own model).
	let cropperCrop = $state({ x: 0, y: 0 });
	let zoom = $state(1);
	const ZOOM_MAX = 4;

	// What the preview renders: the live crop once a card is being framed,
	// otherwise the saved one.
	const previewCardId = $derived(picking && selected ? selected.id : storedCardId);
	const previewCrop = $derived(picking && liveCrop ? liveCrop : storedCrop);

	const trimmedName = $derived(name.trim());
	const nameErr = $derived(
		trimmedName.length < 1 || trimmedName.length > 40 ? 'Name must be 1–40 characters.' : undefined
	);

	let saving = $state(false);
	let error = $state<string | null>(null);
	let saved = $state(false);

	function onCropComplete(e: OnCropCompleteEvent) {
		liveCrop = percentToCrop(e.percent);
	}

	function startPicking() {
		picking = true;
		removePfp = false;
	}

	function selectCard(card: CardSearchResult) {
		selected = card;
		cropperCrop = { x: 0, y: 0 };
		zoom = 1;
		liveCrop = null; // set by cropcomplete once the image loads
	}

	function onSearchInput() {
		clearTimeout(timer);
		searchError = null;
		if (!q.trim()) {
			results = [];
			searching = false;
			return;
		}
		searching = true;
		timer = setTimeout(runSearch, 250);
	}

	async function runSearch() {
		const term = q.trim();
		const id = ++seq;
		try {
			const cards = await searchCards(term);
			if (id === seq) results = cards;
		} catch (e) {
			if (id === seq) {
				searchError = e instanceof ApiError ? e.message : 'Search failed. Please try again.';
				results = [];
			}
		} finally {
			if (id === seq) searching = false;
		}
	}

	async function save() {
		if (nameErr) return;
		const payload: ProfilePatch = {};
		if (removePfp) {
			payload.pfp_card_id = null;
			payload.pfp_crop = null;
		} else if (picking && selected) {
			payload.pfp_card_id = selected.id;
			payload.pfp_crop = liveCrop ?? { x: 50, y: 50, scale: 1 };
		}
		if (trimmedName !== baseName.trim()) payload.name = trimmedName;

		if (Object.keys(payload).length === 0) {
			error = 'Nothing to save yet.';
			saved = false;
			return;
		}

		saving = true;
		error = null;
		try {
			const updated = await patchProfile(payload);
			// Update the shared session store in place so the header chip reflects
			// the new name/avatar.
			if (authStore.session) Object.assign(authStore.session.user, updated);
			// Fold the response back into the panel's own view: it stays mounted,
			// so the preview and the save diff must move to the saved values.
			name = updated.name;
			baseName = updated.name;
			storedCardId = updated.pfp_card_id;
			storedCrop = normalizeCrop(updated.pfp_crop);
			picking = false;
			removePfp = false;
			selected = null;
			saved = true;
		} catch (e) {
			error = e instanceof ApiError ? e.message : 'Something went wrong. Please try again.';
		} finally {
			saving = false;
		}
	}

	// ── Account actions ──────────────────────────────────────────────────────
	let accountBusy = $state(false);
	let accountError = $state<string | null>(null);

	async function confirmDelete() {
		if (!confirm('Are you sure you want to delete your account? This action cannot be undone.')) {
			return;
		}
		accountError = null;
		accountBusy = true;
		try {
			const res = await deleteAccount();
			// deleteAccount signs out and redirects to / on success.
			if (!res.success) {
				accountError =
					res.error instanceof Error
						? res.error.message
						: 'Could not delete your account. Please try again.';
			}
		} finally {
			accountBusy = false;
		}
	}

	// ── Upgrade / verification ────────────────────────────────────────────────
	// The modal hosts `LoginPrompt`, so the guest creates the account here rather
	// than being bounced away from the page.
	let upgrading = $state(false);

	// `LoginPrompt` fires this once the guest has signed in or signed up; the
	// session store now holds the permanent account, so closing the modal reveals
	// the verify state in this panel.
	function handleUpgraded() {
		upgrading = false;
	}

	let resending = $state(false);
	let resendMsg = $state<string | null>(null);
	let resendErr = $state<string | null>(null);

	async function resendVerification() {
		const email = sessionUser?.email;
		if (!email) return;
		resending = true;
		resendMsg = null;
		resendErr = null;
		try {
			const r = await resendVerificationEmail(email);
			if (r.success) resendMsg = `Verification email sent to ${email}.`;
			else resendErr = 'Could not resend the verification email. Please try again.';
		} finally {
			resending = false;
		}
	}
</script>

<div class="gap-gutter-lg flex w-full max-w-2xl flex-col" data-testid="profile-editor">
	<Panel title="Profile">
		<div class="gap-gutter-md flex flex-col">
			{#if error}
				<Alert variant="error">{error}</Alert>
			{/if}
			{#if saved}
				<Alert variant="success">Profile saved.</Alert>
			{/if}

			<div class="gap-gutter-md flex items-center">
				<Avatar cardId={previewCardId} crop={previewCrop} name={trimmedName} size={72} />
				<div class="gap-gutter-xs flex flex-col">
					<span class="text-label-lg text-on-surface font-semibold">Picture</span>
					<span class="text-label-sm text-on-surface-variant">
						Pick a card, then pan and zoom to frame it. Only the crop is saved.
					</span>
					<div class="gap-gutter-xs flex">
						<Button size="sm" variant="secondary" icon="search" onclick={startPicking}
							>Choose card</Button
						>
						{#if (storedCardId || removePfp) && !removePfp}
							<Button
								size="sm"
								variant="ghost"
								onclick={() => {
									removePfp = true;
									picking = false;
								}}>Remove</Button
							>
						{/if}
					</div>
				</div>
			</div>

			{#if picking}
				<div
					class="rounded-base border-ink bg-surface-low p-gutter-md gap-gutter-sm flex flex-col border-2"
				>
					<Field label="Search cards" id="pfp-search" hint="Start typing a card name.">
						<Input
							id="pfp-search"
							bind:value={q}
							oninput={onSearchInput}
							placeholder="e.g. Blue-Eyes"
							data-testid="pfp-search"
						/>
					</Field>

					{#if searching}
						<div class="gap-gutter-xs flex flex-col" aria-busy="true">
							{#each [0, 1, 2] as i (i)}<Skeleton class="h-8 w-full" />{/each}
						</div>
					{:else if searchError}
						<Alert variant="error">{searchError}</Alert>
					{:else if results.length}
						<ul
							class="gap-gutter-xs flex max-h-48 flex-col overflow-y-auto"
							data-testid="card-search-results"
						>
							{#each results as card (card.id)}
								<li>
									<button
										type="button"
										onclick={() => selectCard(card)}
										aria-pressed={selected?.id === card.id}
										class={[
											'rounded-base border-ink gap-gutter-sm px-gutter-sm py-gutter-xs font-body text-label-lg ease-state-change flex w-full cursor-pointer items-center justify-between border-2 transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:outline-none',
											selected?.id === card.id
												? 'bg-primary-container text-on-primary-container'
												: 'bg-surface-lowest text-on-surface hover:bg-surface-container'
										]}
									>
										<span class="truncate">{card.name}</span>
										<span class="text-label-sm text-on-surface-variant shrink-0">{card.type}</span>
									</button>
								</li>
							{/each}
						</ul>
					{:else if q.trim()}
						<p class="text-label-sm text-on-surface-variant font-body">No cards matched.</p>
					{/if}

					{#if selected}
						<div
							class="rounded-base border-ink mt-gutter-xs bg-ink relative mx-auto h-64 w-full overflow-hidden border-2"
						>
							<Cropper
								image={cardImageUrl(selected.id, false)}
								bind:crop={cropperCrop}
								bind:zoom
								aspect={1}
								cropShape="round"
								minZoom={1}
								maxZoom={ZOOM_MAX}
								oncropcomplete={onCropComplete}
							/>
						</div>
						<label
							class="gap-gutter-sm text-label-sm text-on-surface-variant font-body flex items-center"
						>
							Zoom
							<input
								type="range"
								min="1"
								max={ZOOM_MAX}
								step="0.01"
								bind:value={zoom}
								class="h-1 w-32 cursor-pointer accent-[var(--primary)]"
							/>
						</label>
					{/if}
				</div>
			{/if}

			<Field label="Display name" id="profile-name" error={nameErr} hint="1–40 characters.">
				<Input
					id="profile-name"
					bind:value={name}
					maxlength={40}
					invalid={!!nameErr}
					oninput={() => (saved = false)}
				/>
			</Field>

			<div class="flex justify-end">
				<Button variant="primary" loading={saving} onclick={save} data-testid="profile-save"
					>Save</Button
				>
			</div>
		</div>
	</Panel>

	<Panel title="Account" data-testid="profile-account">
		<div class="gap-gutter-sm flex flex-col">
			{#if isAnonymous}
				<p class="text-body-md text-on-surface-variant">
					You're drafting anonymously. Create an account to keep your drafts, cubes and favourites —
					verify your email to publish, upvote or add friends.
				</p>
				<div>
					<Button
						variant="secondary"
						icon="user"
						onclick={() => (upgrading = true)}
						data-testid="profile-create-account"
					>
						Create an account
					</Button>
				</div>
			{:else}
				<p class="text-body-md text-on-surface-variant max-w-full break-all">
					{sessionUser?.email}
				</p>
				{#if !emailVerified}
					<div class="gap-gutter-sm flex flex-col" data-testid="profile-verify">
						<Alert variant="info" title="Verify your email">
							Publishing, upvoting and adding friends need a verified account. We sent a link to
							your inbox — check it, or resend it below.
						</Alert>
						{#if resendMsg}<Alert variant="success">{resendMsg}</Alert>{/if}
						{#if resendErr}<Alert variant="error">{resendErr}</Alert>{/if}
						<div>
							<Button
								variant="secondary"
								icon="shield"
								loading={resending}
								onclick={resendVerification}
								data-testid="profile-resend"
							>
								Resend verification email
							</Button>
						</div>
					</div>
				{:else}
					<Alert variant="success" title="Email verified" data-testid="profile-verified">
						Your account is fully set up — you can publish cubes, upvote and add friends.
					</Alert>
				{/if}
			{/if}

			{#if accountError}
				<Alert variant="error">{accountError}</Alert>
			{/if}

			<div class="gap-gutter-xs flex flex-wrap">
				<Button
					variant="secondary"
					icon="log-out"
					loading={accountBusy}
					onclick={() => signOut()}
					data-testid="profile-signout"
				>
					Sign out
				</Button>
				<Button
					variant="danger"
					icon="trash"
					loading={accountBusy}
					onclick={confirmDelete}
					data-testid="profile-delete"
				>
					Delete account
				</Button>
			</div>
		</div>
	</Panel>
</div>

<!-- Upgrade: the same sign-in / create-account prompt the rest of the app uses,
     opened over the page so an anonymous guest can turn their session into a
     real account without leaving the page. -->
<Modal bind:open={upgrading} labelledby="login-prompt-heading">
	<div data-testid="profile-upgrade">
		<LoginPrompt onLogin={handleUpgraded} />
	</div>
</Modal>
