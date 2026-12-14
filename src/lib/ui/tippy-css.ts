import css from 'tippy.js/dist/tippy.css?inline';

let injected = false;

/**
 * tippy's base stylesheet, injected from JS when a tippy-using module loads.
 * A component-level `import 'tippy.js/dist/tippy.css'` lands in the route's
 * `<head>` as a render-blocking stylesheet; the `?inline` string rides in the
 * chunk that needs it instead. No-op during SSR.
 */
export function ensureTippyCss() {
	if (injected || typeof document === 'undefined') return;
	injected = true;
	const style = document.createElement('style');
	style.textContent = css;
	document.head.appendChild(style);
}
