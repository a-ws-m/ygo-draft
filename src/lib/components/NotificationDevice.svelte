<script lang="ts">
	import { onMount } from 'svelte';
	import Panel from '#lib/ui/Panel.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import {
		iosNeedsInstallGuide,
		pushConfigured,
		pushPermission,
		pushSupported,
		subscribeToPush,
		unsubscribeFromPush
	} from '#lib/push-client.ts';
	import { armChime, chimeEnabled, playChime, setChimeEnabled } from '#lib/utils/chime.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';

	/**
	 * "This device" notifications block on `/my`. Permission is per device and only
	 * the browser knows it, so the state lives here and is unknown to the server.
	 * `checking` is the SSR/first-render state, so hydration always agrees.
	 *
	 * Nothing here prompts on load: browsers only grant permission during a user
	 * gesture, and a denial cannot be undone from the page.
	 */
	type DeviceState =
		'checking' | 'unsupported' | 'unconfigured' | 'ios-install' | 'denied' | 'subscribed' | 'off';

	let deviceStatus = $state<DeviceState>('checking');
	let busy = $state(false);
	let notice = $state<string | null>(null);
	// Page-context chime preference: per account, stored on this device (a sound is
	// a property of the device that plays it, like the theme).
	let sound = $state(true);
	const userId = $derived(authStore.session?.user?.id);

	onMount(() => {
		sound = chimeEnabled(userId);
		if (!pushSupported() || pushPermission() === 'unsupported') {
			deviceStatus = 'unsupported';
			return;
		}
		if (!pushConfigured()) {
			// No VAPID keypair on this deployment: nothing to subscribe to yet.
			deviceStatus = 'unconfigured';
			return;
		}
		// iOS only delivers push to an app installed on the Home Screen.
		if (iosNeedsInstallGuide()) {
			deviceStatus = 'ios-install';
			return;
		}
		const permission = pushPermission();
		if (permission === 'denied') {
			deviceStatus = 'denied';
			return;
		}
		if (permission === 'granted') {
			void syncDevice();
			return;
		}
		deviceStatus = 'off';
	});

	/**
	 * Already permitted: reflect whether this device holds a subscription, and
	 * re-post it. `pushsubscriptionchange` is unreliable (notably on Safari), so an
	 * endpoint rotated by the browser would otherwise be lost silently. The route
	 * upserts, so re-posting a known subscription is a no-op — this is the reconcile
	 * on each visit. The stored endpoint is deliberately never sent to the client
	 * (it is a capability URL), so there is nothing to compare it against here.
	 */
	async function syncDevice() {
		try {
			// `getRegistration()` resolves at once (unlike `ready`, which waits for a
			// worker that might never come), so this can never hang on "Checking…".
			const registration = await navigator.serviceWorker.getRegistration();
			const subscription = await registration?.pushManager.getSubscription();
			if (!subscription) {
				deviceStatus = 'off';
				return;
			}
			deviceStatus = 'subscribed';
			void fetch('/api/push/subscribe', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(subscription.toJSON())
			}).catch(() => {
				// Best effort: a failed reconcile must never surface or block.
			});
		} catch {
			deviceStatus = 'off';
		}
	}

	async function enable() {
		busy = true;
		notice = null;
		// Must run from this click: browsers only grant permission during a gesture.
		const result = await subscribeToPush();
		busy = false;
		if (result.ok) {
			deviceStatus = 'subscribed';
		} else if (result.reason === 'denied') {
			deviceStatus = 'denied';
		} else if (result.reason === 'unsupported') {
			deviceStatus = 'unsupported';
		} else if (result.reason === 'unconfigured') {
			deviceStatus = 'unconfigured';
		} else {
			notice = 'That did not work. Please try again.';
		}
	}

	async function disable() {
		busy = true;
		notice = null;
		const result = await unsubscribeFromPush();
		busy = false;
		if (result.ok) deviceStatus = 'off';
		else notice = 'That did not work. Please try again.';
	}

	function toggleSound(checked: boolean) {
		sound = checked;
		setChimeEnabled(userId, checked);
		// This click is a gesture, so it can arm audio and preview the chime.
		if (checked) {
			armChime();
			playChime();
		}
	}
</script>

<Panel title="Notifications" data-testid="notification-device">
	<div class="gap-gutter-md flex flex-col">
		{#if deviceStatus === 'checking'}
			<p class="text-body-md text-on-surface-variant">Checking this device…</p>
		{:else if deviceStatus === 'unsupported'}
			<Alert variant="info">
				This browser cannot show push notifications. You can still hear the draft chime while the
				tab is open.
			</Alert>
		{:else if deviceStatus === 'unconfigured'}
			<Alert variant="info" title="Push is not set up yet">
				This deployment has no push keypair, so turn alerts are unavailable. The draft chime still
				works while the tab is open.
			</Alert>
		{:else if deviceStatus === 'ios-install'}
			<Alert variant="warning" title="Add YGO Draft to your Home Screen first">
				On iPhone and iPad, notifications only arrive once the app is installed. Tap Share, choose
				Add to Home Screen, then open YGO Draft from your Home Screen and turn notifications on
				here.
			</Alert>
		{:else if deviceStatus === 'denied'}
			<Alert variant="warning" title="Notifications are blocked for this browser">
				Your browser will not ask again. To receive turn alerts, allow notifications for YGO Draft
				in your browser or device settings, then reload this page.
			</Alert>
		{:else if deviceStatus === 'subscribed'}
			<div class="gap-gutter-sm flex flex-wrap items-center justify-between">
				<div class="gap-gutter-xs flex flex-col">
					<p class="text-label-lg text-on-surface font-semibold">
						Notifications are on for this device
					</p>
					<p class="text-body-md text-on-surface-variant">
						You'll be alerted when a draft reaches your turn and this device is away.
					</p>
				</div>
				<Button variant="secondary" size="sm" loading={busy} onclick={disable}>
					Turn off on this device
				</Button>
			</div>
		{:else}
			<div class="gap-gutter-sm flex flex-wrap items-center justify-between">
				<div class="gap-gutter-xs flex flex-col">
					<p class="text-label-lg text-on-surface font-semibold">
						Notifications are off for this device
					</p>
					<p class="text-body-md text-on-surface-variant">
						Your browser only asks once. If you block it, re-allow it in your browser or device
						settings.
					</p>
				</div>
				<Button size="sm" loading={busy} onclick={enable}>Turn on notifications</Button>
			</div>
		{/if}

		{#if notice}
			<Alert variant="error">{notice}</Alert>
		{/if}

		<div class="border-outline-variant gap-gutter-xs pt-gutter-md flex flex-col border-t">
			<Switch
				checked={sound}
				label="Chime when it's my turn"
				onchange={() => toggleSound(!sound)}
			/>
			<p class="text-body-md text-on-surface-variant">
				Plays in this browser while a draft tab is open in the background, so you hear your turn
				without a system notification. Browsers only allow sound after you have clicked once on the
				page.
			</p>
		</div>
	</div>
</Panel>
