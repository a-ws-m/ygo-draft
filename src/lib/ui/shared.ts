/**
 * Shared class fragments for the `ui/` primitive layer (F2).
 *
 * Kept as complete literal strings (never composed at runtime) so Tailwind's
 * scanner still sees every utility. These are the two behaviours every
 * interactive primitive repeats: the focus ring and the 100ms "snappy depress".
 */

/** Visible keyboard focus in the brand terracotta, on every control. */
export const focusRing =
	'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]';

/**
 * Color/transform transition at the state-change motion token (100ms ease-out),
 * plus the signature 1px inward press. The translate is gated behind
 * `motion-safe:` so `prefers-reduced-motion: reduce` keeps the color feedback
 * but drops the movement.
 */
export const stateChange =
	'transition-[color,background-color,border-color,box-shadow,transform] duration-100 ease-state-change motion-safe:active:translate-x-px motion-safe:active:translate-y-px';
