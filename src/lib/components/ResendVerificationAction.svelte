<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import { store as authStore, resendVerificationEmail } from '#lib/stores/authStore.svelte.ts';
	import { focusRing } from '#lib/ui/shared.ts';

	let { children } = $props();

	let sending = $state(false);
	let sent = $state(false);
	let failed = $state(false);

	// Only a signed-in permanent account has an address to resend to; a
	// signed-out or anonymous visitor gets plain text (their action is the
	// sign-in prompt next to it).
	const email = $derived(
		(authStore.session?.user as { email?: string | null } | undefined)?.email ?? null
	);

	async function resend() {
		if (!email) return;
		sending = true;
		failed = false;
		const result = await resendVerificationEmail(email);
		sending = false;
		if (result.success) sent = true;
		else failed = true;
	}

	const link =
		'text-[var(--primary)] underline underline-offset-2 hover:text-primary-container rounded-sm';
</script>

{#if email}
	<button
		type="button"
		class={[link, focusRing].join(' ')}
		disabled={sending || sent}
		onclick={resend}
	>
		{@render children()}
		{#if sent}<Icon name="check-circle" size="1em" class="ml-0.5 inline align-[-0.125em]" />{/if}
		{#if failed}<Icon name="alert-circle" size="1em" class="ml-0.5 inline align-[-0.125em]" />{/if}
	</button>
	<span class="sr-only" aria-live="polite"
		>{sent
			? 'Verification email sent.'
			: failed
				? 'Could not send the verification email.'
				: ''}</span
	>
{:else}
	{@render children()}
{/if}
