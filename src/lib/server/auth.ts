import {
	BETTER_AUTH_URL,
	BETTER_AUTH_SECRET,
	TURNSTILE_SECRET_KEY,
	GITHUB_CLIENT_ID,
	GITHUB_CLIENT_SECRET,
	DISCORD_CLIENT_ID,
	DISCORD_CLIENT_SECRET
} from '$app/env/private';
import { building } from '$app/env';
import { env, waitUntil } from 'cloudflare:workers';
import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous, captcha } from 'better-auth/plugins';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { getRequestEvent } from '$app/server';
import { sql } from 'drizzle-orm';
import { db } from '#lib/server/db/index.ts';
import * as schema from '#lib/server/db/schema.ts';
import { sendEmail } from '#lib/server/email.ts';
import { generateUniqueDisplayName } from '#lib/server/display-name.ts';
import { relinkParticipants } from '#lib/server/participant-link.ts';

/**
 * Cloudflare's always-passing Turnstile *test* secret. Used only when no real
 * secret is configured (local dev). Production MUST set the real secret with
 * `npx wrangler secret put TURNSTILE_SECRET_KEY`.
 */
const TURNSTILE_TEST_SECRET = '1x0000000000000000000000000000000AA';

/**
 * A social-provider config, or `undefined` when either credential is missing or
 * empty — better-auth drops an `undefined` provider, so a blank/partial pair
 * (Google is deliberately not configured) is omitted rather than breaking
 * sign-in. `mapProfileToUser` always returns an empty `name`: `user.name` is
 * UNIQUE and broadcast publicly, so a provider's real profile name must never be
 * adopted. The empty name makes OAuth sign-ups fall through the
 * `databaseHooks.user.create.before` hook below, which assigns the same
 * generated, card-derived display name as email/anonymous sign-up.
 */
const socialProvider = (clientId: string | undefined, clientSecret: string | undefined) =>
	clientId && clientSecret
		? { clientId, clientSecret, mapProfileToUser: () => ({ name: '' }) }
		: undefined;

/**
 * Server-side better-auth instance. The app is anonymous-only for now: the
 * `anonymous()` plugin mints a real `user` row (`isAnonymous: true`) plus a
 * session, and the captcha plugin keeps bots off the sign-in endpoint.
 *
 * `baseURL` has to match the request origin exactly — `svelteKitHandler`
 * compares origins and drops every auth request on a mismatch. Dev gets
 * `http://localhost:4173` from `.dev.vars`; production sets the real URL.
 * Secrets live in the Worker env (`$app/env/private`), never in the repo.
 */
