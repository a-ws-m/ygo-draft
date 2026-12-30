/**
 * Anonymous → permanent account-link end-to-end test.
 *
 * Guards the `onLinkAccount` hook in `src/lib/server/auth.ts`: when an anonymous
 * account upgrades to a permanent one **in the same session**, better-auth's
 * anonymous plugin links the two accounts and then deletes the anonymous `user`
 * row — so every row keyed on the anonymous id must be re-pointed at the new id
 * first, or the guest silently loses their drafts, cubes, favourites and
 * participants. This drives the real HTTP API against a built Worker:
 *
 *   1. anonymous sign-in;
 *   2. create a draft as the anonymous user (created_by + participants = anon id);
 *   3. sign up for a permanent account in the SAME session (the profile modal's
 *      "Create an account" button) and assert the anon row is gone while the
 *      draft's created_by and every participants entry now hold the new id, and
 *      `GET /api/drafts?mine=1` lists it by name;
 *   4. the same `UPDATE OR REPLACE` favourite row moved to the new id;
 *   5. negative boundary: a sign-up in a *fresh* session (no anonymous cookie)
 *      links nothing — the anon row survives and the new account's mine=1 list
 *      does not include the anon draft.
 *
 * Run:   pnpm build && pnpm test:account-link
 *   or:  BASE_URL=http://localhost:4178 node scripts/account-link-e2e.mjs
 *
 * Port 4178 (distinct from the 4173 preview / 4175-4177 / 4180 LAN ports other
 * lanes use). Seeds its own `cards` row locally — never fetches YGOProdeck.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pretty = (s) => JSON.stringify(s);
const PERSIST_TO = process.env.WRANGLER_PERSIST_TO;
const persistArgs = PERSIST_TO ? ['--persist-to', PERSIST_TO] : [];

const PORT = Number(process.env.PORT || 4178);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}`;
const CAPTCHA = 'XXXX.DUMMY.TOKEN.XXXX'; // the always-passing Turnstile test token
const CARD_ID = 89631139; // Blue-Eyes White Dragon
const RUN = Date.now().toString(36);

// Non-async draft: pool 24 (the app-wide minimum), 2 players, two distinct cube
// indexes. No slice invariant to satisfy (that is async-only).
const DRAFT_BODY = (name) => ({
	draft: { draft_method: 'winston', pool_size: 24, number_of_players: 2, name },
	cubes: [
		{ card_id: CARD_ID, index: 0 },
		{ card_id: CARD_ID, index: 1 }
	]
});

let server;

async function http(path, { cookie, ...init } = {}) {
	const res = await fetch(`${BASE}${path}`, {
		...init,
		headers: {
			'content-type': 'application/json',
			origin: BASE,
			...(cookie ? { cookie } : {}),
			...init.headers
		}
	});
	const text = await res.text();
	return { res, body: text ? JSON.parse(text) : null };
}

function cookieOf(res) {
	const cookies = res.headers.getSetCookie?.() ?? [];
	assert(cookies.length > 0, 'auth response set a session cookie');
	return cookies.map((c) => c.split(';')[0]).join('; ');
}

/** Anonymous sign-in (captcha test token always passes). */
async function signInAnon() {
	const res = await fetch(`${BASE}/api/auth/sign-in/anonymous`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', origin: BASE, 'x-captcha-response': CAPTCHA },
		body: '{}'
	});
	const body = await res.json();
	assert(body?.user?.id, 'anonymous sign-in returned a user id');
	console.log(`PASS  anonymous sign-in -> user ${body.user.id}`);
	return { id: body.user.id, cookie: cookieOf(res) };
}

/**
 * Email/password sign-up. Passing an anonymous session `cookie` makes better-auth
 * link the accounts (the trigger under test) and delete the anonymous row;
 * omitting it makes a fresh account that links nothing.
 */
async function signUp(email, cookie) {
	const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			origin: BASE,
			'x-captcha-response': CAPTCHA,
			...(cookie ? { cookie } : {})
		},
		body: pretty({ email, password: 'password1234', name: '' })
	});
	const body = await res.json();
	assert(body?.user?.id, `sign-up for ${email} returned a user id`);
	return { id: body.user.id, cookie: cookieOf(res), email };
}

/** Verified permanent account (flips email_verified so it may publish a fixture cube). */
async function signUpPermanent(email) {
	const account = await signUp(email);
	d1Exec(`update user set email_verified = 1 where email = '${email}'`);
	return account;
}

