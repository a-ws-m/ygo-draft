<script lang="ts">
	import { createEventDispatcher, onMount } from 'svelte';
	import { signInAnonymously } from '$lib/stores/authStore.svelte';
	import { store as themeStore } from '$lib/stores/themeStore.svelte';
	import PrivacyPolicyModal from '$lib/components/PrivacyPolicyModal.svelte';
	import feather from 'feather-icons';

	const dispatch = createEventDispatcher();

	let isProcessing = $state(false);
	let hcaptchaWidget = $state<any>(null);
	let hcaptchaToken = $state('');
	let hcaptchaLoaded = $state(false);
	let hcaptchaError = $state(false);
	let HCAPTCHA_SITE_KEY = import.meta.env.VITE_HCAPTCHA_SITE_KEY;
	let showPrivacyPolicy = $state(false);

	// Function to check if hCaptcha is loaded and render the widget
	function renderHcaptcha() {
		if (window.hcaptcha) {
			try {
				hcaptchaWidget = window.hcaptcha.render('hcaptcha-container', {
					sitekey: HCAPTCHA_SITE_KEY,
					theme: themeStore.useDarkMode ? 'dark' : 'light',
					callback: (token: string) => {
						hcaptchaToken = token;
					},
					'expired-callback': () => {
						hcaptchaToken = '';
					},
					'error-callback': () => {
						hcaptchaError = true;
					}
				});
				hcaptchaLoaded = true;
				hcaptchaError = false;
			} catch (error) {
				console.error('Error rendering hCaptcha:', error);
				hcaptchaError = true;
			}
		}
	}

	onMount(() => {
		// Check if hCaptcha is already loaded
		if (window.hcaptcha) {
			renderHcaptcha();
		} else {
			// Set up a listener to check when the script is loaded
			window.addEventListener('hCaptchaLoaded', renderHcaptcha);

			// Also set a timeout to check again in case the event isn't fired
			setTimeout(() => {
				if (!hcaptchaLoaded && window.hcaptcha) {
					renderHcaptcha();
				} else if (!hcaptchaLoaded) {
					hcaptchaError = true;
				}
			}, 3000);
		}

		return () => {
			window.removeEventListener('hCaptchaLoaded', renderHcaptcha);
		};
	});

	async function handleAnonymousLogin() {
		if (!hcaptchaToken) {
			alert('Please complete the captcha verification first');
			return;
		}

		isProcessing = true;
		try {
			const result = await signInAnonymously(hcaptchaToken);
			if (result.success) {
				dispatch('login');
			} else {
				alert('Anonymous login failed. Please try again.');
				// Reset hCaptcha
				if (window.hcaptcha) {
					window.hcaptcha.reset(hcaptchaWidget);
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

<svelte:head>
	<script
		src="https://js.hcaptcha.com/1/api.js"
		async
		defer
		onload={() => {
			window.dispatchEvent(new Event('hCaptchaLoaded'));
		}}
	></script>
</svelte:head>

<div class="card bg-base-200 mx-auto w-full max-w-md shadow-xl">
	<div class="card-body items-center text-center">
		<h2 class="card-title text-xl">Login to Start Drafting</h2>
		<p class="text-base-content/70">
			You need to login to create and participate in drafts. Sign in with one of the methods below
			to get started.
		</p>

		<div class="mt-4 w-full space-y-4">
			<!-- hCaptcha container with loading/error states -->
			<div class="my-4">
				{#if hcaptchaError}
					<div class="alert alert-error mb-2">
						<div>
							{@html feather.icons.alertTriangle.toSvg({ class: 'w-5 h-5' })}
							<span>Failed to load captcha. Please refresh the page and try again.</span>
						</div>
					</div>
				{:else if !hcaptchaLoaded}
					<div class="flex h-[78px] items-center justify-center">
						<span class="loading loading-spinner loading-md text-primary"></span>
						<span class="ml-2">Loading captcha...</span>
					</div>
				{/if}
				<div id="hcaptcha-container" class="flex justify-center"></div>

				<!-- hCaptcha privacy warning -->
				<div class="mt-2 text-xs opacity-70">
					This site is protected by hCaptcha and its
					<a
						href="https://www.hcaptcha.com/privacy"
						class="link link-primary"
						target="_blank"
						rel="noopener noreferrer">Privacy Policy</a
					>
					and
					<a
						href="https://www.hcaptcha.com/terms"
						class="link link-primary"
						target="_blank"
						rel="noopener noreferrer">Terms of Service</a
					> apply.
				</div>

				<!-- Privacy notice -->
				<div class="mt-3 text-sm opacity-80">
					By signing in, you agree to our
					<a
						href="#privacy"
						onclick={(e) => {
							e.preventDefault();
							togglePrivacyPolicy();
						}}
						class="link link-primary"
					>
						Privacy Policy
					</a>
				</div>
			</div>

			<button
				type="button"
				onclick={handleAnonymousLogin}
				disabled={isProcessing || !hcaptchaToken}
				class="btn btn-success w-full"
			>
				{@html feather.icons.user.toSvg({ class: 'w-5 h-5 mr-2' })}
				Continue Anonymously
			</button>
		</div>

		{#if isProcessing}
			<div class="mt-4 flex items-center justify-center">
				<span class="loading loading-spinner loading-md text-primary mr-2"></span>
				<span>Processing...</span>
			</div>
		{/if}
	</div>
</div>

{#if showPrivacyPolicy}
	<PrivacyPolicyModal onClose={togglePrivacyPolicy} />
{/if}

<style>
	:global(.h-captcha) {
		display: inline-block;
	}
</style>
