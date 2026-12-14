import { authClient } from '#lib/auth-client.ts';
import { goto } from '$app/navigation';
import { browser } from '$app/env';
import { resolve } from '$app/paths';
import type { ResolvedPathname } from '$app/types';

// Create a store object instead of individual exported states
type AuthSession = typeof authClient.$Infer.Session;
export const store = $state({
	session: null as AuthSession | null,
	loading: true,
	previousPath: null as ResolvedPathname | null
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
export function savePreviousPath(path: ResolvedPathname) {
	if (browser) {
		store.previousPath = path;
		localStorage.setItem('previousPath', path);
	}
}

// Get the saved path and clear it
export function getPreviousPath(): ResolvedPathname {
	if (browser) {
		// Written by savePreviousPath(): already an app-internal resolved pathname.
		const path = (localStorage.getItem('previousPath') as ResolvedPathname | null) ?? resolve('');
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
		await completePendingConnect();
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
	await completePendingConnect();
	return { success: true, data };
}

// Start a social sign-in. The provider redirects the browser away, so there is
// nothing to POST a Turnstile token to (the server's captcha `endpoints`
// deliberately omit `/sign-in/social`) and no session to refresh here.
export async function signInWithProvider(provider: 'github' | 'discord') {
	// A deferred "connect Discord" intent (see `savePendingConnect`) has to
	// survive this redirect and be finished once the visitor is signed in, so
	// steer the return trip: signing in with the provider they wanted to connect
	// already links it (land on the confirmation), any other provider returns to
	// the connect intent, which `/my` runs.
	const pending = getPendingConnect();
	if (pending) clearPendingConnect();
	const callbackURL =
		pending && provider === pending
			? `/my?connected=${provider}`
			: pending
				? `/my?connect=${pending}`
				: undefined;
	const { data, error } = await authClient.signIn.social(
		callbackURL ? { provider, callbackURL, errorCallbackURL: '/my' } : { provider }
	);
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
	await completePendingConnect();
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

// ── Connected accounts ───────────────────────────────────────────────────────
// Discord is the only provider the app offers as a *connection* (GitHub is a
// sign-in method too, but linking it to an existing account is Discord-only for
// now), so these helpers are Discord-specific.

export type LinkedAccount = {
	/** better-auth `account` row id — the unlink key, not the provider's id. */
	id: string;
	providerId: string;
	accountId: string;
};

// The Discord bot sends people to `/my?connect=discord`. A signed-out visitor
// can't start the OAuth flow yet, so the intent rides localStorage until they
// finish signing in — the sign-in helpers above then run the link for the
// now-current session type.
// shortcut: the stored intent never expires, so an abandoned one still fires on
// the next in-page sign-in; add a timestamp if that ever surprises someone.
const PENDING_CONNECT_KEY = 'pendingConnect';

export function savePendingConnect() {
	if (browser) localStorage.setItem(PENDING_CONNECT_KEY, 'discord');
}

export function getPendingConnect(): 'discord' | null {
	if (!browser) return null;
	return localStorage.getItem(PENDING_CONNECT_KEY) === 'discord' ? 'discord' : null;
}

export function clearPendingConnect() {
	if (browser) localStorage.removeItem(PENDING_CONNECT_KEY);
}

// One link attempt at a time. `connectDiscord` hands the browser to the OAuth
// provider, so two callers reacting to the same `?connect=discord` (the store
// helper and the `/my` panel) must not start competing redirects. Reset on
// failure so the visitor can retry; a success ends in a full page load.
let connectInFlight = false;

// Connect Discord to the current session. The correct call depends on the
// session type:
//  - anonymous: `signIn.social` mints a *permanent* user, fires the anonymous
//    plugin's `onLinkAccount` (migrating drafts/cubes/favourites) and deletes
//    the anon row — so the guest's session becomes permanent.
//  - permanent: `linkSocial` attaches Discord to the existing account.
// The provider redirects away on success; only pre-OAuth failures (401/403)
// land here. A link *refusal* returns to `/my?error=…` (see the panel).
export async function connectDiscord() {
	if (connectInFlight) return { success: true };
	connectInFlight = true;

	const callbackURL = '/my?connected=discord';
	const errorCallbackURL = '/my';
	const isAnonymous = !!store.session?.user?.isAnonymous;
	const { error } = isAnonymous
		? await authClient.signIn.social({ provider: 'discord', callbackURL, errorCallbackURL })
		: await authClient.linkSocial({ provider: 'discord', callbackURL, errorCallbackURL });

	if (error) {
		connectInFlight = false;
		return { success: false, error };
	}
	return { success: true };
}

// Finish a deferred "connect Discord" intent after an in-page sign-in: clear it
// and start the link for the now-current session type. No-op without an intent.
async function completePendingConnect() {
	if (!getPendingConnect()) return;
	clearPendingConnect();
	await connectDiscord();
}

// The provider accounts linked to the signed-in user.
export async function listLinkedAccounts() {
	const { data, error } = await authClient.listAccounts();
	if (error) return { success: false as const, error };
	return { success: true as const, data: (data ?? []) as LinkedAccount[] };
}

// Detach a linked provider. `id` is the account row id (from
// `listLinkedAccounts`), not the provider's account id.
export async function unlinkAccount(id: string) {
	const { error } = await authClient.unlinkAccount({ accountId: id });
	if (error) return { success: false as const, error };
	return { success: true as const };
}
