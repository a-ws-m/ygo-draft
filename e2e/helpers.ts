/**
 * Shared e2e helpers for the multiplayer draft tests.
 *
 * The suite runs against the Playwright `webServer` on port 4173 (`pnpm preview`
 * → `wrangler dev`, BETTER_AUTH_URL=http://localhost:4173 via `.dev.vars`). Local
 * D1 is migrated + seeded once for the whole run (`seedLocalD1`, called from
 * `global-setup.ts`) with a tiny deterministic card set so no network is needed.
 */
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rochesterPlan } from '../src/lib/utils/rochester.ts';

export const BASE = process.env.BASE_URL ?? 'http://localhost:4173';
const PERSIST_TO = process.env.WRANGLER_PERSIST_TO;
const persistArgs = PERSIST_TO ? ['--persist-to', PERSIST_TO] : [];

/** Turnstile's always-pass test token (matches the server's test secret). */
const CAPTCHA = 'XXXX.DUMMY.TOKEN.XXXX';

/** 24 distinct cards: the app-wide `pool_size ≥ 24` minimum for a 2-player micro-draft. */
export const CARDS = Array.from({ length: 24 }, (_, i) => ({
	id: 90000000 + i,
	name: `E2E Card ${i}`
}));

/** Migrate + seed local D1 once. Mirrors `scripts/draft-realtime-e2e.mjs`. */
export function seedLocalD1() {
	const run = (args: string[]) => {
		const r = spawnSync('pnpm', args, { stdio: 'inherit' });
		if (r.status !== 0) throw new Error(`pnpm ${args.join(' ')} failed (${r.status})`);
	};
	run([
		'exec',
		'wrangler',
		'd1',
		'migrations',
		'apply',
		'ygo-draft',
		'--local',
		'--force',
		...persistArgs
	]);

	const apiData = JSON.stringify({
		type: 'Normal Monster',
		desc: 'E2E test card',
		atk: 1000,
		def: 1000,
		level: 4,
		race: 'Warrior',
		attribute: 'LIGHT',
		archetype: 'E2E',
		misc_info: [{ md_rarity: 'Common' }]
	});
	const sql = CARDS.map(
		(c) =>
			`INSERT OR IGNORE INTO cards (id,name,type,api_data) VALUES (${c.id}, '${c.name}', 'Normal Monster', '${apiData}');`
	).join('\n');
	const file = join(tmpdir(), `ygo-e2e-seed-${process.pid}.sql`);
	writeFileSync(file, sql);
	run([
		'exec',
		'wrangler',
		'd1',
		'execute',
		'ygo-draft',
		'--local',
		'--file',
		file,
		...persistArgs
	]);
}

/** Sign a fresh anonymous user into this context (captcha test token always passes). */
export async function signIn(context: BrowserContext): Promise<string> {
	const res = await context.request.post('/api/auth/sign-in/anonymous', {
		headers: { origin: BASE, 'x-captcha-response': CAPTCHA },
		data: {}
	});
	expect(res.status(), 'anonymous sign-in').toBe(200);
	const body = (await res.json()) as { user?: { id?: string } };
	const id = body.user?.id;
	expect(id, 'anonymous sign-in returns a user id').toBeTruthy();
	return id!;
}

/**
 * Sign up a permanent (email + password) account into this context.
 *
 * No real email sender exists locally, so the account would stay unverified and
 * `canPublish()` would reject it. This marks it verified directly in local D1 with
 * the same command you'd run by hand (use a lowercase email — better-auth stores
 * addresses lowercased):
 *
 *   pnpm exec wrangler d1 execute ygo-draft --local --command \
 *     "update user set email_verified=1 where email='<email>'"
 */
export async function signUpPermanent(
	context: BrowserContext,
	email: string,
	password: string
): Promise<string> {
	const res = await context.request.post('/api/auth/sign-up/email', {
		headers: { origin: BASE, 'x-captcha-response': CAPTCHA },
		data: { email, password, name: '' }
	});
	expect(res.status(), 'permanent sign-up').toBe(200);
	const body = (await res.json()) as { user?: { id?: string } };
	const id = body.user?.id;
	expect(id, 'sign-up returns a user id').toBeTruthy();

	// No mailer locally — flip the verified flag by hand so `canPublish()` passes.
	const r = spawnSync('pnpm', [
		'exec',
		'wrangler',
		'd1',
		'execute',
		'ygo-draft',
		'--local',
		'--command',
		`update user set email_verified = 1 where email = '${email}'`,
		...persistArgs
	]);
	if (r.status !== 0) throw new Error(`marking ${email} verified failed (${r.status})`);
	return id!;
}

/** Create a 24-card micro-draft (the app-wide minimum) as `context`'s user (the creator). */
export async function createDraft(
	context: BrowserContext,
	method: 'winston' | 'rochester' | 'grid',
	players = 2,
	showAllDecks = true
): Promise<string> {
	// Rochester opens ceil(deck/pack) full rounds, so its pool is N*K*R; 2×4×3 = 24
	// (depths 4/3/3, a discard in the last two rounds) meets the 24-card minimum.
	// Other methods keep the 24-card pool.
	const packSize = method === 'rochester' ? 4 : 3;
	const draftedDeckSize = method === 'rochester' ? 10 : 8;
	const poolSize =
		method === 'rochester' ? rochesterPlan(players, packSize, draftedDeckSize).poolRequired : 24;
	const res = await context.request.post('/api/drafts', {
		headers: { origin: BASE },
		data: {
			draft: {
				draft_method: method,
				pool_size: poolSize,
				number_of_players: players,
				number_of_piles: 3,
				pack_size: packSize,
				drafted_deck_size: draftedDeckSize,
				// The results screen lists every deck only for drafts that opted in
				// (the default is off), and the multiplayer/screenshot suites assert both.
				show_all_decks: showAllDecks
			},
			cubes: CARDS.map((c, index) => ({ card_id: c.id, index }))
		}
	});
	expect(res.status(), 'create draft').toBe(201);
	return ((await res.json()) as { id: string }).id;
}

/** Open the draft room and wait until its socket has reported presence. */
export async function openDraft(context: BrowserContext, id: string): Promise<Page> {
	const page = await context.newPage();
	await page.goto(`/draft?id=${id}`);
	return page;
}
