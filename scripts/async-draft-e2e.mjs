/**
 * Asynchronous-draft end-to-end test.
 *
 * Exercises the server-side async flow with two anonymous users against
 * `wrangler dev`:
 *   - `POST /api/drafts` rejects a pack-slice-inconsistent async draft (400) but
 *     leaves non-async methods alone;
 *   - a valid async draft: creator + joiner, in-slice pick (200), out-of-slice
 *     pick (403), duplicate pick (409), then both users drive it to completion;
 *   - a solo draft that is already full at creation starts `active` and finishes;
 *   - bundle parents claim their attached rows, while free rows never advance
 *     completion, and duplicate claims stay atomic under concurrency;
 *   - join races admit exactly one last seat, same-user joins are idempotent,
 *     and nonparticipants cannot pick.
 *
 * Run:   pnpm build
 *   or:  BASE_URL=http://localhost:4173 node scripts/async-draft-e2e.mjs
 *   or:  BASE_URL=http://localhost:4173 LOCAL_D1=1 node scripts/async-draft-e2e.mjs
 *
 * Defaults to PORT 4175 (distinct from the 4173 preview/Playwright server) so a
 * concurrent server never collides; mirrors `scripts/draft-realtime-e2e.mjs`.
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
const BUNDLE_POOL_IDS = Array.from({ length: POOL }, (_, i) => 90010000 + i);
const CHILD_CARD_ID = 90010100;
const FREE_CARD_ID = 90010101;
const SEED_CARD_IDS = [CARD_ID, ...BUNDLE_POOL_IDS, CHILD_CARD_ID, FREE_CARD_ID];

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

const joinDraft = (id, cookie) => http(`/api/drafts/${id}/join`, { method: 'POST', cookie });

const pickAt = (id, index, cookie) =>
	http(`/api/drafts/${id}/pick`, { method: 'POST', cookie, body: pretty({ index }) });

const getDraft = (id, cookie) => http(`/api/drafts/${id}`, { cookie });

/** Deterministic RNG for the overlap payload (no ambient Math.random). */
function mulberry32(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Load the real payload builder through Vite so the e2e uses the form's code path. */
async function loadDraftCreator() {
	const { createServer } = await import('vite');
	const vite = await createServer({
		configFile: false,
		root: process.cwd(),
		server: { middlewareMode: true },
		appType: 'custom',
		logLevel: 'silent'
	});
	try {
		return await vite.ssrLoadModule('/src/lib/utils/draftCreator.ts');
	} finally {
		await vite.close();
	}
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

	const u1 = await signIn();
	const u2 = await signIn();
	const u3 = await signIn();
	const u4 = await signIn();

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

	// 3. Valid async draft: the creator drafts at their own pace, so a pick is
	// accepted while the second seat is still open; the joiner then fills it.
	const created = await createDraft(ASYNC, CUBES, u1.cookie);
	assert.equal(created.res.status, 201, `create async -> 201 (got ${created.res.status})`);
	const id = created.body.id;
	const pick = (index, cookie) =>
		http(`/api/drafts/${id}/pick`, { method: 'POST', cookie, body: pretty({ index }) });

	assert.equal((await pick(0, u1.cookie)).res.status, 200, 'creator pick while waiting -> 200');
	const waiting = await http(`/api/drafts/${id}`);
	assert.equal(waiting.body.draft.status, 'waiting', 'an early pick does not close the open seats');

	const joined = await http(`/api/drafts/${id}/join`, { method: 'POST', cookie: u2.cookie });
	assert.equal(joined.res.status, 200, `join -> 200 (got ${joined.res.status})`);
	assert.equal(joined.body.draft.status, 'active', 'join filled the roster -> active');
	console.log('PASS  async draft created, picked while waiting, then joined (status active)');

	// 4. Picks: in-slice ok, out-of-slice 403, duplicate 409.

	// u1 owns [0,11]; index 0 was picked above while the draft was waiting.
	assert.equal((await pick(1, u1.cookie)).res.status, 200, 'u1 pick 1 (in slice) -> 200');
	assert.equal((await pick(2, u1.cookie)).res.status, 200, 'u1 pick 2 (in slice) -> 200');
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
	const { res: getRes, body: got } = await http(`/api/drafts/${id}`, { cookie: u1.cookie });
	assert.equal(getRes.status, 200, 'GET draft -> 200');
	const ownPicked = got.cubes.filter((c) => c.picked === true);
	assert.equal(ownPicked.length, SLICE, 'u1 sees only its own picked slice');
	assert(
		ownPicked.every((c) => c.owner === u1.id),
		'u1 sees only its own ownership'
	);
	assert(
		got.cubes.filter((c) => c.index >= SLICE).every((c) => c.picked === false && c.owner === null),
		'u2 slice is redacted from u1'
	);
	const authoritative = d1Json(
		`select "index", owner, picked from cubes where draft_id = '${id}' order by "index"`
	);
	const picked = authoritative.filter((c) => c.picked);
	assert.equal(picked.length, POOL, `all ${POOL} cubes picked in D1`);
	const owners = Object.fromEntries(picked.map((c) => [c.index, c.owner]));
	const expected = Object.fromEntries(
		Array.from({ length: POOL }, (_, i) => [i, i < SLICE ? u1.id : u2.id])
	);
	assert.deepEqual(owners, expected, 'each slice owned by its user in D1');
	console.log(
		`PASS  completion: ${POOL}/${POOL} cubes picked, split 0-${SLICE - 1} → u1, ${SLICE}-${POOL - 1} → u2; HTTP read redacts u2`
	);

	// 6. Solo async: the roster is full at creation, so it must start active and
	// finish after the creator's target deck, leaving the unused pool untouched.
	const soloDraft = {
		draft_method: 'asynchronous',
		pool_size: POOL,
		number_of_players: 1,
		pack_size: 1,
		drafted_deck_size: 8,
		picks_per_pack: 1
	};
	const soloCubes = BUNDLE_POOL_IDS.map((card_id, index) => ({ card_id, index }));
	const soloCreated = await createDraft(soloDraft, soloCubes, u1.cookie);
	assert.equal(
		soloCreated.res.status,
		201,
		`create solo async -> 201 (got ${soloCreated.res.status})`
	);
	const soloId = soloCreated.body.id;
	let soloGot = await getDraft(soloId, u1.cookie);
	assert.equal(soloGot.body.draft.status, 'active', 'solo async is already full -> active');
	assert.deepEqual(soloGot.body.draft.participants, [u1.id], 'solo participant is the creator');
	for (let index = 0; index < 8; index++) {
		const { res } = await pickAt(soloId, index, u1.cookie);
		assert.equal(res.status, 200, `solo pick ${index} -> 200 (got ${res.status})`);
	}
	soloGot = await getDraft(soloId, u1.cookie);
	assert.equal(soloGot.body.draft.status, 'finished', 'solo target deck flips finished');
	const soloPicked = soloGot.body.cubes.filter((c) => c.picked === true);
	assert.equal(soloPicked.length, 8, `solo picked exactly 8 (got ${soloPicked.length})`);
	assert(
		soloPicked.every((c) => c.owner === u1.id),
		'solo cards all owned by the creator'
	);
	assert.deepEqual(
		soloPicked.map((c) => c.index).sort((a, b) => a - b),
		[0, 1, 2, 3, 4, 5, 6, 7],
		'solo owns indexes 0..7'
	);
	assert.equal(
		soloGot.body.cubes.filter((c) => !c.picked).length,
		POOL - 8,
		'the unused solo pool stays untouched'
	);
	const soloRetry = await pickAt(soloId, 0, u1.cookie);
	assert.equal(soloRetry.res.status, 400, 'pick after solo completion -> 400');
	soloGot = await getDraft(soloId, u1.cookie);
	assert.equal(soloGot.body.draft.status, 'finished', 'post-finish pick leaves status finished');
	assert.equal(
		soloGot.body.cubes.filter((c) => c.picked === true).length,
		8,
		'post-finish pick leaves the picked count unchanged'
	);
	console.log('PASS  solo async: created active, picked 8, finished; retry rejected');

	// 7. Claim SQL: parent + attached child claim together, free rows never advance
	// completion, and duplicate/concurrent claims stay single-winner.
	const bundleCubes = [
		...BUNDLE_POOL_IDS.map((card_id, index) => ({ card_id, index })),
		{ card_id: CHILD_CARD_ID, index: POOL, bundle_parent_index: 0 },
		{ card_id: FREE_CARD_ID, index: POOL + 1, is_free: true }
	];
	const bundleCreated = await createDraft(ASYNC, bundleCubes, u1.cookie);
	assert.equal(
		bundleCreated.res.status,
		201,
		`create bundled async -> 201 (got ${bundleCreated.res.status})`
	);
	const bundleId = bundleCreated.body.id;
	assert.equal(
		(await pickAt(bundleId, 0, u1.cookie)).res.status,
		200,
		'pick bundled parent -> 200'
	);
	let bundleGot = await getDraft(bundleId, u1.cookie);
	let bundleByIndex = new Map(bundleGot.body.cubes.map((c) => [c.index, c]));
	assert.equal(bundleByIndex.get(0).picked, true, 'bundle parent is picked');
	assert.equal(bundleByIndex.get(0).owner, u1.id, 'bundle parent owner is the picker');
	assert.equal(bundleByIndex.get(POOL).picked, true, 'attached child is picked with its parent');
	assert.equal(bundleByIndex.get(POOL).owner, u1.id, 'attached child has the parent owner');
	assert.equal(bundleByIndex.get(POOL + 1).picked, false, 'free row is never picked');
	assert.equal(bundleByIndex.get(POOL + 1).owner, null, 'free row stays unowned');

	assert.equal(
		(await pickAt(bundleId, 0, u1.cookie)).res.status,
		409,
		'duplicate bundled parent -> 409'
	);
	bundleGot = await getDraft(bundleId, u1.cookie);
	bundleByIndex = new Map(bundleGot.body.cubes.map((c) => [c.index, c]));
	assert.equal(bundleByIndex.get(POOL).picked, true, 'duplicate cannot unpick the child');
	assert.equal(bundleByIndex.get(POOL).owner, u1.id, 'duplicate cannot steal the child');

	const raceClaims = await Promise.all([
		pickAt(bundleId, 1, u1.cookie),
		pickAt(bundleId, 1, u1.cookie)
	]);
	const raceCodes = raceClaims.map((r) => r.res.status).sort((a, b) => a - b);
	assert.deepEqual(
		raceCodes,
		[200, 409],
		`concurrent duplicate claims -> 200/409 (got ${raceCodes})`
	);

	assert.equal((await joinDraft(bundleId, u2.cookie)).res.status, 200, 'join bundled draft -> 200');
	for (let index = 2; index < SLICE; index++) {
		const { res } = await pickAt(bundleId, index, u1.cookie);
		assert.equal(res.status, 200, `u1 bundle pick ${index} -> 200 (got ${res.status})`);
	}
	for (let index = SLICE; index < POOL; index++) {
		const { res } = await pickAt(bundleId, index, u2.cookie);
		assert.equal(res.status, 200, `u2 bundle pick ${index} -> 200 (got ${res.status})`);
	}
	bundleGot = await getDraft(bundleId, u1.cookie);
	assert.equal(bundleGot.body.draft.status, 'finished', 'bundled async finishes');
	bundleByIndex = new Map(bundleGot.body.cubes.map((c) => [c.index, c]));
	assert.equal(bundleByIndex.get(POOL + 1).picked, false, 'free row survives completion unpicked');
	assert.equal(
		bundleGot.body.cubes.filter((c) => c.picked === true).length,
		SLICE + 1,
		'u1 sees its 12 pool rows plus the attached child'
	);
	assert(
		bundleGot.body.cubes
			.filter((c) => c.index >= SLICE && c.index < POOL)
			.every((c) => c.picked === false && c.owner === null),
		'u2 bundle slice is redacted from u1'
	);
	const bundleAuthoritative = d1Json(
		`select "index", owner, picked from cubes where draft_id = '${bundleId}' order by "index"`
	);
	assert.equal(
		bundleAuthoritative.filter((c) => c.picked).length,
		POOL + 1,
		'completion picked 24 pool rows plus the attached child in D1'
	);
	console.log('PASS  bundled/free claims: child follows parent, free stays out, duplicate atomic');

	// 8. Join admission: one winner for the last seat, one append for a repeated
	// user, and no seat for a nonparticipant after the draft is active.
	const seatRaceId = (await createDraft(ASYNC, CUBES, u1.cookie)).body.id;
	const seatRace = await Promise.all([
		joinDraft(seatRaceId, u2.cookie),
		joinDraft(seatRaceId, u3.cookie)
	]);
	const seatWinners = seatRace.filter((r) => r.res.status === 200);
	const seatLosers = seatRace.filter((r) => r.res.status !== 200);
	assert.equal(seatWinners.length, 1, 'exactly one last-seat join wins');
	for (const loser of seatLosers)
		assert(
			[400, 409].includes(loser.res.status),
			`last-seat loser is 400/409 (got ${loser.res.status})`
		);
	const seatGot = await getDraft(seatRaceId, u1.cookie);
	assert.equal(seatGot.body.draft.status, 'active', 'filled roster flips active');
	const seatParticipants = seatGot.body.draft.participants;
	assert.equal(seatParticipants.length, 2, 'roster has two participants');
	assert.equal(new Set(seatParticipants).size, 2, 'roster has no duplicates');
	const losingCookie = seatRace[0].res.status === 200 ? u3.cookie : u2.cookie;
	assert.equal(
		(await pickAt(seatRaceId, 0, losingCookie)).res.status,
		403,
		'nonparticipant cannot pick'
	);
	const seatRoster = pretty(seatParticipants);
	assert.equal(
		(await joinDraft(seatRaceId, u2.cookie)).res.status,
		400,
		'duplicate join after active -> 400'
	);
	assert.equal(
		(await joinDraft(seatRaceId, u4.cookie)).res.status,
		400,
		'new joiner after active -> 400'
	);
	assert.equal(
		pretty((await getDraft(seatRaceId, u1.cookie)).body.draft.participants),
		seatRoster,
		'rejected joins leave the roster unchanged'
	);

	const capThree = { ...ASYNC, number_of_players: 3, drafted_deck_size: 8 };
	const capThreeId = (await createDraft(capThree, CUBES, u1.cookie)).body.id;
	const sameUser = await Promise.all([
		joinDraft(capThreeId, u2.cookie),
		joinDraft(capThreeId, u2.cookie)
	]);
	const sameUserWins = sameUser.filter((r) => r.res.status === 200);
	assert.equal(sameUserWins.length, 1, 'one concurrent same-user join succeeds');
	for (const loser of sameUser.filter((r) => r.res.status !== 200))
		assert(
			[400, 409].includes(loser.res.status),
			`same-user loser is 400/409 (got ${loser.res.status})`
		);
	const capThreeGot = await getDraft(capThreeId, u1.cookie);
	assert.equal(capThreeGot.body.draft.status, 'waiting', 'partial roster stays waiting');
	assert.deepEqual(
		[...capThreeGot.body.draft.participants].sort(),
		[u1.id, u2.id].sort(),
		'repeated user is appended once'
	);
	assert.equal(
		(await joinDraft(capThreeId, u2.cookie)).res.status,
		400,
		'sequential duplicate join -> 400'
	);
	assert.deepEqual(
		[...(await getDraft(capThreeId, u1.cookie)).body.draft.participants].sort(),
		[u1.id, u2.id].sort(),
		'sequential duplicate leaves the roster unchanged'
	);
	console.log(
		'PASS  join admission: last seat single-winner, same-user idempotent, no nonparticipant pick'
	);

	// 9. Multi-pick packs: two picks from each 3-card pack, four packs, target 8.
	// The pool is not fully consumed (8 of 12 per slice), yet both finish.
	const multiDraft = { ...ASYNC, pack_size: 3, picks_per_pack: 2, drafted_deck_size: 8 };
	const multiCubes = BUNDLE_POOL_IDS.map((card_id, index) => ({ card_id, index }));
	const multiCreated = await createDraft(multiDraft, multiCubes, u1.cookie);
	assert.equal(
		multiCreated.res.status,
		201,
		`create multi-pick async -> 201 (got ${multiCreated.res.status})`
	);
	const multiId = multiCreated.body.id;
	const multiSlice = 3 * Math.ceil(8 / 2); // 12 indexes per participant
	assert.equal((await joinDraft(multiId, u2.cookie)).res.status, 200, 'join multi-pick -> 200');
	for (let pack = 0; pack < 4; pack++) {
		const u1Base = pack * 3;
		const u2Base = multiSlice + pack * 3;
		for (const [cookie, index] of [
			[u1.cookie, u1Base],
			[u1.cookie, u1Base + 1],
			[u2.cookie, u2Base],
			[u2.cookie, u2Base + 1]
		]) {
			const { res } = await pickAt(multiId, index, cookie);
			assert.equal(res.status, 200, `multi-pick ${index} -> 200 (got ${res.status})`);
		}
	}
	let multiGot = await getDraft(multiId, u1.cookie);
	assert.equal(multiGot.body.draft.status, 'finished', 'multi-pick draft finishes');
	const ownMultiPicked = multiGot.body.cubes.filter(
		(c) => c.picked === true && c.bundle_parent_index == null && !c.is_free
	);
	assert.equal(ownMultiPicked.length, 8, 'u1 sees only its eight picks');
	assert(
		ownMultiPicked.every((c) => c.owner === u1.id),
		'u1 sees only its own ownership'
	);
	const multiAuthoritative = d1Json(
		`select "index", owner, picked, bundle_parent_index, is_free from cubes where draft_id = '${multiId}' order by "index"`
	);
	const multiPoolPicked = multiAuthoritative.filter(
		(c) => c.picked && c.bundle_parent_index == null && !c.is_free
	);
	assert.equal(multiPoolPicked.length, 16, 'two picks per pack across both players in D1');
	const multiByOwner = (owner) =>
		multiPoolPicked
			.filter((c) => c.owner === owner)
			.map((c) => c.index)
			.sort((a, b) => a - b);
	assert.deepEqual(multiByOwner(u1.id), [0, 1, 3, 4, 6, 7, 9, 10], 'u1 two picks per pack');
	assert.deepEqual(multiByOwner(u2.id), [12, 13, 15, 16, 18, 19, 21, 22], 'u2 two picks per pack');
	assert.equal(
		multiAuthoritative.filter((c) => !c.picked && c.bundle_parent_index == null && !c.is_free)
			.length,
		8,
		'eight pool rows remain unpicked'
	);
	console.log(
		'PASS  multi-pick packs: 2 per pack, 4 packs, 8 picks each, finished; HTTP read redacts u2'
	);

	// 10. allowOverlap: build the real payload, then drive it through create/join/pick.
	const { buildDraftPayload } = await loadDraftCreator();
	const overlapIds = BUNDLE_POOL_IDS.slice(0, 3);
	const overlapSource = [
		...overlapIds.map((id, index) => ({
			id,
			quantity: 8,
			index,
			apiData: { type: 'Normal Monster' }
		})),
		{
			id: CHILD_CARD_ID,
			quantity: 1,
			index: 3,
			bundle_parent_index: 0,
			apiData: { type: 'Normal Monster' }
		}
	];
	const overlapPayload = buildDraftPayload(overlapSource, {
		draftMethod: 'asynchronous',
		poolSize: 24,
		numberOfPlayers: 2,
		packSize: 3,
		picksPerPack: 2,
		draftedDeckSize: 8,
		allowOverlap: true,
		random: mulberry32(7)
	});
	const overlapPool = overlapPayload.cubes.filter(
		(c) => c.bundle_parent_index == null && !c.is_free
	);
	assert.equal(overlapPool.length, 24, 'overlap payload has 24 pool rows');
	assert.deepEqual(
		overlapPool.map((c) => c.index).sort((a, b) => a - b),
		Array.from({ length: 24 }, (_, i) => i),
		'overlap pool indexes are contiguous 0..23'
	);
	const overlapSlice0 = overlapPool.filter((c) => c.index < 12);
	const overlapSlice1 = overlapPool.filter((c) => c.index >= 12);
	const sharedParent = overlapSlice0.find((c) =>
		overlapSlice1.some((d) => d.card_id === c.card_id)
	);
	assert(sharedParent, 'overlap payload repeats a card id across the two slices');
	const sharedPeer = overlapSlice1.find((c) => c.card_id === sharedParent.card_id);
	const overlapChildren = overlapPayload.cubes.filter((c) => c.bundle_parent_index != null);
	assert(overlapChildren.length > 0, 'overlap payload carries attached rows');
	for (const child of overlapChildren) {
		assert(
			child.bundle_parent_index >= 0 && child.bundle_parent_index < 24,
			'child parent is pool'
		);
		const parent = overlapPool.find((c) => c.index === child.bundle_parent_index);
		assert.equal(parent.card_id, overlapIds[0], 'child stays with its parent copy');
	}
	const overlapCreated = await createDraft(overlapPayload.draft, overlapPayload.cubes, u1.cookie);
	assert.equal(
		overlapCreated.res.status,
		201,
		`create overlap async -> 201 (got ${overlapCreated.res.status})`
	);
	const overlapId = overlapCreated.body.id;
	assert.equal((await joinDraft(overlapId, u2.cookie)).res.status, 200, 'join overlap -> 200');
	const picksFor = (participant, sharedIndex) => {
		const picks = [];
		for (let pack = 0; pack < 4; pack++) {
			const base = participant * 12 + pack * 3;
			const pair = [base, base + 1];
			if (sharedIndex === base + 2) pair[1] = base + 2;
			picks.push(...pair);
		}
		return picks;
	};
	const u1Picks = picksFor(0, sharedParent.index);
	const u2Picks = picksFor(1, sharedPeer.index);
	for (let pack = 0; pack < 4; pack++) {
		for (const index of u1Picks.slice(pack * 2, pack * 2 + 2)) {
			const { res } = await pickAt(overlapId, index, u1.cookie);
			assert.equal(res.status, 200, `overlap u1 pick ${index} -> 200 (got ${res.status})`);
		}
		for (const index of u2Picks.slice(pack * 2, pack * 2 + 2)) {
			const { res } = await pickAt(overlapId, index, u2.cookie);
			assert.equal(res.status, 200, `overlap u2 pick ${index} -> 200 (got ${res.status})`);
		}
	}
	const overlapGot = await getDraft(overlapId, u1.cookie);
	assert.equal(overlapGot.body.draft.status, 'finished', 'overlap draft finishes');
	const ownOverlapPicked = overlapGot.body.cubes.filter(
		(c) => c.picked === true && c.bundle_parent_index == null && !c.is_free
	);
	assert.equal(ownOverlapPicked.length, 8, 'u1 sees only its eight overlap picks');
	const overlapAuthoritative = d1Json(
		`select card_id, owner, picked, bundle_parent_index, is_free from cubes where draft_id = '${overlapId}'`
	);
	const overlapPicked = overlapAuthoritative.filter(
		(c) => c.picked && c.bundle_parent_index == null && !c.is_free
	);
	assert.equal(overlapPicked.length, 16, 'each overlap player picked 8 pool cards in D1');
	const ownersByCard = new Map();
	for (const card of overlapPicked) {
		const owners = ownersByCard.get(card.card_id) ?? new Set();
		owners.add(card.owner);
		ownersByCard.set(card.card_id, owners);
	}
	assert(
		[...ownersByCard.values()].some((owners) => owners.size === 2),
		'both players claimed the overlapping card id'
	);
	assert.equal(
		overlapGot.body.cubes.filter((c) => c.bundle_parent_index != null).length,
		overlapChildren.length,
		'attached rows survive completion'
	);
	console.log('PASS  allowOverlap: shared card across slices, attached rows intact, both finish');

	// 11. Capacity 3, staggered: an early finisher must not close the open seats,
	// and each later joiner still receives an untouched slice.
	const staggeredDraft = { ...ASYNC, number_of_players: 3, drafted_deck_size: 8 };
	const staggeredId = (await createDraft(staggeredDraft, CUBES, u1.cookie)).body.id;
	assert.equal(
		(await getDraft(staggeredId, u1.cookie)).body.draft.status,
		'waiting',
		'capacity-3 starts waiting'
	);
	for (let index = 0; index < 8; index++) {
		const { res } = await pickAt(staggeredId, index, u1.cookie);
		assert.equal(res.status, 200, `staggered u1 pick ${index} -> 200 (got ${res.status})`);
	}
	let staggeredGot = await getDraft(staggeredId, u1.cookie);
	assert.equal(
		staggeredGot.body.draft.status,
		'waiting',
		'early finisher does not finish open seats'
	);
	assert(
		staggeredGot.body.cubes
			.filter((c) => c.index >= 8)
			.every((c) => c.picked === false && c.owner === null),
		'later slices are untouched after u1 finishes'
	);

	assert.equal((await joinDraft(staggeredId, u2.cookie)).res.status, 200, 'join staggered u2');
	for (let index = 8; index < 16; index++) {
		const { res } = await pickAt(staggeredId, index, u2.cookie);
		assert.equal(res.status, 200, `staggered u2 pick ${index} -> 200 (got ${res.status})`);
	}
	staggeredGot = await getDraft(staggeredId, u1.cookie);
	assert.equal(
		staggeredGot.body.draft.status,
		'waiting',
		'two finishers still leave one open seat'
	);
	assert(
		staggeredGot.body.cubes
			.filter((c) => c.index >= 16)
			.every((c) => c.picked === false && c.owner === null),
		'u3 slice is untouched before u3 joins'
	);

	assert.equal((await joinDraft(staggeredId, u3.cookie)).res.status, 200, 'join staggered u3');
	assert.equal(
		(await getDraft(staggeredId, u1.cookie)).body.draft.status,
		'active',
		'last join flips active'
	);
	for (let index = 16; index < 24; index++) {
		const { res } = await pickAt(staggeredId, index, u3.cookie);
		assert.equal(res.status, 200, `staggered u3 pick ${index} -> 200 (got ${res.status})`);
	}
	staggeredGot = await getDraft(staggeredId, u1.cookie);
	assert.equal(staggeredGot.body.draft.status, 'finished', 'all three finishers finish the draft');
	assert.equal(staggeredGot.body.draft.participants.length, 3, 'staggered roster has three seats');
	const ownStaggeredPicked = staggeredGot.body.cubes.filter(
		(c) => c.picked === true && c.bundle_parent_index == null && !c.is_free
	);
	assert.equal(ownStaggeredPicked.length, 8, 'u1 sees only its own finished slice');
	assert(
		ownStaggeredPicked.every((c) => c.owner === u1.id),
		'u1 owns every visible pick'
	);
	assert(
		staggeredGot.body.cubes
			.filter((c) => c.index >= 8)
			.every((c) => c.picked === false && c.owner === null),
		'u2/u3 slices are redacted from u1'
	);
	const staggeredAuthoritative = d1Json(
		`select "index", owner, picked, bundle_parent_index, is_free from cubes where draft_id = '${staggeredId}' order by "index"`
	);
	const staggeredPicked = staggeredAuthoritative.filter(
		(c) => c.picked && c.bundle_parent_index == null && !c.is_free
	);
	assert.equal(staggeredPicked.length, 24, 'all three slices were picked in D1');
	for (const [owner, start] of [
		[u1.id, 0],
		[u2.id, 8],
		[u3.id, 16]
	]) {
		assert.deepEqual(
			staggeredPicked
				.filter((c) => c.owner === owner)
				.map((c) => c.index)
				.sort((a, b) => a - b),
			Array.from({ length: 8 }, (_, i) => start + i),
			'each staggered seat owns its exact slice'
		);
	}
	console.log(
		'PASS  capacity-3 stagger: early finishers leave seats open; later slices untouched; HTTP read redacts them'
	);

	// 12. Server-enforced pack order and target cap. Three picks per pack with a
	// two-card final pack must be capped, and a future pack is never claimable.
	const strictDraft = {
		draft_method: 'asynchronous',
		pool_size: 24,
		number_of_players: 1,
		pack_size: 3,
		picks_per_pack: 3,
		drafted_deck_size: 8
	};
	const strictId = (await createDraft(strictDraft, CUBES, u1.cookie)).body.id;
	const asyncStart = await http(`/api/drafts/${strictId}/start`, {
		method: 'POST',
		cookie: u1.cookie,
		body: '{}'
	});
	assert.equal(asyncStart.res.status, 409, 'async start route -> 409');
	const asyncConnect = await http(`/api/drafts/${strictId}/connect`, { cookie: u1.cookie });
	assert.equal(asyncConnect.res.status, 400, 'async live ticket -> 400');
	assert.equal(
		(await pickAt(strictId, 3, u1.cookie)).res.status,
		409,
		'future pack pick is rejected'
	);
	for (const index of [0, 1, 2, 3, 4, 5, 6, 7]) {
		const { res } = await pickAt(strictId, index, u1.cookie);
		assert.equal(res.status, 200, `strict pick ${index} -> 200 (got ${res.status})`);
	}
	const strictGot = await getDraft(strictId, u1.cookie);
	assert.equal(strictGot.body.draft.status, 'finished', 'strict async draft finished');
	assert(
		d1Json(`select finished_at from drafts where id = '${strictId}'`)[0]?.finished_at > 0,
		'async finish writes finished_at'
	);
	assert.equal(
		strictGot.body.cubes.filter((c) => c.picked === true).length,
		8,
		'cap stopped the draft at eight picks'
	);
	const eighth = await pickAt(strictId, 8, u1.cookie);
	assert([400, 409].includes(eighth.res.status), 'pick beyond the deck target is rejected');
	console.log(
		'PASS  async rules: future pack rejected, final pack capped, start/connect separated'
	);

	console.log('\nALL PASS');
}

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
		desc: 'Test card',
		atk: 3000,
		def: 2500,
		level: 8,
		race: 'Dragon',
		attribute: 'LIGHT',
		archetype: 'Blue-Eyes',
		misc_info: [{ md_rarity: 'Common' }]
	});
	const sql = SEED_CARD_IDS.map(
		(id, i) =>
			`INSERT OR IGNORE INTO cards (id, name, type, api_data) VALUES (${id}, 'Async E2E Card ${i}', 'Normal Monster', '${apiData}');`
	).join('\n');
	const file = join(tmpdir(), `ygo-seed-${process.pid}.sql`);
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
