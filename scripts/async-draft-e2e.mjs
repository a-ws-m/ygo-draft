/**
 * Asynchronous-draft end-to-end test.
 *
 * Exercises the server-side async flow with two anonymous users against
 * `wrangler dev`:
 *   - `POST /api/drafts` rejects a pack-slice-inconsistent async draft (400) but
 *     leaves non-async methods alone;
 *   - a valid async draft: creator + joiner, in-slice pick (200), out-of-slice
 *     pick (403), duplicate pick (409), then both users drive it to completion.
 *
 * Run:   pnpm build
 *   or:  BASE_URL=http://localhost:4173 node scripts/async-draft-e2e.mjs
 *
 * Defaults to PORT 4175 (distinct from the 4173 preview/Playwright server) so a
 * concurrent server never collides; mirrors `scripts/draft-realtime-e2e.mjs`.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pretty = (s) => JSON.stringify(s);

const PORT = Number(process.env.PORT || 4175);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}`;
const CARD_ID = 89631139; // Blue-Eyes White Dragon
const CAPTCHA = 'XXXX.DUMMY.TOKEN.XXXX';

// 2 players, 1 pick per pack, target 12 → required pool = 2·1·⌈12/1⌉ = 24 (the
// app-wide minimum). Each participant owns 12 indexes: participant 0 owns
// [0,11]; participant 1 owns [12,23].
const PLAYERS = 2;
const PACK_SIZE = 1;
const PICKS_PER_PACK = 1;
const DECK = 12;
const SLICE = PACK_SIZE * Math.ceil(DECK / PICKS_PER_PACK); // 12 indexes per participant
const POOL = PLAYERS * SLICE; // 24
const ASYNC = {
	draft_method: 'asynchronous',
	pool_size: POOL,
	number_of_players: PLAYERS,
	pack_size: PACK_SIZE,
	drafted_deck_size: DECK,
	picks_per_pack: PICKS_PER_PACK
};
const CUBES = Array.from({ length: POOL }, (_, index) => ({ card_id: CARD_ID, index }));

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
	const body = text ? JSON.parse(text) : null;
	return { res, body };
}

/** One anonymous sign-in: returns its user id and the session cookie header. */
async function signIn() {
	const res = await fetch(`${BASE}/api/auth/sign-in/anonymous`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			origin: BASE,
			'x-captcha-response': CAPTCHA
		},
		body: '{}'
	});
	const body = await res.json();
	assert(body?.user?.id, 'anonymous sign-in returned a user id');
	const cookies = res.headers.getSetCookie?.() ?? [];
	assert(cookies.length > 0, 'sign-in set a session cookie');
	return { id: body.user.id, cookie: cookies.map((c) => c.split(';')[0]).join('; ') };
}

