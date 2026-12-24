import { delegate } from 'tippy.js';

/**
 * Delegated card-details tooltip: every `[data-card-tip]` element under `node`
 * opens a tippy bubble built from its own hidden `.card-details-content`.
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
		hideOnClick: false,
		placement: 'auto',
		duration: [200, 0],
		animation: 'shift-away',
		theme: 'ink',
		onShow(instance) {
			instance.setContent(
				instance.reference.querySelector('.card-details-content')?.innerHTML ?? ''
			);
		}
	});
	return () => instance.destroy();
}
