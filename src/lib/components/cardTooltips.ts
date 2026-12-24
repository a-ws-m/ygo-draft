import { delegate } from 'tippy.js';

/**
 * Delegated card-details tooltip: every `[data-card-tip]` element under `node`
 * opens a tippy bubble built from the `.card-details-content` nearest to it.
 * A trigger nested in a row that owns its content (e.g. an attached card's
 * thumbnail inside its disclosure) marks that row with `data-card-tip-source`.
 *
 * One delegate covers a whole grid/list. Child instances are created lazily and
 * the content is re-read on every show, because tiles are keyed by position and
 * a reused DOM node must not pin the previous card's HTML.
 */
export function cardTooltips(node: HTMLElement) {
	const instance = delegate(node, {
		target: '[data-card-tip]',
		content: '',
		allowHTML: true,
		maxWidth: 500,
		interactive: false,
		trigger: 'mouseenter focus',
		arrow: false,
		// A click on the trigger usually opens something (details, a pick); the
		// bubble must not sit on top of it.
		hideOnClick: true,
		placement: 'auto',
		duration: [200, 0],
		animation: 'shift-away',
		theme: 'ink',
		onShow(instance) {
			// The disclosure is open: the same details are already on screen, and the
			// layout shift from opening it can re-trigger the bubble under the cursor.
			if (instance.reference.closest('details')?.open) return false;
			const scope = instance.reference.closest('[data-card-tip-source]') ?? instance.reference;
			instance.setContent(scope.querySelector('.card-details-content')?.innerHTML ?? '');
		}
	});
	return () => instance.destroy();
}
