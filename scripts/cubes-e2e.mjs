/**
 * Public cube-library end-to-end test (F5-3 / F5-7 server half).
 *
 * Spawns `wrangler dev` on port 4177 (never the 4173 preview / 4175-4176 / 4180
 * LAN ports other lanes use), applies the local D1 migrations, seeds a handful of
 * `cards` rows with run-unique ids, then drives the HTTP API:
 *
 *   1. publish auth gate (anonymous 403, verified permanent 201)
 *   2. duplicate detection (409 + existingCube, allowDuplicate 201)
 *   3. card-list PATCH (author 200 + recomputed hash, non-author 403, re-checked dup)
 *   4. favourites toggle + `favourites=1` list (any session; no session 401)
 *   5. upvote toggle, one vote per user
 *   6. list sorts/windows, search (q / cards / archetype) and range filters
 *   7. launch-on-finish guard (cube_launches rows, 3/user/cube/day cap)
 *   8. soft delete
 *
 * Run:   pnpm test:cubes
 *   or:  BASE_URL=http://localhost:4177 node scripts/cubes-e2e.mjs
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pretty = (s) => JSON.stringify(s);
const PERSIST_TO = process.env.WRANGLER_PERSIST_TO;
const persistArgs = PERSIST_TO ? ['--persist-to', PERSIST_TO] : [];

const PORT = Number(process.env.PORT || 4177);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}`;
const CAPTCHA = 'XXXX.DUMMY.TOKEN.XXXX';

// Run-unique cards/cubes so reruns never collide with earlier rows (duplicate
// detection and the launch cap are global / 24h-windowed).
const RUN = Date.now().toString(36);
const BASE_ID = 1_000_000_000 + (Date.now() % 100_000_000);
const C1 = BASE_ID + 1; // archetype AlphaX, tcg 2002-01-01
const C2 = BASE_ID + 2; // archetype BetaX,  tcg 2010-06-15
const C3 = BASE_ID + 3; // archetype AlphaX, tcg 2020-12-31
const C4 = BASE_ID + 4; // archetype DeltaX, no tcg_date (OCG-only)
const CARDS = [
	{ id: C1, name: `E2E-A-${RUN}`, archetype: 'AlphaX', tcg: '2002-01-01' },
	{ id: C2, name: `E2E-B-${RUN}`, archetype: 'BetaX', tcg: '2010-06-15' },
	{ id: C3, name: `E2E-C-${RUN}`, archetype: 'AlphaX', tcg: '2020-12-31' },
	{ id: C4, name: `E2E-D-${RUN}`, archetype: 'DeltaX', tcg: null }
];

// Async draft shape shared by every launch-guard draft: 2 players, deck 8, pack
// 1 → each participant owns a slice of 8 pool indexes (creator 0..7, partner 8..15).
const POOL = 24;
const DECK = 8;
const DRAFT_BODY = (players, sourceCubeId) => ({
	draft: {
		draft_method: 'asynchronous',
		pool_size: POOL,
		number_of_players: players,
		pack_size: 1,
		drafted_deck_size: DECK,
		picks_per_pack: 1,
		source_cube_id: sourceCubeId
	},
	cubes: Array.from({ length: POOL }, (_, i) => ({ card_id: [C1, C2, C3, C4][i % 4], index: i }))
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
	return { id: body.user.id, cookie: cookieOf(res) };
}

/**
 * Permanent (email + password) sign-up, then flip `email_verified` in local D1 —
 * no mailer runs locally, so `canPublish()` would otherwise reject the account.
 */
async function signUpPermanent(email, password = 'password1234') {
	const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', origin: BASE, 'x-captcha-response': CAPTCHA },
		body: pretty({ email, password, name: email })
	});
	const body = await res.json();
	assert(body?.user?.id, `sign-up for ${email} returned a user id`);
	const cookie = cookieOf(res);
	d1Exec(`update user set email_verified = 1 where email = '${email}'`);
	return { id: body.user.id, cookie, email };
}

const publish = (cookie, body) =>
	http('/api/cubes', { method: 'POST', cookie, body: pretty(body) });
const list = (params, cookie) =>
	http(`/api/cubes?${new URLSearchParams(params)}`, cookie ? { cookie } : {});