export const auth = betterAuth({
	baseURL: BETTER_AUTH_URL,
	// Prerendering imports this module in Node with no runtime secrets. A
	// throwaway secret keeps `init()` from failing during the build; at runtime
	// `building` is false, so a missing secret still fails closed in production.
	secret: BETTER_AUTH_SECRET || (building ? 'prerender-only-placeholder-secret' : undefined),
	// D1 rejects `BEGIN`, so the adapter's per-operation transactions stay off.
	// `db` is the lazy D1 proxy from `./db` — it resolves the per-request binding
	// on use, so nothing touches D1 at module load (build/CLI generate).
	database: drizzleAdapter(db, { provider: 'sqlite', schema, transaction: false }),
	emailAndPassword: {
		enabled: true
		// Deliberately no `requireEmailVerification`: anonymous guests must keep
		// drafting as soon as they upgrade to a permanent account. Verification
		// gates *publishing* (see `cubes-guard.ts`), not signing in.
	},
	// Social sign-in. Only a provider with a complete, non-empty credential pair
	// is registered (`socialProvider` returns `undefined` otherwise).
	socialProviders: {
		github: socialProvider(GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET),
		discord: socialProvider(DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET)
	},
	// GitHub/Discord are trusted, so a social sign-in may link to an existing
	// account with the same email. A different email never auto-links
	// (`allowDifferentEmails: false`), which would otherwise hand one person's
	// provider identity to another person's account.
	account: {
		accountLinking: {
			enabled: true,
			trustedProviders: ['github', 'discord'],
			allowDifferentEmails: false
		}
	},
	// Display names are assigned server-side, never chosen by the client: an
	// address must never become a name (it is broadcast publicly), and `user.name`
	// is now UNIQUE. A name is drawn from the card table and de-duplicated here.
	databaseHooks: {
		user: {
			create: {
				// Email/password sign-up sends an empty `name` (better-auth requires
				// the field but accepts ""); social sign-ups also arrive empty, via
				// `mapProfileToUser` above, so their real profile name is never
				// adopted; anonymous sign-ups already carry a card-derived name from
				// the plugin's `generateName`, so this is a no-op for them. Anything
				// else that lands here with a name keeps it.
				before: async (newUser) =>
					newUser.name
						? undefined
						: { data: { ...newUser, name: await generateUniqueDisplayName(db) } }
			}
		}
	},
	user: {
		// Profile fields we own. `input: false` on every one is the whole point:
		// better-auth then rejects them on `/api/auth/update-user`, so the only
		// way to write them is our own `PATCH /api/profile`, which re-validates
		// each value itself.
		additionalFields: {
			pfp_card_id: { type: 'number', required: false, input: false },
			pfp_crop: { type: 'string', required: false, input: false }
		},
		// Self-serve account deletion (GDPR). Anonymous users also have the
		// built-in `/api/auth/delete-anonymous-user`; this gives real accounts the
		// same right through `/api/auth/delete-user` (with a password/token later).
		deleteUser: { enabled: true },
		// Confirm an email change from the OLD mailbox before it applies. Without
		// `sendChangeEmailConfirmation`, better-auth emails the link to the NEW
		// address and applies it on click — so a hijacked session could move the
		// account to an attacker's address. Here the old mailbox must confirm.
		changeEmail: {
			enabled: true,
			sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
				void sendEmail({
					to: user.email,
					subject: 'Confirm your new email',
					text: `Hi ${user.name},\n\nSomeone asked to change your YGO Draft email to ${newEmail}. If that was you, confirm it here:\n\n${url}\n\nIf you didn't ask for this, ignore this email — your address stays unchanged.`
				});
			}
		}
	},
	emailVerification: {
		sendOnSignUp: true,
		autoSignInAfterVerification: true,
		// 24 h: a user who signs up at lunch and clicks the link at home must not
		// get a "resend" instead of success.
		expiresIn: 86400,
		sendVerificationEmail: async ({ user, url }) => {
			// `void`, not `await`: better-auth documents awaiting the send as a
			// timing side-channel, and `advanced.backgroundTasks` already routes
			// deferred work through the request's `waitUntil`.
			void sendEmail({
				to: user.email,
				subject: 'Verify your email for YGO Draft',
				text: `Hi ${user.name},\n\nConfirm this address to publish cubes and upvote with your YGO Draft account:\n\n${url}\n\nThe link expires in 24 hours. If you didn't create this account, you can ignore this email.`
			});
		}
	},
	advanced: {
		// Workers don't set X-Forwarded-For; the runtime reports the client IP on
		// `cf-connecting-ip`.
		ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
		// Deferred work must ride the request's ExecutionContext or it is dropped.
		backgroundTasks: { handler: (promise) => waitUntil(promise) }
	},
	experimental: {
		// better-auth lazily imports `@opentelemetry/api` for spans, but that
		// package is not installed and Vite resolves the dynamic import to an empty
		// stub — the tracer is then undefined and crashes the first auth call. We
		// collect no spans, so turn instrumentation off.
		instrumentation: { enabled: false }
	},
	plugins: [
		anonymous({
			// Every anonymous account also gets a card-derived, unique display
			// name. The plugin awaits `generateName`, so it may do DB work.
			generateName: () => generateUniqueDisplayName(db),
			// better-auth deletes the anonymous `user` row immediately after this
			// callback returns (its post-link cleanup). Every row keyed on that id
			// must be re-pointed at the permanent account first, or the guest's
			// drafts, cubes, favourites and participants silently lose their owner.
			onLinkAccount: async ({ anonymousUser, newUser }) => {
				const from = anonymousUser.user.id;
				const to = newUser.user.id;
				// Migrate D1 rosters and the live DO state together. If both accounts
				// already hold a seat in the same draft, abort the link rather than
				// creating two seats for one person.
				const linkedDrafts = await db
					.select({ id: schema.drafts.id, participants: schema.drafts.participants })
					.from(schema.drafts)
					.where(sql`${schema.drafts.participants} LIKE ${'%' + from + '%'}`);
				for (const draft of linkedDrafts) {
					const next = relinkParticipants(draft.participants ?? [], from, to);
					if (!next) throw new Error('Cannot link accounts: both hold a seat in the same draft');
					const room = env.DRAFT_ROOM;
					if (room) {
						const relinked = await room.getByName(draft.id).relinkParticipant(from, to);
						if (!relinked) throw new Error('Cannot link accounts: draft seat collision');
					}
					await db.run(
						sql`UPDATE drafts SET participants = ${JSON.stringify(next)} WHERE id = ${draft.id}`
					);
				}
				await db.run(sql`UPDATE drafts SET created_by = ${to} WHERE created_by = ${from}`);
				await db.run(sql`UPDATE cubes SET owner = ${to} WHERE owner = ${from}`);
				// A finished draft's launch row is attributed to its creator, who may
				// still be anonymous at finish time (a launch counts once ≥ 2 permanent
				// participants took part). Re-point it, or the guest's contribution is
				// orphaned by the FK's `ON DELETE SET NULL` when the anon row goes.
				await db.run(sql`UPDATE cube_launches SET user_id = ${to} WHERE user_id = ${from}`);
				// Favourites are private rows keyed on user_id (PK `(cube_id, user_id)`).
				// `OR REPLACE` keeps the favourite when the destination account
				// already holds the same cube (linking happens on sign-in to an
				// existing account too, not only on sign-up), instead of failing the
				// link on a PK clash.
				await db.run(
					sql`UPDATE OR REPLACE cube_favourites SET user_id = ${to} WHERE user_id = ${from}`
				);
				// The anon row is deleted right after this callback returns, so the
				// guest's `name` and `pfp_*` are lost unless copied onto the new user.
				// But this callback also fires when someone signs in to an EXISTING
				// account while an anonymous cookie is present (better-auth calls it
				// before its `isSameUser`/anon checks); there the anon row is the
				// throwaway, and copying its generated name would clobber the
				// account's own name and clear its avatar. Discriminate on age: on a
				// real upgrade the anon row was created when the visitor first arrived,
				// so it predates the account it links to, while a pre-existing account
				// is older than the anonymous session. Copy only when the destination
				// is newer.
				//
				// `user.name` is UNIQUE and the anon row still holds the name we want,
				// so free it first — rename the anon row to a unique placeholder — then
				// give the real name to the new row. The placeholder row is deleted
				// immediately afterwards, so it never surfaces.
				if (newUser.user.createdAt.getTime() > anonymousUser.user.createdAt.getTime()) {
					await db.run(sql`UPDATE user SET name = ${'deleted-' + from} WHERE id = ${from}`);
					await db.run(
						sql`UPDATE user SET name = ${anonymousUser.user.name}, pfp_card_id = ${anonymousUser.user.pfp_card_id ?? null}, pfp_crop = ${anonymousUser.user.pfp_crop ?? null} WHERE id = ${to}`
					);
				}
			}
		}),
		// Bot protection for the endpoints a bot could farm. The browser sends the
		// Turnstile token in the `x-captcha-response` header.
		captcha({
			provider: 'cloudflare-turnstile',
			secretKey: TURNSTILE_SECRET_KEY || TURNSTILE_TEST_SECRET,
			endpoints: ['/sign-in/anonymous', '/sign-up/email']
		}),
		sveltekitCookies(getRequestEvent) // make sure this is the last plugin in the array
	]
});
