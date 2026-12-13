import { authClient } from '#lib/auth-client.ts';
import { goto } from '$app/navigation';
import { browser } from '$app/env';
import { resolve } from '$app/paths';

// Create a store object instead of individual exported states
type AuthSession = typeof authClient.$Infer.Session;
export const store = $state({
	session: null as AuthSession | null,
	loading: true,
	previousPath: null as string | null
});

// Initialize the store with the current session if any
export async function initializeAuth() {
	try {
		const { data } = await authClient.getSession();
		store.session = data ?? null;
		return data;
	} catch (error) {
		console.error('Error initializing auth:', error);
		store.session = null;
	} finally {
		store.loading = false;
	}
}

// Save the current path before redirecting to auth
export function savePreviousPath(path: string) {
	if (browser) {
		store.previousPath = path;
		localStorage.setItem('previousPath', path);
	}
}

// Get the saved path and clear it
export function getPreviousPath() {
	if (browser) {
		const path = localStorage.getItem('previousPath') || resolve('');
		localStorage.removeItem('previousPath');
		return path;
	}
	return resolve('');
}

// Sign in anonymously with captcha verification. The Turnstile token rides the
// `x-captcha-response` header the server's captcha plugin checks.
export async function signInAnonymous(captchaToken: string) {
	try {
		store.loading = true;
		const { data, error } = await authClient.signIn.anonymous({
			fetchOptions: { headers: { 'x-captcha-response': captchaToken } }
		});

		if (error) throw error;
		await initializeAuth();
		return { success: true, data };
	} catch (error) {
		console.error('Error signing in anonymously:', error);
		return { success: false, error };
	} finally {
		store.loading = false;
	}
}

// Sign in with email + password (endpoint isn't bot-guarded, so no captcha).
export async function signInWithEmail(email: string, password: string) {
	const { data, error } = await authClient.signIn.email({ email, password });
	if (error) return { success: false, error };
	await initializeAuth();
	return { success: true, data };
}

// Start a social sign-in. The provider redirects the browser away, so there is
// nothing to POST a Turnstile token to (the server's captcha `endpoints`
// deliberately omit `/sign-in/social`) and no session to refresh here.
export async function signInWithProvider(provider: 'github' | 'discord') {
	const { data, error } = await authClient.signIn.social({ provider });
	if (error) return { success: false, error };
	return { success: true, data };
}

// Create a permanent account. This links the current anonymous session (the
// server migrates its drafts before the anon row is deleted) and triggers the
// verification email. The Turnstile token rides the `x-captcha-response` header
// the server's captcha plugin checks on `/sign-up/email`.
export async function signUpWithEmail(email: string, password: string, captchaToken: string) {
	// The display name is chosen server-side — a card name, de-duplicated — so an
	// address never becomes a public name and names stay unique. better-auth
	// requires the field, so send an empty one; the server's `user.create` hook
	// fills it in.
	const { data, error } = await authClient.signUp.email(
		{ email, password, name: '' },
		{ headers: { 'x-captcha-response': captchaToken } }
	);
	if (error) return { success: false, error };
	await initializeAuth();
	return { success: true, data };
}

// Re-send the verification email for an account that hasn't verified yet.
export async function resendVerificationEmail(email: string) {
	const { error } = await authClient.sendVerificationEmail({ email });
	return { success: !error, error };
}

// Sign out a user
export async function signOut() {
	try {
		store.loading = true;
		await authClient.signOut();

		const path = getPreviousPath();
		goto(path);
	} catch (error) {
		console.error('Error signing out:', error);
	} finally {
		store.session = null;
		store.loading = false;
	}
}

// Delete user account. Anonymous sessions have no email/password to re-auth
// with, so they go through the anonymous plugin's own endpoint; permanent
// accounts keep the `/api/account/delete` seam (which will add password
// confirmation later). Either way, end signed out on the home page.
export async function deleteAccount() {
	try {
		if (!store.session) {
			throw new Error('You must be logged in to delete your account');
		}

		store.loading = true;

		if (store.session.user.isAnonymous) {
			const { error } = await authClient.deleteAnonymousUser();
			if (error) throw error;
		} else {
			const res = await fetch('/api/account/delete', { method: 'POST' });
			if (!res.ok) throw new Error('Failed to delete account');
		}

		// Sign out the user after account deletion
		await authClient.signOut();
		store.session = null;

		// Redirect to home page
		goto(resolve(''));

		return { success: true };
	} catch (error) {
		console.error('Error deleting account:', error);
		return { success: false, error };
	} finally {
		store.loading = false;
	}
}

// Subscribe to auth changes (better-auth's reactive session atom).
export function subscribeToAuthChanges() {
	const session = authClient.useSession();
	return session.subscribe((value) => {
		store.session = value.data ?? null;
		store.loading = value.isPending;
	});
}
