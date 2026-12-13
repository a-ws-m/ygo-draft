<script lang="ts">
	import LoginPrompt from '#lib/components/LoginPrompt.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import { focusRing } from '#lib/ui/shared.ts';

	let { children } = $props();
	let open = $state(false);

	// Inline, link-styled control inside a gate hint: opens the sign-in prompt in
	// a modal, so the current page (and any cube loaded into it) survives the
	// round trip. Same pattern as `DraftForm`'s login wall.
	const link =
		'text-[var(--primary)] underline underline-offset-2 hover:text-primary-container rounded-sm';
</script>

<button type="button" class={[link, focusRing].join(' ')} onclick={() => (open = true)}>
	{@render children()}
</button>

<Modal bind:open labelledby="login-prompt-heading">
	<LoginPrompt onLogin={() => (open = false)} />
</Modal>
