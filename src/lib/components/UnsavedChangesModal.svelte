<script lang="ts">
	import Modal from '#lib/ui/Modal.svelte';
	import Button from '#lib/ui/Button.svelte';

	// The shared "you have unsaved work" confirmation. Each page supplies its own
	// copy and testid prefix, so both keep stable testids (`<prefix>-modal`,
	// `<prefix>-stay`, `<prefix>-leave`).
	interface Props {
		open: boolean;
		/** e.g. `builder-unsaved` or `page-unsaved`. */
		testIdPrefix: string;
		title: string;
		message: string;
		onstay: () => void;
		onleave: () => void;
	}

	let { open, testIdPrefix, title, message, onstay, onleave }: Props = $props();
</script>

<Modal {open} onclose={onstay} {title} size="sm">
	<p class="font-body text-body-md text-on-surface-variant" data-testid="{testIdPrefix}-modal">
		{message}
	</p>
	{#snippet footer()}
		<Button variant="ghost" onclick={onstay} data-testid="{testIdPrefix}-stay">Stay</Button>
		<Button variant="danger" onclick={onleave} data-testid="{testIdPrefix}-leave">Leave</Button>
	{/snippet}
</Modal>
