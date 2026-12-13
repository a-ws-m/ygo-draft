<script lang="ts">
	import type { Snippet } from 'svelte';
	import { fade, scale } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { prefersReducedMotion } from 'svelte/motion';
	import IconButton from './IconButton.svelte';

	type Size = 'sm' | 'md' | 'lg' | 'xl';

	interface Props {
		open?: boolean;
		onclose?: () => void;
		title?: string;
		size?: Size;
		/** id of an element that labels the dialog (overrides `title`). */
		labelledby?: string;
		children?: Snippet;
		footer?: Snippet;
		class?: string;
	}

	let {
		open = $bindable(false),
		onclose = undefined,
		title = undefined,
		size = 'md',
		labelledby = undefined,
		children,
		footer,
		class: className = ''
	}: Props = $props();

	const widths: Record<Size, string> = {
		sm: 'max-w-sm',
		md: 'max-w-lg',
		lg: 'max-w-2xl',
		xl: 'max-w-4xl'
	};

	function close() {
		open = false;
		onclose?.();
	}
	// Everything focusable that can take part in a Tab cycle.
	const FOCUSABLE =
		'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
	function onKeydown(event: KeyboardEvent) {
		if (!open) return;
		if (event.key === 'Escape') {
			// Consume it so the window-level fallback below cannot fire twice.
			event.preventDefault();
			close();
			return;
		}
		// Trap Tab inside the dialog. The window fallback passes a non-element
		// `currentTarget`, so this only runs for the in-dialog handler.
		if (event.key !== 'Tab' || !(event.currentTarget instanceof HTMLElement)) return;
		const container = event.currentTarget;
		const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE));
		if (focusables.length === 0) {
			event.preventDefault();
			return;
		}
		// Index -1 covers the dialog itself (initial focus) and any stray focus
		// outside; both wrap to the far end of the cycle.
		const i = focusables.indexOf(document.activeElement as HTMLElement);
		const last = focusables.length - 1;
		if (event.shiftKey && i <= 0) {
			event.preventDefault();
			focusables[last].focus();
		} else if (!event.shiftKey && (i === -1 || i === last)) {
			event.preventDefault();
			focusables[0].focus();
		}
	}
	// Safety net for focus outside the dialog; skips if the in-dialog handler
	// already consumed this event.
	function onWindowKeydown(event: KeyboardEvent) {
		if (!event.defaultPrevented) onKeydown(event);
	}
	// Backdrop click only: a click on the panel bubbles here with a different
	// target, so `currentTarget`'s equality is the guard (no stopPropagation).
	function onBackdrop(event: MouseEvent) {
		if (event.target === event.currentTarget) close();
	}
	// Move focus into the dialog on mount so Escape/scroll land inside it.
	function autofocus(node: HTMLElement) {
		node.focus();
	}
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#if open}
	<div
		{@attach autofocus}
		transition:fade={{ duration: prefersReducedMotion.current ? 0 : 150, easing: cubicOut }}
		role="dialog"
		aria-modal="true"
		aria-label={labelledby ? undefined : title}
		aria-labelledby={labelledby}
		tabindex="-1"
		onclick={onBackdrop}
		onkeydown={onKeydown}
		class="p-gutter-md fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm focus:outline-none"
	>
		<div
			transition:scale={{
				duration: prefersReducedMotion.current ? 0 : 200,
				start: 0.96,
				opacity: 0.5,
				easing: cubicOut
			}}
			class={[
				'rounded-card border-ink bg-surface-lowest p-gutter-lg text-on-surface shadow-ink-lg w-full border-2',
				widths[size],
				className
			]}
		>
			<header
				class={[
					'mb-gutter-md gap-gutter-md flex items-start justify-between',
					title && 'border-outline-variant pb-gutter-sm border-b'
				]}
			>
				{#if title}
					<h2 id={labelledby} class="font-display text-title-lg text-on-surface">{title}</h2>
				{:else}
					<span></span>
				{/if}
				<IconButton icon="x" label="Close" size="sm" onclick={close} />
			</header>
			<div class="font-body text-body-md text-on-surface-variant">
				{@render children?.()}
			</div>
			{#if footer}
				<footer
					class="mt-gutter-md gap-gutter-sm border-outline-variant pt-gutter-md flex justify-end border-t"
				>
					{@render footer()}
				</footer>
			{/if}
		</div>
	</div>
{/if}