const ids = (body) => body.cubes.map((c) => c.id);

/** Non-increasing check on `key` among non-featured rows (the SQL sort key). */
function assertOrder(cubes, key, label) {
	const arr = cubes.filter((c) => !c.is_featured);
	for (let i = 1; i < arr.length; i++) {
		assert.ok(
			arr[i - 1][key] >= arr[i][key],
			`${label}: ${key} not non-increasing (${arr[i - 1][key]} then ${arr[i][key]})`
		);
	}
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

const launchRows = (cubeId, userId) =>
	d1Json(
		`select count(*) as n from cube_launches where cube_id = '${cubeId}' and user_id = '${userId}'`
	)[0].n;

// ── launch-guard drafts ─────────────────────────────────────────────────────
async function createDraft(creator, players, sourceCubeId, joiner) {
	const { res, body } = await http('/api/drafts', {
		method: 'POST',
		cookie: creator.cookie,
		body: pretty(DRAFT_BODY(players, sourceCubeId))
	});
	assert.equal(res.status, 201, `create launch draft -> 201 (got ${res.status})`);
	if (joiner) {
		const { res: jr } = await http(`/api/drafts/${body.id}/join`, {
			method: 'POST',
			cookie: joiner.cookie
		});
		assert.equal(jr.status, 200, `join launch draft -> 200 (got ${jr.status})`);
	}
	return body.id;
}

async function pickAt(id, index, cookie) {
	return http(`/api/drafts/${id}/pick`, {
		method: 'POST',
		cookie,
		body: pretty({ index })
	});
}

async function pickSlice(id, cookie, from) {
	for (let i = from; i < from + DECK; i++) {
		const { res, body } = await pickAt(id, i, cookie);
		assert.equal(res.status, 200, `pick ${i} -> 200 (got ${res.status} ${pretty(body)})`);
	}
}

async function assertDraftFinished(id, cookie) {
	const { res, body } = await http(`/api/drafts/${id}`, { cookie });
	assert.equal(res.status, 200, `read finished draft -> 200 (got ${res.status})`);
	assert.equal(body.draft.status, 'finished', `draft ${id} persisted as finished`);
}

/** Drive a 2-player draft to completion: creator 0..7, partner 8..15. */
async function finishDraft(id, creator, partner) {
	await pickSlice(id, creator.cookie, 0);
	await pickSlice(id, partner.cookie, DECK);
	await assertDraftFinished(id, creator.cookie);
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
		if (process.env.LOCAL_D1 === '1') {
			console.log(`Seeding local D1 for ${BASE} ...`);
			seedLocalDb();
		}
		console.log(`Using existing server at ${BASE}`);
	}

	const anon = await signInAnon();
	const anon2 = await signInAnon();
	const authorMain = await signUpPermanent(`main-${RUN}@e2e.test`);
	const author2 = await signUpPermanent(`two-${RUN}@e2e.test`);
	const author3 = await signUpPermanent(`three-${RUN}@e2e.test`);

	// ── 1. Publish auth gate ────────────────────────────────────────────────
	const anonPublish = await publish(anon.cookie, {
		name: `Anon ${RUN}`,
		visibility: 'public',
		cards: [{ card_id: C1, index: 0 }]
	});
	assert.equal(
		anonPublish.res.status,
		403,
		`anonymous publish -> 403 (got ${anonPublish.res.status})`
	);

	const cubeA = await publish(authorMain.cookie, {
		name: `Alpha One ${RUN}`,
		description: `alpha-desc-${RUN}`,
		visibility: 'public',
		cards: [
			{ card_id: C1, index: 0 },
			{ card_id: C2, index: 1 }
		]
	});
	assert.equal(cubeA.res.status, 201, `verified publish -> 201 (got ${cubeA.res.status})`);
	console.log('PASS  publish gate: anonymous 403, verified permanent 201');

	// List/search fixtures (authorMain's remaining 2 daily publishes).
	const cubeB = await publish(authorMain.cookie, {
		name: `Beta Two ${RUN}`,
		description: `beta-desc-${RUN}`,
		visibility: 'public',
		cards: [
			{ card_id: C2, index: 0 },
			{ card_id: C4, index: 1 }
		]
	});
	assert.equal(cubeB.res.status, 201, `publish B -> 201 (got ${cubeB.res.status})`);
	const cubeC = await publish(authorMain.cookie, {
		name: `Gamma Three ${RUN}`,
		description: `gamma-desc-${RUN}`,
		visibility: 'public',
		cards: [{ card_id: C3, index: 0 }]
	});
	assert.equal(cubeC.res.status, 201, `publish C -> 201 (got ${cubeC.res.status})`);

	// ── 2. Duplicate detection ──────────────────────────────────────────────
	const dupCards = [{ card_id: C1, index: 0 }];
	const cubeX = await publish(author2.cookie, {
		name: `Dup Base ${RUN}`,
		description: `dup-desc-${RUN}`,
		visibility: 'public',
		cards: dupCards
	});
	assert.equal(cubeX.res.status, 201, `publish X -> 201 (got ${cubeX.res.status})`);

	const dup = await publish(author2.cookie, {
		name: `Dup Again ${RUN}`,
		description: `dup-desc-${RUN}`,
		visibility: 'public',
		cards: dupCards
	});
	assert.equal(dup.res.status, 409, `identical publish -> 409 (got ${dup.res.status})`);
	assert(dup.body?.error, 'duplicate response carries an error message');
	assert.equal(dup.body?.existingCube?.id, cubeX.body.id, 'existingCube.id is the original');
	assert.equal(
		dup.body?.existingCube?.name,
		`Dup Base ${RUN}`,
		'existingCube.name is the original'
	);

	const dupAllowed = await publish(author2.cookie, {
		name: `Dup Allowed ${RUN}`,
		description: `dup-desc-${RUN}`,
		visibility: 'public',
		cards: dupCards,
		allowDuplicate: true
	});
	assert.equal(dupAllowed.res.status, 201, `allowDuplicate -> 201 (got ${dupAllowed.res.status})`);
	console.log('PASS  duplicate: identical publish 409 with existingCube, allowDuplicate 201');

	// ── 2b. Cube name uniqueness ────────────────────────────────────────────
	// A different cube (different content) under an existing name is a 409, and
	// not a content-duplicate response (no `existingCube`). Soft-deleting the
	// holder frees the name (the unique index excludes `status = 'removed'`).
	const nameOne = await publish(author3.cookie, {
		name: `Name Clash ${RUN}`,
		visibility: 'public',
		cards: [
			{ card_id: C1, index: 0 },
			{ card_id: C3, index: 1 }
		]
	});
	assert.equal(nameOne.res.status, 201, `publish name holder -> 201 (got ${nameOne.res.status})`);
	const nameClash = await publish(author3.cookie, {
		name: `Name Clash ${RUN}`,
		visibility: 'public',
		cards: [{ card_id: C2, index: 0 }] // different content, same name
	});
	assert.equal(
		nameClash.res.status,
		409,
		`same name, new content -> 409 (got ${nameClash.res.status})`
	);
	assert.equal(
		nameClash.body?.error,
		'That cube name is already taken',
		'name clash carries the name-taken message'
	);
	assert(!nameClash.body?.existingCube, 'name clash is not a content-duplicate response');

	// Renaming another cube onto a taken name is the same 409.
	const renameClash = await http(`/api/cubes/${cubeA.body.id}`, {
		method: 'PATCH',
		cookie: authorMain.cookie,
		body: pretty({ name: `Name Clash ${RUN}` })
	});
	assert.equal(
		renameClash.res.status,
		409,
		`rename onto a taken name -> 409 (got ${renameClash.res.status})`
	);

	const delNameHolder = await http(`/api/cubes/${nameOne.body.id}`, {
		method: 'DELETE',
		cookie: author3.cookie
	});
	assert.equal(delNameHolder.res.status, 200, 'delete the name holder -> 200');
	const nameReuse = await publish(author3.cookie, {
		name: `Name Clash ${RUN}`,
		visibility: 'public',
		cards: [{ card_id: C2, index: 0 }]
	});
	assert.equal(
		nameReuse.res.status,
		201,
		`removed cube frees its name -> 201 (got ${nameReuse.res.status})`
	);
	console.log('PASS  name uniqueness: taken name 409, removed cube frees its name');

	// ── 3. Card-list update ─────────────────────────────────────────────────
	const newCards = [
		{ card_id: C1, index: 0 },
		{ card_id: C2, index: 1 },
		{ card_id: C3, index: 2 }
	];
	const patched = await http(`/api/cubes/${cubeX.body.id}`, {
		method: 'PATCH',
		cookie: author2.cookie,
		body: pretty({ cards: newCards })
	});
	assert.equal(patched.res.status, 200, `author PATCH -> 200 (got ${patched.res.status})`);
	assert.equal(patched.body?.cube?.card_count, 3, 'PATCH recomputed card_count to 3');
	const expectedHash = createHash('sha256')
		.update([`${C1}:`, `${C2}:`, `${C3}:`].sort().join('\n'))
		.digest('hex');
	const [hashRow] = d1Json(
		`select cards_hash, card_count from public_cubes where id = '${cubeX.body.id}'`
	);
	assert.equal(hashRow.cards_hash, expectedHash, 'PATCH recomputed cards_hash');
	assert.equal(hashRow.card_count, 3, 'PATCH persisted card_count');

	const nonAuthor = await http(`/api/cubes/${cubeX.body.id}`, {
		method: 'PATCH',
		cookie: authorMain.cookie,
		body: pretty({ cards: newCards })
	});
	assert.equal(nonAuthor.res.status, 403, `non-author PATCH -> 403 (got ${nonAuthor.res.status})`);

	const dupAfterUpdate = await publish(author3.cookie, {
		name: `Post Update ${RUN}`,
		description: `post-desc-${RUN}`,
		visibility: 'public',
		cards: newCards
	});
	assert.equal(
		dupAfterUpdate.res.status,
		409,
		`publish updated list -> 409 (got ${dupAfterUpdate.res.status})`
	);
	assert.equal(
		dupAfterUpdate.body?.existingCube?.id,
		cubeX.body.id,
		'duplicate detection finds the updated cube'
	);
	console.log(
		'PASS  card-list PATCH: author 200 + recomputed hash, non-author 403, re-checked dup'
	);

	// ── 4. Favourites ───────────────────────────────────────────────────────
	const favOn = await http(`/api/cubes/${cubeA.body.id}/favourite`, {
		method: 'POST',
		cookie: author3.cookie
	});
	assert.equal(favOn.res.status, 200, `favourite on -> 200 (got ${favOn.res.status})`);
	assert.equal(favOn.body?.favourited, true, 'favourite toggled on');
	const favList = await list({ favourites: '1' }, author3.cookie);
	assert.equal(favList.res.status, 200, 'favourites list -> 200');
	assert(ids(favList.body).includes(cubeA.body.id), 'favourites list includes the cube');
	const favOff = await http(`/api/cubes/${cubeA.body.id}/favourite`, {
		method: 'POST',
		cookie: author3.cookie
	});
	assert.equal(favOff.res.status, 200, `favourite off -> 200 (got ${favOff.res.status})`);
	assert.equal(favOff.body?.favourited, false, 'favourite toggled off');
	// Any signed-in session may favourite (anonymous included) — it is a private
	// bookmark, not a public action. A missing session is still rejected.
	const favAnon = await http(`/api/cubes/${cubeA.body.id}/favourite`, {
		method: 'POST',
		cookie: anon.cookie
	});
	assert.equal(
		favAnon.res.status,
		200,
		`anonymous session favourite -> 200 (got ${favAnon.res.status})`
	);
	assert.equal(favAnon.body?.favourited, true, 'anonymous session favourite toggled on');
	const favAnonList = await list({ favourites: '1' }, anon.cookie);
	assert.equal(favAnonList.res.status, 200, 'anonymous session favourites list -> 200');
	assert(
		ids(favAnonList.body).includes(cubeA.body.id),
		'anonymous session favourites list includes the cube'
	);
	const favNoSession = await http(`/api/cubes/${cubeA.body.id}/favourite`, { method: 'POST' });
	assert.equal(
		favNoSession.res.status,
		401,
		`no-session favourite -> 401 (got ${favNoSession.res.status})`
	);
	console.log(
		'PASS  favourites: toggle on/off, favourites=1 lists it, anonymous session 200, no session 401'
	);

	// ── 5. Upvotes ──────────────────────────────────────────────────────────
	const cubeCId = cubeC.body.id;
	const up1 = await http(`/api/cubes/${cubeCId}/upvote`, {
		method: 'POST',
		cookie: authorMain.cookie
	});
	assert.equal(up1.res.status, 200, `upvote -> 200 (got ${up1.res.status})`);
	assert.equal(up1.body?.upvoted, true, 'first upvote registers');
	assert.equal(up1.body?.count, 1, 'count 1 after one vote');
	const upOff = await http(`/api/cubes/${cubeCId}/upvote`, {
		method: 'POST',
		cookie: authorMain.cookie
	});
	assert.equal(upOff.body?.upvoted, false, 'repeat upvote un-votes');
	assert.equal(upOff.body?.count, 0, 'count 0 after un-vote');
	await http(`/api/cubes/${cubeCId}/upvote`, { method: 'POST', cookie: authorMain.cookie });
	const up2 = await http(`/api/cubes/${cubeCId}/upvote`, {
		method: 'POST',
		cookie: author3.cookie
	});
	assert.equal(up2.body?.upvoted, true, 'second user upvote registers');
	assert.equal(up2.body?.count, 2, 'two distinct users -> count 2');
	console.log('PASS  upvotes: toggle on/off, one vote per user, two users -> 2');

	// ── 6. List sorts/windows + search ──────────────────────────────────────
	for (const sort of ['upvotes', 'uses', 'recent']) {
		for (const window of ['7d', '30d', 'all']) {
			const { res, body } = await list({ sort, window });
			assert.equal(res.status, 200, `sort=${sort}&window=${window} -> 200 (got ${res.status})`);
			assert(Array.isArray(body?.cubes), `sort=${sort}&window=${window} returns cubes`);
			const key = sort === 'recent' ? 'created_at' : sort;
			assertOrder(body.cubes, key, `sort=${sort}&window=${window}`);
			console.log(`PASS  list sort=${sort} window=${window}: 200, ${key} non-increasing`);
		}
	}

	const qName = await list({ q: `Alpha One ${RUN}` });
	assert(ids(qName.body).includes(cubeA.body.id), 'q matches the cube name');
	const qDesc = await list({ q: `alpha-desc-${RUN}` });
	assert(ids(qDesc.body).includes(cubeA.body.id), 'q matches the cube description');
	console.log('PASS  search q: matches name and description');

	const cardsAll = await list({ cards: `${C1},${C2}` });
	assert(ids(cardsAll.body).includes(cubeA.body.id), 'cards= includes the cube with both ids');
	const cardsNone = await list({ cards: `${C1},${C3}` });
	assert(!ids(cardsNone.body).includes(cubeA.body.id), 'cards= excludes a cube missing one id');
	console.log('PASS  search cards=: requires ALL ids');

	const arch = await list({ archetype: 'AlphaX' });
	assert(ids(arch.body).includes(cubeA.body.id), 'archetype matches cube A');
	assert(ids(arch.body).includes(cubeC.body.id), 'archetype matches cube C');
	assert(!ids(arch.body).includes(cubeB.body.id), 'archetype excludes cube B');
	console.log('PASS  search archetype=: matches cubes with an AlphaX card');

	const rangeId = await list({
		q: RUN,
		card_id_min: C1,
		card_id_max: C2
	});
	assert(ids(rangeId.body).includes(cubeA.body.id), 'card_id range includes cube A');
	assert(!ids(rangeId.body).includes(cubeB.body.id), 'card_id range excludes cube B (max > cap)');
	assert(!ids(rangeId.body).includes(cubeC.body.id), 'card_id range excludes cube C (min > cap)');
	console.log('PASS  range card_id_min/max: includes in-range cube, excludes out-of-range');

	const rangeDate = await list({
		q: RUN,
		tcg_date_min: '2001-01-01',
		tcg_date_max: '2011-01-01'
	});
	assert(ids(rangeDate.body).includes(cubeA.body.id), 'tcg_date range includes cube A');
	assert(
		!ids(rangeDate.body).includes(cubeB.body.id),
		'tcg_date range excludes the no-tcg_date cube B'
	);
	assert(
		!ids(rangeDate.body).includes(cubeC.body.id),
		'tcg_date range excludes cube C (after cap)'
	);
	console.log('PASS  range tcg_date_min/max: includes in-range cube, excludes no-tcg_date cube');

	// ── 7. Launch-on-finish guard ───────────────────────────────────────────
	const launchCube = await publish(author2.cookie, {
		name: `Launch ${RUN}`,
		description: `launch-desc-${RUN}`,
		visibility: 'public',
		cards: [{ card_id: C4, index: 0 }]
	});
	assert.equal(
		launchCube.res.status,
		201,
		`publish launch cube -> 201 (got ${launchCube.res.status})`
	);
	const launchCubeId = launchCube.body.id;

	// Positive: two distinct permanent participants → exactly one launch row.
	const positiveId = await createDraft(author2, 2, launchCubeId, authorMain);
	await finishDraft(positiveId, author2, authorMain);
	assert.equal(launchRows(launchCubeId, author2.id), 1, 'positive draft recorded one launch');
	console.log('PASS  launch guard: 2 permanent participants -> one cube_launches row');

	// Single account: a solo async draft. Creation flips a full (1-player) roster
	// active, so the picks run over HTTP; completion runs the same recordCubeLaunch path.
	const soloId = await createDraft(authorMain, 1, launchCubeId, null);
	await pickSlice(soloId, authorMain.cookie, 0);
	await assertDraftFinished(soloId, authorMain.cookie);
	assert.equal(launchRows(launchCubeId, authorMain.id), 0, 'solo draft records no launch');
	assert.equal(launchRows(launchCubeId, author2.id), 1, 'solo draft left the count untouched');
	console.log('PASS  launch guard: single-account finished draft -> no row');

	// Anonymous participant: 2 participants but only 1 permanent → no row.
	const anonDraftId = await createDraft(authorMain, 2, launchCubeId, anon2);
	await finishDraft(anonDraftId, authorMain, anon2);
	assert.equal(
		launchRows(launchCubeId, authorMain.id),
		0,
		'anonymous-participant draft records no row'
	);
	assert.equal(launchRows(launchCubeId, author2.id), 1, 'anonymous draft left the count untouched');
	console.log('PASS  launch guard: anonymous participant -> no row');

	// Cap: creator author2, same cube. Counted launches go 2, 3, then stay 3.
	for (let k = 1; k <= 3; k++) {
		const id = await createDraft(author2, 2, launchCubeId, authorMain);
		await finishDraft(id, author2, authorMain);
		const n = launchRows(launchCubeId, author2.id);
		assert.equal(
			n,
			Math.min(1 + k, 3),
			`author2 launch count after draft ${k + 1} is ${Math.min(1 + k, 3)} (got ${n})`
		);
	}
	assert.equal(
		launchRows(launchCubeId, author2.id),
		3,
		'3/user/cube/day cap holds (4th not counted)'
	);
	console.log('PASS  launch guard: 3 counted launches per user per cube per day cap holds');

	// Completion is the launch-once guard: race both final picks, then retry one.
	const raceId = await createDraft(authorMain, 2, launchCubeId, author2);
	for (let i = 0; i < DECK - 1; i++) {
		const { res } = await pickAt(raceId, i, authorMain.cookie);
		assert.equal(res.status, 200, `race creator pick ${i} -> 200 (got ${res.status})`);
	}
	for (let i = DECK; i < DECK + DECK - 1; i++) {
		const { res } = await pickAt(raceId, i, author2.cookie);
		assert.equal(res.status, 200, `race partner pick ${i} -> 200 (got ${res.status})`);
	}
	const finalPicks = await Promise.all([
		pickAt(raceId, DECK - 1, authorMain.cookie),
		pickAt(raceId, DECK + DECK - 1, author2.cookie)
	]);
	for (const pick of finalPicks)
		assert.equal(pick.res.status, 200, `final pick -> 200 (got ${pick.res.status})`);
	await assertDraftFinished(raceId, authorMain.cookie);
	assert.equal(
		launchRows(launchCubeId, authorMain.id),
		1,
		'race draft recorded exactly one launch'
	);
	const retry = await pickAt(raceId, DECK - 1, authorMain.cookie);
	assert.equal(retry.res.status, 400, `post-finish pick -> 400 (got ${retry.res.status})`);
	assert.equal(
		launchRows(launchCubeId, authorMain.id),
		1,
		'post-finish retry left the launch count unchanged'
	);
	console.log('PASS  launch guard: concurrent final picks finish once and launch once');

	// ── 8. Soft delete ──────────────────────────────────────────────────────
	const del = await http(`/api/cubes/${cubeB.body.id}`, {
		method: 'DELETE',
		cookie: authorMain.cookie
	});
	assert.equal(del.res.status, 200, `author DELETE -> 200 (got ${del.res.status})`);
	assert.equal(del.body?.ok, true, 'DELETE returns ok');
	const gone = await http(`/api/cubes/${cubeB.body.id}`);
	assert.equal(gone.res.status, 404, `deleted cube detail -> 404 (got ${gone.res.status})`);
	const afterDelete = await list({ q: RUN });
	assert(!ids(afterDelete.body).includes(cubeB.body.id), 'deleted cube is gone from the list');
	console.log('PASS  soft delete: author 200, detail 404, dropped from the list');

	// ── 9. Account deletion anonymises published cubes ──────────────────────
	// Deleting the account must strip the author-name snapshot from cubes the
	// user published (a publish-time snapshot, so a regression leaves the deleted
	// user's display name on a live cube), while the cubes themselves stay
	// published and the FK nulls `author_id`.
	const deleter = await signUpPermanent(`deleter-${RUN}@e2e.test`);
	// `allowDuplicate` because duplicate detection is a global content hash and this
	// section tests anonymisation, not dedupe — any card set here can collide with
	// a cube an earlier section published.
	const delCube = await publish(deleter.cookie, {
		name: `Delete Cube ${RUN}`,
		visibility: 'public',
		cards: [{ card_id: C1, index: 0 }],
		allowDuplicate: true
	});
	assert.equal(delCube.res.status, 201, `deleter publish -> 201 (got ${delCube.res.status})`);
	const delCubeId = delCube.body.id;
	const delBefore = await http(`/api/cubes/${delCubeId}`);
	assert.equal(
		delBefore.body?.cube?.author_name,
		`deleter-${RUN}@e2e.test`,
		'cube carries the author name before deletion'
	);

	const delAccount = await http('/api/account/delete', {
		method: 'POST',
		cookie: deleter.cookie
	});
	assert.equal(delAccount.res.status, 200, `account delete -> 200 (got ${delAccount.res.status})`);

	const delAfter = await http(`/api/cubes/${delCubeId}`);
	assert.equal(
		delAfter.res.status,
		200,
		`cube still exists after account delete (got ${delAfter.res.status})`
	);
	assert.equal(delAfter.body?.cube?.author_name, null, 'author_name removed after account delete');
	assert.equal(delAfter.body?.cube?.author_id, null, 'author_id nulled by the FK');

	const delListed = await list({ q: `Delete Cube ${RUN}` });
	assert(ids(delListed.body).includes(delCubeId), 'anonymised cube still lists');
	assert.equal(
		delListed.body.cubes.find((c) => c.id === delCubeId)?.author_name,
		null,
		'listed cube has no author_name'
	);
	console.log('PASS  account delete: cube stays published, author_name removed, author_id nulled');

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
	const sql = CARDS.map((c) => {
		const misc = c.tcg ? [{ tcg_date: c.tcg, md_rarity: 'Common' }] : [{ md_rarity: 'Common' }];
		const apiData = pretty({
			type: 'Normal Monster',
			desc: 'E2E cube card',
			atk: 1000,
			def: 1000,
			level: 4,
			race: 'Warrior',
			attribute: 'LIGHT',
			archetype: c.archetype,
			misc_info: misc
		});
		return `INSERT OR IGNORE INTO cards (id, name, type, api_data) VALUES (${c.id}, '${c.name}', 'Normal Monster', '${apiData}');`;
	}).join('\n');
	const file = join(tmpdir(), `ygo-cubes-seed-${process.pid}.sql`);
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
