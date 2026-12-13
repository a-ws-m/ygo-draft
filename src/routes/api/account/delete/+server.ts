import { auth } from '#lib/server/auth.ts';
import { env } from 'cloudflare:workers';
import { clearPublishedCubeAuthors, clearUserVerificationTokens } from '#lib/server/gdpr.ts';

/**
 * Self-serve account deletion (GDPR). Anonymous users can also use better-auth's
 * built-in `POST /api/auth/delete-anonymous-user`; this route is the single seam
 * that will keep working for real accounts (which add a password/token later).
 */
export const POST = async ({ request }) => {
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return new Response('Unauthorized', { status: 401 });

	// Strip the author-name snapshot from the user's published cubes while
	// `author_id` still points at them (the FK nulls it when the row goes, after
	// which the cubes can no longer be attributed). Done here, not in a
	// `deleteUser` hook: those only fire on the `/delete-user` endpoint, whereas
	// the anonymous plugin's `onLinkAccount` (upgrade) and
	// `/delete-anonymous-user` call `internalAdapter.deleteUser` directly. Keeping
	// the clearing in this one permanent-account seam leaves those paths alone.
	await clearPublishedCubeAuthors(env.DB, session.user.id);
	// Same window: `session.user.email` is the address the now-deleted row held.
	await clearUserVerificationTokens(env.DB, session.user.id, session.user.email);

	await auth.api.deleteUser({ headers: request.headers, body: {} });
	return Response.json({ success: true });
};
