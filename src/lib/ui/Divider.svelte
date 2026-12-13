<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLDivElement> {
		/** Optional centered caption ("or continue with"). */
		label?: string;
	}

	let { label = undefined, class: className = '', ...rest }: Props = $props();
</script>

{#if label}
	<div
		role="separator"
		class={[
			'gap-gutter-md font-body text-label-sm text-on-surface-variant flex items-center',
			className
		]}
		{...rest}
	>
		<span class="bg-outline-variant h-px flex-1"></span>
		<span>{label}</span>
		<span class="bg-outline-variant h-px flex-1"></span>
	</div>
{:else}
	<div role="separator" class={['bg-outline-variant h-px w-full', className]} {...rest}></div>
{/if}
