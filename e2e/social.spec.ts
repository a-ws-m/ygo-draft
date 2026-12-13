/**
 * Browser-level tests for the friends / presence surface (F5-5).
 *
 * Two verified (permanent, email-verified) contexts drive the `/my` friends UI:
 * add by handle, see the incoming request, accept, and confirm the mutual
 * online dot. Also asserts the distinct unknown-handle error and the
 * anonymous sign-in prompt.
 *
 * Handles and emails carry a per-run suffix because the `user` rows persist in
 * local D1 between runs. Non-localhost requests are aborted (the sign-in prompt
 * loads Turnstile from Cloudflare), so no test touches the network.
 */
import { expect, test, type BrowserContext } from '@playwright/test';
import { BASE, signIn, signUpPermanent } from './helpers';

const RUN = Date.now().toString(36);

/** Abort every non-localhost request so no test touches the network. */
async function guardNetwork(context: BrowserContext) {
	await context.route('**/*', (route) => {
		const url = new URL(route.request().url());
		if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return route.continue();
		return route.abort();
	});
}

/** Claim a handle for this context's account (handles are globally unique). */
async function setHandle(context: BrowserContext, handle: string) {
	const res = await context.request.patch('/api/profile', {
		headers: { origin: BASE },
		data: { handle }
	});
	expect(res.status(), 'set handle').toBe(200);
}

test('two verified users: request, accept, mutual online, unknown handle', async ({ browser }) => {
	const ctxA = await browser.newContext();
	const ctxB = await browser.newContext();
	await guardNetwork(ctxA);
	await guardNetwork(ctxB);

	const aHandle = `alice-${RUN}`;
	const bHandle = `bob-${RUN}`;
	await signUpPermanent(ctxA, `alice-${RUN}@e2e.test`, 'password1234');
	await signUpPermanent(ctxB, `bob-${RUN}@e2e.test`, 'password1234');
	await setHandle(ctxA, aHandle);
	await setHandle(ctxB, bHandle);

	const A = await ctxA.newPage();
	await A.goto('/my');
	await expect(A.getByTestId('friend-add')).toBeVisible();

	// A adds B by handle → B lands in A's outgoing list.
	await A.getByTestId('friend-add-input').fill(bHandle);
	await A.getByTestId('friend-add-submit').click();
	await expect(A.getByTestId('friend-outgoing')).toContainText(`@${bHandle}`);

	// B sees the incoming request and accepts it.
	const B = await ctxB.newPage();
	await B.goto('/my');
	await expect(B.getByTestId('friend-incoming')).toContainText(`@${aHandle}`);
	await B.getByTestId('friend-accept').click();

	// Both reload: each sees the other as a friend, online (fresh heartbeat).
	await A.reload();
	await B.reload();
	await expect(A.getByTestId('friends-list').getByTestId('friend-row')).toContainText(
		`@${bHandle}`
	);
	await expect(B.getByTestId('friends-list').getByTestId('friend-row')).toContainText(
		`@${aHandle}`
	);
	await expect(A.getByTestId('friend-row').getByTestId('friend-online')).toBeVisible();
	await expect(B.getByTestId('friend-row').getByTestId('friend-online')).toBeVisible();

	// Unknown handle: the API's distinct 404 message, not a generic failure.
	const unknown = `nobody-${RUN}`;
	await A.getByTestId('friend-add-input').fill(unknown);
	await A.getByTestId('friend-add-submit').click();
	await expect(A.getByText(`No account with the handle @${unknown}.`)).toBeVisible();

	await ctxA.close();
	await ctxB.close();
});

test('anonymous visitor sees the sign-in prompt instead of the friends form', async ({
	browser
}) => {
	const ctx = await browser.newContext();
	await guardNetwork(ctx);
	await signIn(ctx);
	const page = await ctx.newPage();

	await page.goto('/my');
	await expect(page.getByTestId('friend-add')).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Login to Start Drafting' })).toBeVisible();

	await ctx.close();
});
