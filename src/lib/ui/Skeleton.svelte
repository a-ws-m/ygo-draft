<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLSpanElement> {
		/** `full` for pill/circle placeholders, `base` (8px) otherwise. */
		rounded?: 'base' | 'full';
	}

	let { rounded = 'base', class: className = '', ...rest }: Props = $props();
</script>

<!-- Size comes from the caller's utilities (`h-4 w-32`); the primitive only
     owns the pulse + surface tint. -->
<span
	aria-hidden="true"
	class={[
		'bg-surface-high block motion-safe:animate-pulse',
		rounded === 'full' ? 'rounded-full' : 'rounded-base',
		className
	]}
	{...rest}
></span>
