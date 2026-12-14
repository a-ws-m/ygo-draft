/**
 * Browser-side Web Push helpers for the settings panel. Import-safe on the
 * server: every `window`/`navigator` touch is guarded, and nothing throws —
 * callers get a typed result instead.
 *
 * Nothing here asks for permission on its own: browsers only grant it during a
 * user gesture, so `subscribeToPush` must be called from a click handler. After
 * a denial the permission cannot be asked for again — the UI has to point at the
 * browser/OS settings instead.
 */

/**
 * Public VAPID key (base64url). Public by design, but it must stay in sync with
 * the server's private key (the `VAPID_PRIVATE_KEY` Worker secret) AND with the
 * copy in `static/sw.js`, which cannot import from the app bundle. The
 * placeholder below means "no keypair generated yet" — push stays disabled
 * rather than failing in the browser.
 */
export const VAPID_PUBLIC_KEY =
	'BPCG8cbw2stzsRfKw2AkOo1ZSXTcODtsxfU8oDaRHRtzm9g2qtD9xRp_su9bOS5VPMRKxJHa_nS7IN34lcRxt94';

const SUBSCRIBE_URL = '/api/push/subscribe';
const UNSUBSCRIBE_URL = '/api/push/unsubscribe';

export type PushResult =
	{ ok: true } | { ok: false; reason: 'unsupported' | 'denied' | 'unconfigured' | 'error' };

/** True once a real VAPID public key is configured (see above). */
export function pushConfigured(): boolean {
	return !VAPID_PUBLIC_KEY.startsWith('REPLACE_');
}

/** True when the browser exposes both the Service Worker API and `PushManager`. */
export function pushSupported(): boolean {
	return (
		typeof navigator !== 'undefined' &&
		'serviceWorker' in navigator &&
		typeof window !== 'undefined' &&
		'PushManager' in window
	);
}

/**
 * Current notification permission. `'denied'` matters because permission can be
 * asked for only once: after a denial the user must go to the OS/browser
 * settings, so the UI explains that instead of re-prompting.
 */
export function pushPermission(): NotificationPermission | 'unsupported' {
	if (typeof Notification === 'undefined') return 'unsupported';
	return Notification.permission;
}

/**
 * Register the pass-through service worker. Idempotent and silent: registration
 * is required for push (and for Android's install prompt), but a failure must
 * never surface — the page works without it.
 */
export async function registerServiceWorker(): Promise<void> {
	if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
	try {
		await navigator.serviceWorker.register('/sw.js');
	} catch {
		// Nothing to tell the user: push simply stays unavailable.
	}
}

/**
 * Subscribe this device and register it with the server.
 *
 * MUST be called from a user gesture (a click handler): Safari — and iOS in
 * particular — rejects `Notification.requestPermission()` otherwise, and iOS
 * only supports push at all once the app is installed to the Home Screen.
 */
export async function subscribeToPush(): Promise<PushResult> {
	if (!pushSupported()) return { ok: false, reason: 'unsupported' };
	if (!pushConfigured()) return { ok: false, reason: 'unconfigured' };

	try {
		const permission = await Notification.requestPermission();
		if (permission !== 'granted') {
			return { ok: false, reason: permission === 'denied' ? 'denied' : 'error' };
		}

		const registration = await navigator.serviceWorker.ready;
		// Reuse an existing subscription so repeat calls never create a duplicate.
		const subscription =
			(await registration.pushManager.getSubscription()) ??
			(await registration.pushManager.subscribe({
				userVisibleOnly: true,
				applicationServerKey: VAPID_PUBLIC_KEY
			}));

		const response = await fetch(SUBSCRIBE_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(subscription.toJSON())
		});
		if (!response.ok) return { ok: false, reason: 'error' };

		return { ok: true };
	} catch {
		return { ok: false, reason: 'error' };
	}
}

/** Unsubscribe this device and tell the server to drop the row. */
export async function unsubscribeFromPush(): Promise<PushResult> {
	if (!pushSupported()) return { ok: false, reason: 'unsupported' };

	try {
		const registration = await navigator.serviceWorker.ready;
		const subscription = await registration.pushManager.getSubscription();
		if (!subscription) return { ok: true };

		const { endpoint } = subscription;
		await subscription.unsubscribe();

		const response = await fetch(UNSUBSCRIBE_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ endpoint })
		});
		if (!response.ok) return { ok: false, reason: 'error' };

		return { ok: true };
	} catch {
		return { ok: false, reason: 'error' };
	}
}

/** True when running as an installed PWA (`navigator.standalone` on iOS). */
export function isInstalledPwa(): boolean {
	if (typeof window === 'undefined') return false;
	const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
	return iosStandalone || window.matchMedia('(display-mode: standalone)').matches;
}

/**
 * True when the user needs the Add-to-Home-Screen guide instead of a subscribe
 * button: iOS delivers push only to an installed app.
 */
export function iosNeedsInstallGuide(): boolean {
	if (typeof navigator === 'undefined') return false;
	// iPadOS 13+ reports itself as a Mac, so a touch-capable Mac is an iPad.
	const isIos =
		/iPhone|iPad|iPod/.test(navigator.userAgent) ||
		(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	return isIos && !isInstalledPwa();
}