// ── local D1 ────────────────────────────────────────────────────────────────
function d1Json(sql) {
	const r = spawnSync(
		'pnpm',
		[
			'exec',
			'wrangler',
			'd1',
			'execute',
			'ygo-draft',
			'--local',
			'--json',
			'--command',
			sql,
			...persistArgs
		],
		{ encoding: 'utf8' }
	);
	if (r.status !== 0) throw new Error(`d1 query failed: ${r.stderr || r.stdout}`);
	return JSON.parse(r.stdout.slice(r.stdout.indexOf('[')))[0].results;
}

function d1Exec(sql) {
	const r = spawnSync(
		'pnpm',
		['exec', 'wrangler', 'd1', 'execute', 'ygo-draft', '--local', '--command', sql, ...persistArgs],
		{ stdio: 'inherit' }
	);
	if (r.status !== 0) throw new Error(`d1 exec failed: ${sql}`);
}

const draftRow = (id) =>
	d1Json(`select created_by, participants from drafts where id = '${id}'`)[0];
const userExists = (id) => d1Json(`select id from user where id = '${id}'`).length > 0;

async function main() {
	if (!process.env.BASE_URL) {
		if (!existsSync('.svelte-kit/cloudflare/_worker.js'))
			throw new Error('Build first: pnpm build');
		seedLocalDb();
		console.log(`Starting wrangler dev on ${BASE} ...`);
		server = spawn(
			'pnpm',
			[
				'exec',
				'wrangler',
				'dev',
				'worker/index.ts',
				...persistArgs,
				'--port',
				String(PORT),
				'--infer-origin-from-routes=false',
				'--var',
				`BETTER_AUTH_URL:http://localhost:${PORT}`
			],
			{ stdio: 'ignore', detached: true }
		);
		let ready = false;
		for (let i = 0; i < 240; i++) {
			try {
				const res = await fetch(`${BASE}/api/cards?ids=`);
				if (
					res.status === 200 &&
					(res.headers.get('content-type') || '').includes('application/json')
				) {
					ready = true;
					break;
				}
			} catch {
				/* not up yet */
			}
			await sleep(500);
		}
		if (!ready) throw new Error('wrangler dev did not become ready');
	} else {
		console.log(`Using existing server at ${BASE}`);
	}

	// Fixture: a separate verified account publishes a cube so the anonymous
	// session has something to favourite (favourites are private, any session).
	const author = await signUpPermanent(`author-${RUN}@e2e.test`);
	const cube = await http('/api/cubes', {
		method: 'POST',
		cookie: author.cookie,
		body: pretty({
			name: `Link Fav ${RUN}`,
			visibility: 'public',
			cards: [{ card_id: CARD_ID, index: 0 }],
			allowDuplicate: true // local D1 persists across runs; content hash may collide
		})
	});
	assert.equal(cube.res.status, 201, `publish fixture cube -> 201 (got ${cube.res.status})`);
	const cubeId = cube.body.id;

	// ── 1. Anonymous sign-in + a favourite (the UPDATE OR REPLACE path) ──────
	const anon = await signInAnon();
	const fav = await http(`/api/cubes/${cubeId}/favourite`, {
		method: 'POST',
		cookie: anon.cookie
	});
	assert.equal(fav.res.status, 200, `anon favourite -> 200 (got ${fav.res.status})`);
	assert.equal(fav.body?.favourited, true, 'anon favourite toggled on');
	const favBefore = d1Json(`select user_id from cube_favourites where cube_id = '${cubeId}'`);
	assert.equal(favBefore.length, 1, 'one cube_favourites row after the anon favourite');
	assert.equal(favBefore[0].user_id, anon.id, 'cube_favourites row keyed on the anon id');
	console.log('PASS  anon favourite recorded on the anon id');

	// ── 2. Create a draft as the anonymous user ─────────────────────────────
	const DRAFT_NAME = `Anon Draft ${RUN}`;
	const draft = await http('/api/drafts', {
		method: 'POST',
		cookie: anon.cookie,
		body: pretty(DRAFT_BODY(DRAFT_NAME))
	});
	assert.equal(draft.res.status, 201, `anon create draft -> 201 (got ${draft.res.status})`);
	const draftId = draft.body.id;
	const before = draftRow(draftId);
	assert.equal(before.created_by, anon.id, 'draft.created_by is the anon id');
	assert(
		JSON.parse(before.participants).includes(anon.id),
		'draft.participants contains the anon id'
	);
	console.log('PASS  anon draft: created_by = anon id, participants contains anon id');

	// ── 3. Upgrade in the SAME session (triggers onLinkAccount) ─────────────
	const upgraded = await signUp(`upgraded-${RUN}@e2e.test`, anon.cookie);
	assert.notEqual(upgraded.id, anon.id, 'upgrade mints a new user id');

	// The anonymous row is gone (better-auth's post-link cleanup) ...
	assert(!userExists(anon.id), 'anonymous user row deleted after the link');
	// ... and every id-keyed row now points at the new account.
	const after = draftRow(draftId);
	assert.equal(after.created_by, upgraded.id, 'draft.created_by rewritten to the new id');
	const parts = JSON.parse(after.participants);
	assert(parts.length > 0, 'participants array is non-empty');
	assert(
		parts.every((p) => p === upgraded.id),
		`every participants entry is the new id (got ${parts.join(', ')})`
	);
	console.log(
		'PASS  link rewrote: anon user row gone, draft.created_by + every participants entry = new id'
	);

	const mine = await http('/api/drafts?mine=1', { cookie: upgraded.cookie });
	assert.equal(mine.res.status, 200, `GET /api/drafts?mine=1 -> 200 (got ${mine.res.status})`);
	const listed = mine.body.drafts.find((d) => d.id === draftId);
	assert(listed, 'mine=1 lists the upgraded draft');
	assert.equal(listed.name, DRAFT_NAME, 'mine=1 lists it by name');
	console.log('PASS  mine=1 as the new account lists the draft by name');

	// ── 4. Favourite moved with the link ────────────────────────────────────
	const favAfter = d1Json(`select user_id from cube_favourites where cube_id = '${cubeId}'`);
	assert.equal(favAfter.length, 1, 'still exactly one cube_favourites row');
	assert.equal(favAfter[0].user_id, upgraded.id, 'cube_favourites moved to the new id');
	const favList = await http('/api/cubes?favourites=1', { cookie: upgraded.cookie });
	assert.equal(favList.res.status, 200, `favourites list as new account -> 200`);
	assert(
		favList.body.cubes.some((c) => c.id === cubeId),
		'new account favourites list includes the moved cube'
	);
	console.log('PASS  favourite moved to the new id and lists for the new account');

	// ── 5. Negative boundary: a fresh-session sign-up links nothing ─────────
	const anon2 = await signInAnon();
	const ORPHAN_NAME = `Orphan Draft ${RUN}`;
	const draft2 = await http('/api/drafts', {
		method: 'POST',
		cookie: anon2.cookie,
		body: pretty(DRAFT_BODY(ORPHAN_NAME))
	});
	assert.equal(draft2.res.status, 201, `anon2 create draft -> 201 (got ${draft2.res.status})`);
	const draft2Id = draft2.body.id;

	const fresh = await signUp(`fresh-${RUN}@e2e.test`); // no cookie: a fresh session
	assert(userExists(anon2.id), 'fresh-session sign-up leaves the anon row in place');
	assert.equal(draftRow(draft2Id).created_by, anon2.id, 'fresh-session sign-up rewrites nothing');
	const freshMine = await http('/api/drafts?mine=1', { cookie: fresh.cookie });
	assert.equal(freshMine.res.status, 200, `fresh account mine=1 -> 200`);
	assert(
		!freshMine.body.drafts.some((d) => d.id === draft2Id),
		"fresh account's mine=1 does not include the anon draft"
	);
	console.log('PASS  negative: fresh-session sign-up leaves the anon row and its draft untouched');

	console.log('\nALL PASS');
}

function seedLocalDb() {
	const run = (args) => {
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
	const apiData = pretty({
		type: 'Normal Monster',
		desc: 'Account-link E2E card',
		atk: 3000,
		def: 2500,
		level: 8,
		race: 'Dragon',
		attribute: 'LIGHT',
		archetype: 'Blue-Eyes',
		misc_info: [{ md_rarity: 'Common' }]
	});
	const sql = `INSERT OR IGNORE INTO cards (id, name, type, api_data) VALUES (${CARD_ID}, 'Blue-Eyes White Dragon', 'Normal Monster', '${apiData}');`;
	const file = join(tmpdir(), `ygo-account-link-seed-${process.pid}.sql`);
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

function stopServer() {
	if (!server) return;
	try {
		process.kill(-server.pid, 'SIGTERM'); // kill the detached process group
	} catch {
		/* already gone */
	}
}

// A killed run must not orphan the detached `wrangler dev` group.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
	process.on(signal, () => {
		stopServer();
		process.exit(130);
	});
}

try {
	await main();
	stopServer();
	process.exit(0);
} catch (err) {
	console.error('\nFAIL:', err?.stack ?? err);
	stopServer();
	process.exit(1);
}