async function createDraft(draft, cubes, cookie) {
	return http('/api/drafts', {
		method: 'POST',
		cookie,
		body: pretty({ draft, cubes })
	});
}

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

	await http(`/api/cards?ids=${CARD_ID}`); // seed the card

	const u1 = await signIn();
	const u2 = await signIn();

	// 1. Inconsistent async combo (pool 24 < required 26) → 400, no draft created.
	{
		const { res, body } = await createDraft(
			{ ...ASYNC, drafted_deck_size: DECK + 1 },
			CUBES,
			u1.cookie
		);
		assert.equal(res.status, 400, `inconsistent async -> 400 (got ${res.status})`);
		assert(body?.error, 'inconsistent async returns an error message');
		console.log(
			`PASS  async invariant: pool ${POOL} < required ${PLAYERS * (DECK + 1)} rejected 400 (${body.error})`
		);
	}

	// 2. Same numbers, a non-async method → unaffected (201).
	{
		const { res } = await createDraft({ ...ASYNC, draft_method: 'winston' }, CUBES, u1.cookie);
		assert.equal(res.status, 201, `non-async same numbers -> 201 (got ${res.status})`);
		console.log('PASS  non-async method unaffected by the async invariant');
	}

	// 3. Valid async draft: creator creates, second user joins (fills last seat → active).
	const created = await createDraft(ASYNC, CUBES, u1.cookie);
	assert.equal(created.res.status, 201, `create async -> 201 (got ${created.res.status})`);
	const id = created.body.id;

	const joined = await http(`/api/drafts/${id}/join`, { method: 'POST', cookie: u2.cookie });
	assert.equal(joined.res.status, 200, `join -> 200 (got ${joined.res.status})`);
	assert.equal(joined.body.draft.status, 'active', 'join filled the roster -> active');
	console.log('PASS  async draft created + joined (status active)');

	// 4. Picks: in-slice ok, out-of-slice 403, duplicate 409.
	const pick = (index, cookie) =>
		http(`/api/drafts/${id}/pick`, { method: 'POST', cookie, body: pretty({ index }) });

	// u1 owns [0,11].
	assert.equal((await pick(0, u1.cookie)).res.status, 200, 'u1 pick 0 (in slice) -> 200');
	assert.equal((await pick(1, u1.cookie)).res.status, 200, 'u1 pick 1 (in slice) -> 200');
	const out1 = await pick(SLICE, u1.cookie); // participant 1's slice
	assert.equal(
		out1.res.status,
		403,
		`u1 pick ${SLICE} (out of slice) -> 403 (got ${out1.res.status})`
	);
	console.log('PASS  pick range: in-slice 200, out-of-slice 403');

	// u2 owns [12,23].
	assert.equal((await pick(SLICE, u2.cookie)).res.status, 200, 'u2 pick in-slice -> 200');
	const dup = await pick(SLICE, u2.cookie);
	assert.equal(dup.res.status, 409, `u2 duplicate pick -> 409 (got ${dup.res.status})`);
	const out2 = await pick(0, u2.cookie); // participant 0's slice
	assert.equal(out2.res.status, 403, `u2 pick 0 (out of slice) -> 403 (got ${out2.res.status})`);
	assert.equal((await pick(SLICE + 1, u2.cookie)).res.status, 200, 'u2 pick in-slice -> 200');
	console.log('PASS  duplicate pick 409; atomic claim preserved');

	// 5. Both users complete their slice: every cube picked, split by owner.
	for (let index = 0; index < POOL; index++) {
		const cookie = index < SLICE ? u1.cookie : u2.cookie;
		const { res } = await pick(index, cookie);
		assert(
			res.status === 200 || res.status === 409,
			`pick ${index} -> 200/409 (got ${res.status})`
		);
	}
	const { res: getRes, body: got } = await http(`/api/drafts/${id}`);
	assert.equal(getRes.status, 200, 'GET draft -> 200');
	const picked = got.cubes.filter((c) => c.picked === true);
	assert.equal(picked.length, POOL, `all ${POOL} cubes picked`);
	const owners = Object.fromEntries(picked.map((c) => [c.index, c.owner]));
	const expected = Object.fromEntries(
		Array.from({ length: POOL }, (_, i) => [i, i < SLICE ? u1.id : u2.id])
	);
	assert.deepEqual(owners, expected, 'each slice owned by its user');
	console.log(
		`PASS  completion: ${POOL}/${POOL} cubes picked, split 0-${SLICE - 1} → u1, ${SLICE}-${POOL - 1} → u2`
	);

	console.log('\nALL PASS');
}

function seedLocalDb() {
	const run = (args) => {
		const r = spawnSync('pnpm', args, { stdio: 'inherit' });
		if (r.status !== 0) throw new Error(`pnpm ${args.join(' ')} failed (${r.status})`);
	};
	run(['exec', 'wrangler', 'd1', 'migrations', 'apply', 'ygo-draft', '--local']);
	const apiData = pretty({
		type: 'Normal Monster',
		desc: 'Test card',
		atk: 3000,
		def: 2500,
		level: 8,
		race: 'Dragon',
		attribute: 'LIGHT',
		archetype: 'Blue-Eyes',
		misc_info: [{ md_rarity: 'Common' }]
	});
	const sql = `INSERT OR IGNORE INTO cards (id, name, type, api_data) VALUES (${CARD_ID}, 'Blue-Eyes White Dragon', 'Normal Monster', '${apiData}');`;
	const file = '/tmp/opencode/ygo-seed.sql';
	writeFileSync(file, sql);
	run(['exec', 'wrangler', 'd1', 'execute', 'ygo-draft', '--local', '--file', file]);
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
