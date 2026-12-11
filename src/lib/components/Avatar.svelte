<script lang="ts">
	import { cardImageUrl } from '#lib/card-image.ts';
	import { cropToStyle, normalizeCrop } from '#lib/utils/pfp-crop.ts';
	import Icon from './Icon.svelte';

	interface Props {
		cardId?: number | null;
		/** A `{ x, y, scale }` crop, or its JSON string form on the session. */
		crop?: unknown;
		/** Fallback initial source when there is no picture. */
		name?: string | null;
		/** Diameter in px. */
		size?: number;
		class?: string;
	}

	let {
		cardId = null,
		crop = null,
		name = null,
		size = 32,
		class: className = ''
	}: Props = $props();

	const initial = $derived((name ?? '').trim().charAt(0).toUpperCase());
	const c = $derived(normalizeCrop(crop) ?? { x: 50, y: 50, scale: 1 });
	const style = $derived(
		cardId
			? [
					`background-image:url(${cardImageUrl(cardId, true)})`,
					cropToStyle(c),
					'background-repeat:no-repeat'
				].join(';')
			: ''
	);
</script>

<span
	class={[
		'border-ink bg-surface-container text-on-surface-variant font-body inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border-2 font-semibold select-none',
		className
	]}
	style="width:{size}px;height:{size}px"
>
	{#if cardId}
		<span
			class="block h-full w-full"
			{style}
			role="img"
			aria-label={name ? `${name}'s picture` : 'Profile picture'}
		></span>
	{:else if initial}
		<span style="font-size:{Math.round(size * 0.44)}px" aria-hidden="true">{initial}</span>
	{:else}
		<Icon name="user" size={Math.round(size * 0.55)} />
	{/if}
</span>
