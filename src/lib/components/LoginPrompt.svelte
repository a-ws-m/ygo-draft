<script lang="ts">
	import { onMount } from 'svelte';
	import { signInAnonymous } from '#lib/stores/authStore.svelte.ts';
	import { store as themeStore } from '#lib/stores/themeStore.svelte.ts';
	import PrivacyPolicyModal from '#lib/components/PrivacyPolicyModal.svelte';
	import Card from '#lib/ui/Card.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Loading from '#lib/ui/Loading.svelte';

	let { onLogin = undefined }: { onLogin?: () => void } = $props();

	let isProcessing = $state(false);
	let turnstileWidget = $state<any>(null);
	let turnstileToken = $state('');
	let turnstileLoaded = $state(false);
	let turnstileError = $state(false);
	let showPrivacyPolicy = $state(false);

	const link =
		'text-[var(--primary)] underline underline-offset-2 hover:text-primary-container focus-visible:ring-2 focus-visible:ring-[var(--primary)] rounded-sm focus-visible:outline-none';

	// The public sitekey lives in the Worker env (`.dev.vars` is not inlined by
	// `vite build`), so fetch `/api/public-config` at runtime; fall back to a
	// build-time `VITE_*` value if one was inlined. Shared across remounts.
	let sitekeyPromise: Promise<string> | null = null;
	function loadSitekey() {
		if (!sitekeyPromise) {
			sitekeyPromise = fetch('/api/public-config')
				.then(async (res) => (res.ok ? ((await res.json()) as { turnstileSitekey?: string }) : {}))
				.then((config) => config.turnstileSitekey || import.meta.env.VITE_TURNSTILE_SITEKEY || '')
				.catch(() => import.meta.env.VITE_TURNSTILE_SITEKEY || '');
		}
		return sitekeyPromise;
	}

	// Render the widget once Turnstile is loaded and the sitekey is known.
	async function renderTurnstile() {
		const turnstile = (window as any).turnstile;
		if (!turnstile) return;

		const sitekey = await loadSitekey();
		if (!sitekey) {
			turnstileError = true;
			return;
		}

		try {
			// Turnstile's `render` wants an element or a CSS selector (not a bare id).
			const container = document.getElementById('turnstile-container');
			if (!container) throw new Error('Turnstile container not found');
			turnstileWidget = turnstile.render(container, {
				sitekey,
				theme: themeStore.useDarkMode ? 'dark' : 'light',
				callback: (token: string) => {
					turnstileToken = token;
				},
				'expired-callback': () => {
					turnstileToken = '';
				},
				'error-callback': () => {
					turnstileError = true;
				}
			});
			turnstileLoaded = true;
			turnstileError = false;
		} catch (error) {
			console.error('Error rendering Turnstile:', error);
			turnstileError = true;
		}
	}

	onMount(() => {
		// Load the Turnstile script once (idempotent across remounts).
		let script: HTMLScriptElement | null = null;
		const onLoad = () => renderTurnstile();

		if ((window as any).turnstile) {
			onLoad();
		} else {
			script = document.querySelector<HTMLScriptElement>('script[data-turnstile]');
			if (!script) {
				script = document.createElement('script');
				script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
				script.async = true;
				script.defer = true;
				script.dataset.turnstile = '';
				document.head.appendChild(script);
			}
			script.addEventListener('load', onLoad);
			// The script may have finished between the checks above.
			if ((window as any).turnstile) onLoad();
		}

		// Fallback: if the widget still hasn't rendered, surface the error.
		const timeout = setTimeout(() => {
			if (!turnstileLoaded && !(window as any).turnstile) turnstileError = true;
		}, 3000);

		return () => {
			clearTimeout(timeout);
			script?.removeEventListener('load', onLoad);
			// Release the widget so its callbacks don't outlive this component.
			if (turnstileWidget != null && (window as any).turnstile) {
				(window as any).turnstile.remove(turnstileWidget);
				turnstileWidget = null;
			}
		};
	});

	async function handleAnonymousLogin() {
		if (!turnstileToken) {
			alert('Please complete the captcha verification first');
			return;
		}

		isProcessing = true;
		try {
			const result = await signInAnonymous(turnstileToken);
			if (result.success) {
				onLogin?.();
			} else {
				alert('Anonymous login failed. Please try again.');
				// Reset Turnstile
				if ((window as any).turnstile) {
					(window as any).turnstile.reset(turnstileWidget);
				}
			}
		} catch (error) {
			console.error('Error signing in anonymously:', error);
		} finally {
			isProcessing = false;
		}
	}

	function togglePrivacyPolicy() {
		showPrivacyPolicy = !showPrivacyPolicy;
	}
</script>

<Card class="mx-auto w-full max-w-md">
	<div class="gap-gutter-md flex flex-col items-center text-center">
		<h2 class="font-display text-title-lg text-on-surface">Login to Start Drafting</h2>
		<p class="font-body text-body-md text-on-surface-variant">
			You need to login to create and participate in drafts. Sign in with one of the methods below
			to get started.
		</p>

		<div class="gap-gutter-md mt-gutter-md flex w-full flex-col">
			<!-- Turnstile container with loading/error states -->
			<div class="my-gutter-md">
				{#if turnstileError}
					<div class="mb-gutter-sm">
						<Alert variant="error">
							Failed to load captcha. Please refresh the page and try again.
						</Alert>
					</div>
				{:else if !turnstileLoaded}
					<div class="gap-gutter-sm flex h-[78px] items-center justify-center">
						<Loading size="md" />
						<span class="font-body text-body-md text-on-surface-variant">Loading captcha...</span>
					</div>
				{/if}
				<div id="turnstile-container" class="flex justify-center"></div>

				<!-- Turnstile privacy warning -->
				<p class="mt-gutter-sm font-body text-label-sm text-on-surface-variant">
					<span>
						This site is protected by Cloudflare Turnstile and its
						<a
							href="https://www.cloudflare.com/privacypolicy/"
							class={link}
							target="_blank"
							rel="noopener noreferrer">Privacy Policy</a
						>
						and
						<a
							href="https://www.cloudflare.com/website-terms/"
							class={link}
							target="_blank"
							rel="noopener noreferrer">Terms of Service</a
						>
						apply.
					</span>
				</p>

				<!-- Privacy notice -->
				<p class="mt-gutter-sm font-body text-label-sm text-on-surface-variant">
					By signing in, you agree to our
					<a
						href="#privacy"
						onclick={(e) => {
							e.preventDefault();
							togglePrivacyPolicy();
						}}
						class={link}
					>
						Privacy Policy
					</a>
				</p>
			</div>

			<Button
				variant="primary"
				icon="user"
				class="w-full"
				onclick={handleAnonymousLogin}
				disabled={isProcessing || !turnstileToken}
			>
				Continue Anonymously
			</Button>
		</div>

		{#if isProcessing}
			<div class="gap-gutter-sm mt-gutter-md flex items-center justify-center">
				<Loading size="md" />
				<span class="font-body text-body-md text-on-surface-variant">Processing...</span>
			</div>
		{/if}
	</div>
</Card>

{#if showPrivacyPolicy}
	<PrivacyPolicyModal onClose={togglePrivacyPolicy} />
{/if}
