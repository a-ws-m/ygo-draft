<script module lang="ts">
	import type { ProfileCrop } from '#lib/api/types.ts';

	/*
	 * Crop semantics — the single definition shared by `ProfileEditor` (which
	 * produces a crop) and this component (which renders it), so the editor
	 * preview and the live avatar always agree.
	 *
	 *   x / y  — the image point to keep at the centre of the circular crop,
	 *            as a % of the image's own width/height (CSS `background-position`).
	 *   scale  — a zoom multiplier driving `background-size` (`scale * 100%`).
	 *
	 * At `scale = 1` a portrait card fills the circle's width, so `x` is moot.
	 */

	/** Parse a stored crop (object, or its JSON string form from the session). */
	export function normalizeCrop(value: unknown): ProfileCrop | null {
		if (value == null) return null;
		let raw: unknown = value;
		if (typeof value === 'string') {
			try {
				raw = JSON.parse(value);
			} catch {
				return null;
			}
		}
		if (typeof raw !== 'object' || raw === null) return null;
		const { x, y, scale } = raw as Record<string, unknown>;
		if (typeof x !== 'number' || typeof y !== 'number' || typeof scale !== 'number') return null;
		if (!Number.isFinite(x) || !Number.isFinite(y) || !(scale > 0)) return null;
		return { x, y, scale };
	}
</script>

<script lang="ts">
	import { cardImageUrl } from '#lib/card-image.ts';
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
					`background-size:${c.scale * 100}%`,
					`background-position:${c.x}% ${c.y}%`,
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
