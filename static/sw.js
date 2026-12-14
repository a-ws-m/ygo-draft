/*
 * YGO Draft service worker — a deliberate pass-through.
 *
 * It exists for two reasons only: Web Push, and the registered-worker criterion
 * Chrome/Android wants before offering to install the app. It caches NOTHING.
 *
 * Never add caching here: every page is authenticated and live, and a cached
 * shell can render a signed-in DOM after logout or show a stale draft room.
 *
 * Never add skipWaiting()/clients.claim(): a new worker must wait until the user
 * reloads, or a deploy can swap JS mid-draft and render a mixed-version page.
 * (That is why there are no install/activate handlers at all.)
 */

// Public by design — this key ships to every browser anyway. A static worker
// cannot import from the app bundle, so this is a second copy of the key in
// src/lib/push-client.ts; all three copies (here, the client, and the
// VAPID_PUBLIC_KEY var in wrangler.jsonc) must match the server's private key.
const VAPID_PUBLIC_KEY = 'BPCG8cbw2stzsRfKw2AkOo1ZSXTcODtsxfU8oDaRHRtzm9g2qtD9xRp_su9bOS5VPMRKxJHa_nS7IN34lcRxt94';
const RESUBSCRIBE_URL = '/api/push/resubscribe';

const DEFAULT_TITLE = 'YGO Draft';
const DEFAULT_URL = '/';
const DEFAULT_TAG = 'ygo-draft';
const ICON_URL = '/icon-192.png';

// A registered fetch handler is the installability requirement. One line:
// forward to the network with no cache reads, no cache writes and no route
// special-casing (in particular, never intercept /api/*).
self.addEventListener('fetch', (event) => {
	event.respondWith(fetch(event.request));
});

// Payload contract: { title, body, url, tag }.
self.addEventListener('push', (event) => {
	event.waitUntil(showNotice(event.data));
});

/**
 * Always show the notification.
 *
 * There is deliberately no "is a window focused?" check here: the server already
 * suppresses the push for any player with a connected room socket (the hidden-tab
 * case is covered by the page's own chime), so anything that reaches this worker
 * is for a user who is away and must be told. A client-side visibility gate also
 * cannot see a second device, and iOS revokes the push permission when a push
 * arrives without a visible notification — so gating here risks losing the
 * permission itself.
 */
async function showNotice(data) {
	const payload = await parsePayload(data);
	const options = {
		body: str(payload.body),
		// A superseded turn notice for the same draft replaces a pending one.
		tag: str(payload.tag) || DEFAULT_TAG,
		data: { url: str(payload.url) || DEFAULT_URL },
		icon: ICON_URL,
		renotify: true
	};

	// iOS revokes the push permission when a push arrives without a visible
	// notification, so a notification is shown on every platform — even for a
	// malformed payload.
	await self.registration.showNotification(str(payload.title) || DEFAULT_TITLE, options);
}

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const target = new URL(str(event.notification.data?.url) || DEFAULT_URL, self.location.origin)
		.href;

	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
			for (const client of windows) {
				if (new URL(client.url).origin === self.location.origin) {
					await client.focus();
					if (typeof client.navigate === 'function') await client.navigate(target);
					return;
				}
			}
			if (self.clients.openWindow) await self.clients.openWindow(target);
		})()
	);
});

// The push service invalidated the subscription. Re-subscribe with the same
// VAPID key and hand the server the new subscription so it replaces the stored
// row. Same-origin, so the session cookie (when present) authenticates it; the
// route also accepts the old endpoint as the capability.
self.addEventListener('pushsubscriptionchange', (event) => {
	event.waitUntil(
		(async () => {
			try {
				const subscription =
					event.newSubscription ??
					(await self.registration.pushManager.subscribe({
						userVisibleOnly: true,
						applicationServerKey: VAPID_PUBLIC_KEY
					}));
				await fetch(RESUBSCRIBE_URL, {
					method: 'POST',
					credentials: 'same-origin',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						...subscription.toJSON(),
						oldEndpoint: event.oldSubscription?.endpoint ?? null
					})
				});
			} catch {
				// Best effort: the next visit's reconcile re-posts the live subscription.
			}
		})()
	);
});

/** Parse a push payload, tolerating missing or non-JSON data. */
async function parsePayload(data) {
	if (!data) return {};
	try {
		const parsed = data.json();
		return parsed && typeof parsed === 'object' ? parsed : {};
	} catch {
		// Not JSON (or already consumed): fall back to the raw text as the body.
		return { body: await data.text() };
	}
}

/** Coerce a payload field to a non-empty string. */
function str(value) {
	return typeof value === 'string' && value ? value : '';
}
