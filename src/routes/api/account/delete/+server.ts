import { json } from '@sveltejs/kit';
import { auth } from '$lib/server/auth';

/**
 * Self-serve account deletion (GDPR). Anonymous users can also use better-auth's
 * built-in `POST /api/auth/delete-anonymous-user`; this route is the single seam
 * that will keep working for real accounts (which add a password/token later).
 */
export const POST = async ({ request }) => {
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return new Response('Unauthorized', { status: 401 });

	await auth.api.deleteUser({ headers: request.headers, body: {} });
	return json({ success: true });
};
