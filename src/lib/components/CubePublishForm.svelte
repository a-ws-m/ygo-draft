<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import {
		ApiError,
		DuplicateCubeError,
		NotVerifiedError,
		createCube,
		patchCube
	} from '#lib/api/index.ts';
	import type { CubeInput, CubeVisibility } from '#lib/api/types.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import Button from '#lib/ui/Button.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Textarea from '#lib/ui/Textarea.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import SignInAction from '#lib/components/SignInAction.svelte';
	import ResendVerificationAction from '#lib/components/ResendVerificationAction.svelte';
	import { focusRing } from '#lib/ui/shared.ts';

	// The shared publish/save half of a cube form: name/description/visibility,
	// the verified gate, the duplicate-409 warning, the quota 429 and the footer.
	// `CubeForm` (upload-based) and the `/builder` both mount it, so the fields
	// and the API-error handling live in exactly one place.
	interface Props {
		/** Present when editing an existing cube (PATCH); absent when publishing a new one. */
		cubeId?: string;
		/** Bindable so a parent can prefill them (edit load) and read them (the builder's draft handover). */
		name?: string;
		description?: string;
		visibility?: CubeVisibility;
		/** The card list to publish/save — the caller owns the working set. */
		cards: CubeInput[];
		onSaved?: (id: string) => void;
		onCancel?: () => void;
		/** Rendered as a "Delete" action when provided (edit only). */
		onDelete?: () => void;
		/** `id` / testid prefix for the fields + alerts: `cube-form` or `builder`. */
		idPrefix?: string;
		/** Submit-button testid; defaults to `${idPrefix}-submit`. */
		submitTestId?: string;
		submitLabel?: string;
		/** Extra content between the visibility field and the alerts (e.g. the card upload). */
		cardSection?: Snippet;
	}

	let {
		cubeId = undefined,
		name = $bindable(''),
		description = $bindable(''),
		visibility = $bindable<CubeVisibility>('public'),
		cards,
		onSaved = undefined,
		onCancel = undefined,
		onDelete = undefined,
		idPrefix = 'cube-form',
		submitTestId = undefined,
		submitLabel = undefined,
		cardSection = undefined
	}: Props = $props();

	let saving = $state(false);
	let errorMessage = $state<string | null>(null);
	let duplicate = $state<{ id: string; name: string } | null>(null);
	let savedId = $state<string | null>(null);

	// Publishing needs a permanent, email-verified account (mirrors the server's
	// `canPublish`). Unverified visitors see why instead of a failing request.
	type SessionUser = { isAnonymous?: boolean; emailVerified?: boolean };
	const sessionUser = $derived(authStore.session?.user as SessionUser | undefined);
	const canPublish = $derived(
		!!sessionUser && !sessionUser.isAnonymous && !!sessionUser.emailVerified
	);

	const cardCount = $derived(
		cards.filter((card) => !card.is_free && card.bundle_parent_index == null).length
	);
	const submitId = $derived(submitTestId ?? `${idPrefix}-submit`);

	const linkClass = [
		focusRing,
		'text-[var(--primary)] hover:text-primary-container rounded-sm font-semibold underline underline-offset-2'
	].join(' ');

	async function submit(allowDuplicate = false) {
		if (saving || !canPublish) return;
		errorMessage = null;
		duplicate = null;
		savedId = null;

		const payload = {
			name: name.trim(),
			description: description.trim(),
			visibility,
			cards,
			allowDuplicate
		};
		if (!payload.name || cardCount === 0) {
			errorMessage = 'Give the cube a name and load at least one card.';
			return;
		}

		saving = true;
		try {
			const id = cubeId ? (await patchCube(cubeId, payload)).id : await createCube(payload);
			savedId = id;
			onSaved?.(id);
		} catch (e) {
			if (e instanceof DuplicateCubeError) duplicate = e.existingCube;
			else if (e instanceof NotVerifiedError)
				errorMessage = 'Verify your email address to publish cubes to the public library.';
			else if (e instanceof ApiError && e.status === 429)
				errorMessage =
					"You've hit your publish limit. Try again later, or delete one of your published cubes.";
			else if (e instanceof ApiError) errorMessage = e.message;
			else errorMessage = 'Something went wrong. Please try again.';
		} finally {
			saving = false;
		}
	}
</script>

<div class="gap-gutter-md flex flex-col">
	{#if !authStore.loading && !canPublish}
		<Alert variant="info" data-testid="{idPrefix}-not-verified">
			{#if sessionUser?.isAnonymous}
				<SignInAction>Sign in</SignInAction> to publish cubes — you'll need a verified email.
			{:else}
				<ResendVerificationAction>Verify your email</ResendVerificationAction> address to publish cubes
				to the public library.
			{/if}
		</Alert>
	{/if}

	<Field label="Cube name" id="{idPrefix}-name" required>
		<Input
			id="{idPrefix}-name"
			bind:value={name}
			maxlength={80}
			placeholder="e.g. Goat Format Cube"
			data-testid="{idPrefix}-name"
		/>
	</Field>

	<Field
		label="Description"
		id="{idPrefix}-description"
		hint="Optional — a sentence about what makes this cube special."
	>
		<Textarea
			id="{idPrefix}-description"
			bind:value={description}
			maxlength={2000}
			placeholder="A short description of the cube."
			data-testid="{idPrefix}-description"
		/>
	</Field>

	<Field label="Visibility" id="{idPrefix}-visibility">
		<Select id="{idPrefix}-visibility" bind:value={visibility} data-testid="{idPrefix}-visibility">
			<option value="public">Public — listed in the library</option>
			<option value="unlisted">Unlisted — only people with the link</option>
		</Select>
	</Field>

	{@render cardSection?.()}

	{#if errorMessage}
		<Alert variant="error" data-testid="{idPrefix}-error">{errorMessage}</Alert>
	{/if}

	{#if duplicate}
		<Alert
			variant="warning"
			title="An identical cube already exists"
			data-testid="cube-duplicate-warning"
		>
			<p class="mb-gutter-sm">
				An identical cube already exists: <a
					href={resolve('/cubes/[id]', { id: duplicate.id })}
					class={linkClass}
					data-testid="cube-duplicate-link"
				>
					{duplicate.name}
				</a>
			</p>
			<Button
				variant="warning"
				size="sm"
				loading={saving}
				onclick={() => submit(true)}
				data-testid="cube-publish-anyway"
			>
				Publish anyway
			</Button>
		</Alert>
	{/if}

	{#if savedId}
		<Alert variant="success" data-testid="{idPrefix}-saved">
			Saved. <a href={resolve('/cubes/[id]', { id: savedId })} class={linkClass}>View the cube</a>
		</Alert>
	{/if}

	<div class="gap-gutter-sm flex flex-wrap items-center justify-end">
		{#if onDelete}
			<Button
				variant="danger"
				size="sm"
				icon="trash"
				class="mr-auto"
				onclick={onDelete}
				data-testid="cube-delete"
			>
				Delete
			</Button>
		{/if}
		{#if onCancel}
			<Button variant="ghost" onclick={onCancel}>Cancel</Button>
		{/if}
		<Button
			variant="primary"
			loading={saving}
			disabled={!canPublish || cardCount === 0}
			onclick={() => submit(false)}
			data-testid={submitId}
		>
			{submitLabel ?? (cubeId ? 'Save changes' : 'Publish cube')}
		</Button>
	</div>
</div>
