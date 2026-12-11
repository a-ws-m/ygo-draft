import { error } from '@sveltejs/kit';
import type { auth } from '#lib/server/auth.ts';

/** The session user shape inferred from the server auth instance. */
export type SessionUser = typeof auth.$Infer.Session.user;

/**
 * Publishing a cube (and, per F5/F7, upvoting and adding friends) requires a
 * permanent account with a verified email. Anonymous guests — and permanent
 * accounts that haven't clicked their verification link — cannot.
 */
export function canPublish(user: SessionUser | undefined | null): boolean {
	return !!user && !user.isAnonymous && user.emailVerified;
}

/** Route-guard form of `canPublish`: returns the user or throws 403. */
export function requireVerified(user: SessionUser | undefined | null): SessionUser {
	if (!user || !canPublish(user)) error(403, 'A verified account is required');
	return user;
}
