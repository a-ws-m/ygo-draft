<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLDivElement> {
		label?: string;
		hint?: string;
		error?: string;
		/** Matches the wrapped control's id so the label labels it. */
		id?: string;
		required?: boolean;
		children?: Snippet;
	}

	let {
		label = undefined,
		hint = undefined,
		error = undefined,
		id = undefined,
		required = false,
		class: className = '',
		children,
		...rest
	}: Props = $props();
</script>

<div class={['gap-gutter-xs flex flex-col', className]} {...rest}>
	{#if label}
		<label for={id} class="font-body text-label-sm text-on-surface font-semibold">
			{label}{#if required}<span class="text-[var(--error)]" aria-hidden="true"> *</span>{/if}
		</label>
	{/if}
	{@render children?.()}
	{#if error}
		<p class="font-body text-label-sm text-[var(--error)]" role="alert">{error}</p>
	{:else if hint}
		<p class="font-body text-label-sm text-on-surface-variant">{hint}</p>
	{/if}
</div>
