import { authClient } from '$lib/auth-client';
import { goto } from '$app/navigation';
import { browser } from '$app/environment';
import { base } from '$app/paths';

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
        const path = localStorage.getItem('previousPath') || base;
        localStorage.removeItem('previousPath');
        return path;
    }
    return base;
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

// Delete user account
export async function deleteAccount() {
    try {
        if (!store.session) {
            throw new Error('You must be logged in to delete your account');
        }

        store.loading = true;

        // Server route deletes the better-auth user for the current session.
        const res = await fetch('/api/account/delete', { method: 'POST' });
        if (!res.ok) throw new Error('Failed to delete account');

        // Sign out the user after account deletion
        await authClient.signOut();
        store.session = null;

        // Redirect to home page
        goto(base);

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
