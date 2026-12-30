/**
 * Draft-room end-to-end test.
 *
 * Two halves:
 *   1. Pure engine rule checks — imports `worker/draft-engine.ts` directly and
 *      asserts the exact winston/rochester/grid transitions plus illegal-action
 *      rejection (wrong turn / not a participant / already selected / out of
 *      range) with no state mutation.
 *   2. Live WebSocket run — against `wrangler dev`, for each method two anonymous
 *      users play a full draft and both clients must converge to identical state
 *      after every action and at the end; a mid-draft reconnect must resync.
 *
 * Run:   pnpm build            # wrangler dev needs .svelte-kit/cloudflare/_worker.js
 *        pnpm test:realtime    # spawns wrangler dev (or reuse BASE_URL)
 *   or: BASE_URL=http://localhost:4173 node scripts/draft-realtime-e2e.mjs
 *
 * The local D1 is migrated + seeded with one card before `wrangler dev` starts,
 * so no network is needed. Set BASE_URL to test an already-running server.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { init, applyAction, toWireState } from '../worker/draft-engine.ts';
import { rochesterPlan } from '../src/lib/utils/rochester.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const card = (index) => ({ index });
const PERSIST_TO = process.env.WRANGLER_PERSIST_TO;
const persistArgs = PERSIST_TO ? ['--persist-to', PERSIST_TO] : [];
const pretty = (s) => JSON.stringify(s);

// ───────────────────────────── 1. Engine rules ─────────────────────────────

function testEngine() {
	// Winston ──────────────────────────────────────────────────────────────
	{
		const w = init(
			{
				draftId: 'w',
				draftMethod: 'winston',
				participants: ['a', 'b'],
				numberOfPlayers: 2,
				numberOfPiles: 3,
				packSize: 3,
				draftedDeckSize: 3
			},
			Array.from({ length: 12 }, (_, i) => card(i))
		);
		assert.deepEqual(
			w.piles.map((p) => p.map((c) => c.index)),
			[[0], [1], [2]]
		);
		assert.deepEqual(
			w.deck.map((c) => c.index),
			[3, 4, 5, 6, 7, 8, 9, 10, 11]
		);
		assert.equal(w.currentPlayer, 0);

		const before = pretty(w);
		let r = applyAction(w, { action: 'pick' }, 'b'); // wrong turn
		assert.equal(r.ok, false);
		assert.match(r.error, /Not your turn/);
		assert.equal(pretty(w), before, 'wrong-turn action must not mutate');
		r = applyAction(w, { action: 'pick' }, 'nobody'); // not a participant
		assert.equal(r.ok, false);
		assert.match(r.error, /Not a participant/);
		assert.equal(pretty(w), before, 'non-participant action must not mutate');

		r = applyAction(w, { action: 'pick' }, 'a'); // accept pile 0
		assert.deepEqual(
			r.events.map((e) => e.event),
			['new-player']
		);
		assert.deepEqual(r.events[0].payload, {
			playerId: 0,
			currentPlayer: 1,
			acceptedPileIndex: 0,
			finished: false
		});
		assert.deepEqual(
			w.piles.map((p) => p.map((c) => c.index)),
			[[3], [1], [2]]
		);
		assert.deepEqual(
			w.draftedDecks[0].map((c) => c.index),
			[0]
		);
		assert.equal(w.currentPlayer, 1);
		assert.equal(w.currentPileIndex, 0);

		r = applyAction(w, { action: 'decline' }, 'b'); // grow pile 0, keep turn
		assert.equal(r.ok, true);
		assert.equal(r.events.length, 0);
		assert.deepEqual(
			w.piles.map((p) => p.map((c) => c.index)),
			[[3, 4], [1], [2]]
		);
		assert.equal(w.currentPileIndex, 1);
		assert.equal(w.currentPlayer, 1);
		assert.equal(applyAction(w, { action: 'pick' }, 'a').ok, false); // still b's turn
	}

	// Rochester ────────────────────────────────────────────────────────────
	{
		const r = init(
			{
				draftId: 'r',
				draftMethod: 'rochester',
				participants: ['a', 'b'],
				numberOfPlayers: 2,
				numberOfPiles: 3,
				packSize: 3,
				draftedDeckSize: 3
			},
			Array.from({ length: 6 }, (_, i) => card(i))
		);
		assert.deepEqual(
			r.rounds[0].map((p) => p.map((c) => c.index)),
			[
				[0, 1, 2],
				[3, 4, 5]
			]
		);
		assert.deepEqual(r.currentPackIndex, { 0: 0, 1: 1 });

		assert.equal(applyAction(r, { action: 'pick', cardIndex: 0 }, 'a').ok, true);
		assert.equal(
			applyAction(r, { action: 'pick', cardIndex: 1 }, 'a').ok,
			false,
			'already selected'
		);
		assert.equal(
			applyAction(r, { action: 'pick', cardIndex: 99 }, 'b').ok,
			false,
			'card not in pack'
		);
		const rot = applyAction(r, { action: 'pick', cardIndex: 3 }, 'b');
		assert.deepEqual(
			rot.events.map((e) => e.event),
			['player-selected', 'packs-rotated']
		);
		assert.deepEqual(r.currentPackIndex, { 0: 1, 1: 0 });
		assert.deepEqual(
			r.rounds[0].map((p) => p.map((c) => c.index)),
			[
				[1, 2],
				[4, 5]
			]
		);

		applyAction(r, { action: 'pick', cardIndex: 4 }, 'a');
		applyAction(r, { action: 'pick', cardIndex: 1 }, 'b');
		assert.deepEqual(r.currentPackIndex, { 0: 0, 1: 1 });
		applyAction(r, { action: 'pick', cardIndex: 2 }, 'a');
		const fin = applyAction(r, { action: 'pick', cardIndex: 5 }, 'b');
		assert.equal(r.finished, true);
		assert.deepEqual(
			fin.events.map((e) => e.event),
			['player-selected', 'draft-finished']
		);
		assert.deepEqual(
			r.draftedDecks.map((d) => d.map((c) => c.index).sort((x, y) => x - y)),
			[
				[0, 2, 4],
				[1, 3, 5]
			]
		);
		assert.equal(
			applyAction(r, { action: 'pick', cardIndex: 0 }, 'a').ok,
			false,
			'finished draft rejects actions'
		);
	}

	// Rochester discard: N=2, K=3, T=4 opens two full 3-card rounds and takes 2
	// picks per seat from each. A round now ends on its pick depth, so the 1 card
	// left in every pack is discarded rather than drafted.
	{
		const r = init(
			{
				draftId: 'r-discard',
				draftMethod: 'rochester',
				participants: ['a', 'b'],
				numberOfPlayers: 2,
				numberOfPiles: 3,
				packSize: 3,
				draftedDeckSize: 4
			},
			Array.from({ length: 12 }, (_, i) => card(i))
		);
		assert.deepEqual(
			r.rounds.map((round) => round.map((p) => p.map((c) => c.index))),
			[
				[
					[0, 1, 2],
					[3, 4, 5]
				],
				[
					[6, 7, 8],
					[9, 10, 11]
				]
			],
			'every round opens full K-card packs'
		);

		applyAction(r, { action: 'pick', cardIndex: 0 }, 'a');
		applyAction(r, { action: 'pick', cardIndex: 3 }, 'b');
		assert.deepEqual(r.currentPackIndex, { 0: 1, 1: 0 });
		applyAction(r, { action: 'pick', cardIndex: 4 }, 'a');
		const closing = applyAction(r, { action: 'pick', cardIndex: 1 }, 'b');
		assert.deepEqual(
			closing.events.map((e) => e.event),
			['player-selected', 'packs-rotated']
		);
		assert.equal(r.currentRound, 1, 'the round closes after its 2nd pick');
		assert.deepEqual(
			r.rounds[0].map((p) => p.length),
			[0, 0],
			"the closed round's leftover card is discarded"
		);
		assert.deepEqual(r.currentPackIndex, { 0: 0, 1: 1 }, 'a fresh round deals fresh packs');
		assert.equal(
			applyAction(r, { action: 'pick', cardIndex: 2 }, 'a').ok,
			false,
			'a discarded card is not pickable'
		);

		applyAction(r, { action: 'pick', cardIndex: 6 }, 'a');
		applyAction(r, { action: 'pick', cardIndex: 9 }, 'b');
		// The first rotation of round 1 swaps the packs (a holds [10, 11], b holds [7, 8]).
		applyAction(r, { action: 'pick', cardIndex: 10 }, 'a');
		const lastPick = applyAction(r, { action: 'pick', cardIndex: 7 }, 'b');
		assert.equal(r.finished, true);
		assert.deepEqual(
			lastPick.events.map((e) => e.event),
			['player-selected', 'draft-finished']
		);
		assert.deepEqual(
			r.rounds[1].map((p) => p.length),
			[0, 0],
			'the final round discards its leftovers too'
		);
		assert.deepEqual(
			r.draftedDecks.map((d) => d.map((c) => c.index).sort((x, y) => x - y)),
			[
				[0, 4, 6, 10],
				[1, 3, 7, 9]
			]
		);
	}

	// Grid ─────────────────────────────────────────────────────────────────
	{
		const g = init(
			{
				draftId: 'g',
				draftMethod: 'grid',
				participants: ['a', 'b'],
				numberOfPlayers: 2,
				numberOfPiles: 3,
				packSize: 3,
				draftedDeckSize: 3
			},
			Array.from({ length: 12 }, (_, i) => card(i))
		);
		assert.deepEqual(
			g.grid.map((row) => row.map((c) => (c ? c.index : null))),
			[
				[0, 1, 2],
				[3, 4, 5],
				[6, 7, 8]
			]
		);
		assert.deepEqual(
			g.deck.map((c) => c.index),
			[9, 10, 11]
		);

		assert.equal(
			applyAction(g, { action: 'grid-select', selectionType: 'row', index: 0 }, 'b').ok,
			false,
			'wrong turn'
		);
		assert.equal(
			applyAction(g, { action: 'grid-select', selectionType: 'row', index: 9 }, 'a').ok,
			false,
			'out of range'
		);

		const gr = applyAction(g, { action: 'grid-select', selectionType: 'row', index: 0 }, 'a');
		assert.deepEqual(
			gr.events.map((e) => e.event),
			['grid-selection']
		);
		assert.deepEqual(
			g.draftedDecks[0].map((c) => c.index),
			[0, 1, 2]
		);
		assert.deepEqual(g.completedPlayers, [0]);
		assert.equal(g.currentPlayer, 1);
		assert.deepEqual(
			g.grid.map((row) => row.map((c) => (c ? c.index : null))),
			[
				[9, 10, 11],
				[3, 4, 5],
				[6, 7, 8]
			]
		);
		assert.deepEqual(g.deck, []);

		const gf = applyAction(g, { action: 'grid-select', selectionType: 'row', index: 0 }, 'b');
		assert.equal(g.finished, true);
		assert.deepEqual(
			gf.events.map((e) => e.event),
			['draft-finished']
		);
		assert.deepEqual(g.completedPlayers, [0, 1]);
	}

	// Grid regression: an indivisible pool (8 cards, 2 players, target 4) must
	// still reach finished. The players end with uneven decks (5 and 3), so
	// "every player reached target" is not a valid finish condition.
	{
		const g = init(
			{
				draftId: 'g-indivisible',
				draftMethod: 'grid',
				participants: ['a', 'b'],
				numberOfPlayers: 2,
				numberOfPiles: 3,
				packSize: 3,
				draftedDeckSize: 4
			},
			Array.from({ length: 8 }, (_, i) => card(i))
		);
		// Row-major fill: 8 of 9 cells, deck dry from the start.
		assert.deepEqual(
			g.grid.map((row) => row.map((c) => (c ? c.index : null))),
			[
				[0, 1, 2],
				[3, 4, 5],
				[6, 7, null]
			]
		);
		assert.deepEqual(g.deck, []);

		applyAction(g, { action: 'grid-select', selectionType: 'row', index: 0 }, 'a');
		applyAction(g, { action: 'grid-select', selectionType: 'row', index: 1 }, 'b');
		const fin = applyAction(g, { action: 'grid-select', selectionType: 'row', index: 2 }, 'a');
		assert.equal(g.finished, true, 'indivisible pool still finishes');
		assert.deepEqual(
			fin.events.map((e) => e.event),
			['draft-finished']
		);
		assert.deepEqual(
			g.draftedDecks.map((d) => d.map((c) => c.index)),
			[
				[0, 1, 2, 6, 7],
				[3, 4, 5]
			]
		);
		assert.deepEqual(g.completedPlayers, [0]);
	}

	console.log('PASS  engine rules (winston / rochester / grid + illegal actions)');
	console.log('PASS  rochester: a round closes on its pick depth and discards the leftovers');
	console.log('PASS  grid regression: indivisible pool (8 cards, target 4) reaches finished');
}

// Payload weight: the broadcast state must carry ids, not full card bodies.
// Regression guard for the ~2–4 MB/action bug: even a 3060-card pool (a realistic
// large cube) must serialize the wire snapshot to well under 100 KB.
function measurePayload() {
	// A realistic full card body (~500–900 B/card) — the shape the wire must NOT carry.
	const desc = 'Once per turn, you can Special Summon a Dragon monster. '.repeat(6).slice(0, 340);
	const makeCard = (index) => ({
		index,
		id: 100000 + index,
		name: `Blue-Eyes White Dragon #${index}`,
		type: 'Normal Monster',
		apiData: {
			type: 'Normal Monster',
			desc,
			atk: 3000,
			def: 2500,
			level: 8,
			race: 'Dragon',
			attribute: 'LIGHT',
			archetype: 'Blue-Eyes',
			rarity: 'Common'
		},
		quantity: 1,
		custom_rarity: null,
		owner: null,
		pile: null,
		imageUrl: `https://img.ygo.moriarty-media.uk/cards/${100000 + index}`,
		smallImageUrl: `https://img.ygo.moriarty-media.uk/cards/${100000 + index}_small`
	});
	const state = init(
		{
			draftId: 'measure',
			draftMethod: 'winston',
			participants: ['a', 'b'],
			numberOfPlayers: 2,
			numberOfPiles: 3,
			packSize: 15,
			draftedDeckSize: 1530
		},
		Array.from({ length: 3060 }, (_, i) => makeCard(i))
	);
	const before = Buffer.byteLength(JSON.stringify(state));
	const after = Buffer.byteLength(JSON.stringify(toWireState(state)));
	assert(
		after < before / 10,
		`wire state must be >10x smaller (before ${before} B, after ${after} B)`
	);
	// Absolute ceiling: an id-only wire snapshot for a large pool stays tiny.
	assert(after < 250_000, `wire state must stay under 250 KB (was ${after} B)`);
	assert.deepEqual(
		toWireState(state)
			.deck.slice(0, 1)
			.every((c) => Object.keys(c).sort().join() === 'id,index'),
		true,
		'wire cards are { id, index } only'
	);
	console.log(
		`PASS  payload (3060-card pool): state ${before} B -> wire ${after} B ` +
			`(${(100 * (after / before)).toFixed(2)}%, ${(before / after).toFixed(0)}x smaller)`
	);
}

// ───────────────────────────── 2. Live WS run ──────────────────────────────

// Default to a port distinct from the `preview`/Playwright webServer (4173) so a
// concurrently-running server or test never collides. Override with PORT/BASE_URL.
const PORT = Number(process.env.PORT || 4175);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}`;
const WS_BASE = BASE.replace(/^http/, 'ws');
const CARD_ID = 89631139; // Blue-Eyes White Dragon
const CAPTCHA = 'XXXX.DUMMY.TOKEN.XXXX';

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

/** Permanent (non-anonymous) account, locally marked verified so it can publish. */
async function signUpPermanent(email) {
	const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			origin: BASE,
			'x-captcha-response': CAPTCHA
		},
		body: JSON.stringify({ email, password: 'password123', name: '' })
	});
	const body = await res.json();
	assert.equal(res.status, 200, `permanent sign-up -> 200 (got ${res.status})`);
	assert(body?.user?.id, 'permanent sign-up returned a user id');
	const cookies = res.headers.getSetCookie?.() ?? [];
	assert(cookies.length > 0, 'permanent sign-up set a session cookie');
	d1Exec(`update user set email_verified = 1 where email = '${email}'`);
	return { id: body.user.id, cookie: cookies.map((c) => c.split(';')[0]).join('; ') };
}

async function createRawDraft(draft, cubes, cookie) {
	const { res, body } = await http('/api/drafts', {
		method: 'POST',
		cookie,
		body: pretty({ draft, cubes })
	});
	assert.equal(res.status, 201, `create draft -> 201 (got ${res.status} ${pretty(body)})`);
	return body.id;
}

const cubes24 = () => Array.from({ length: 24 }, (_, index) => ({ card_id: CARD_ID, index }));

async function createDraft(method, cookie, participants) {
	const isRoch = method === 'rochester';
	const packSize = isRoch ? 4 : 3;
	const deckSize = isRoch ? 10 : 8;
	const poolSize = isRoch ? rochesterPlan(2, packSize, deckSize).poolRequired : 24;
	// Rochester sends a SURPLUS cube (30 against the required 24): the
	// server must sort-and-slice it down to exactly `poolRequired`.
	const cubes = Array.from({ length: isRoch ? 30 : 24 }, (_, index) => ({
		card_id: CARD_ID,
		index
	}));
	const { res, body } = await http('/api/drafts', {
		method: 'POST',
		cookie,
		body: pretty({
			draft: {
				draft_method: method,
				pool_size: poolSize,
				number_of_players: 2,
				number_of_piles: 3,
				pack_size: packSize,
				drafted_deck_size: deckSize,
				participants
			},
			cubes
		})
	});
	assert.equal(res.status, 201, `create draft -> 201 (got ${res.status})`);
	if (isRoch) {
		const { res: getRes, body: got } = await http(`/api/drafts/${body.id}`, { cookie });
		assert.equal(getRes.status, 200, `rochester read back -> 200 (got ${getRes.status})`);
		assert.equal(
			got?.cubes?.length,
			poolSize,
			`rochester: surplus ${cubes.length}-cube payload dealt as exactly ${poolSize}`
		);
		console.log(
			`PASS  rochester supply: surplus payload (${cubes.length} cubes) dealt as exactly ${poolSize}`
		);
	}
	return body.id;
}

async function startDraft(id, cookie) {
	const { res } = await http(`/api/drafts/${id}/start`, { method: 'POST', cookie, body: '{}' });
	assert.equal(res.status, 200, `start -> 200 (got ${res.status})`);
}

async function getTicket(id, cookie) {
	const { res, body } = await http(`/api/drafts/${id}/connect`, { cookie });
	assert.equal(res.status, 200, `ticket -> 200 (got ${res.status})`);
	return body.ticket;
}

/** Thin WebSocket wrapper: tracks the latest authoritative state, counters, roster, presence. */
class Room {
	constructor(name) {
		this.name = name;
		this.userId = '';
		this.states = 0;
		this.state = null;
		this.events = [];
		this.errors = [];
		// `roster` = waiting-room membership (D1 participants ∪ sockets); `presence`
		// = live watchers, both phases. Only one is populated per phase.
		this.roster = [];
		this.presence = [];
		this.namesById = {};
		this.waiters = [];
	}
	async open(id, ticket) {
		const url = `${WS_BASE}/api/drafts/${id}/socket?ticket=${encodeURIComponent(ticket)}`;
		this.ws = new WebSocket(url);
		// Attach handlers before the handshake completes so no message is missed.
		this.ws.addEventListener('message', (ev) => this.#onMessage(ev.data));
		this.ws.addEventListener('close', () => this.#flush());
		await new Promise((resolve, reject) => {
			this.ws.addEventListener('open', () => resolve(), { once: true });
			this.ws.addEventListener(
				'error',
				() => reject(new Error(`${this.name}: socket error before open`)),
				{ once: true }
			);
		});
	}
	#onMessage(raw) {
		let msg;
		try {
			msg = JSON.parse(raw);
		} catch {
			return;
		}
		if (msg.type === 'state') {
			this.state = msg.state;
			this.states += 1;
		} else if (msg.type === 'event') this.events.push(msg);
		else if (msg.type === 'error') this.errors.push(msg);
		else if (msg.type === 'presence') this.presence = msg.users;
		else if (msg.type === 'roster') this.roster = msg.users;
		else if (msg.type === 'names')
			this.namesById = Object.fromEntries(msg.users.map((u) => [u.id, u.name]));
		this.#flush();
	}
	#flush() {
		for (const w of this.waiters.slice()) {
			if (w.pred(this)) {
				this.waiters.splice(this.waiters.indexOf(w), 1);
				w.resolve();
			}
		}
	}
	waitFor(pred, label, timeout = 15000) {
		if (pred(this)) return Promise.resolve();
		return new Promise((resolve, reject) => {
			const w = { pred, resolve };
			this.waiters.push(w);
			setTimeout(() => {
				const i = this.waiters.indexOf(w);
				if (i >= 0) this.waiters.splice(i, 1);
				reject(new Error(`timeout waiting for ${label} (${this.name})`));
			}, timeout);
		});
	}
	action(a) {
		this.ws.send(pretty({ type: 'action', ...a }));
	}
	close() {
		try {
			this.ws.close();
		} catch {
			/* already closed */
		}
	}
}

/**
 * Decide the next action from the acting seat's own projection. Each client can
 * only see its own deck/pack, so the driver must ask the seat that owns the turn.
 */
function nextAction(A, B) {
	const s = A.state;
	if (!s || s.finished) return null;
	const roomFor = (uid) => (uid === A.userId ? A : B);
	if (s.draftMethod === 'winston') {
		const uid = s.participants[s.currentPlayer];
		const room = roomFor(uid);
		return {
			userId: uid,
			room,
			action: { action: room.state.canDecline ? 'decline' : 'pick' }
		};
	}
	if (s.draftMethod === 'rochester') {
		for (let i = 0; i < s.participants.length; i++) {
			if (s.selectedPlayers.includes(i)) continue;
			const uid = s.participants[i];
			const room = roomFor(uid);
			const pack = room.state.rounds[room.state.currentRound]?.[room.state.currentPackIndex[i]];
			if (pack?.length)
				return { userId: uid, room, action: { action: 'pick', cardIndex: pack[0].index } };
		}
		return null;
	}
	if (s.draftMethod === 'grid') {
		const uid = s.participants[s.currentPlayer];
		const room = roomFor(uid);
		for (let r = 0; r < s.grid.length; r++)
			if (s.grid[r].some(Boolean))
				return {
					userId: uid,
					room,
					action: { action: 'grid-select', selectionType: 'row', index: r }
				};
		for (let c = 0; c < s.grid.length; c++)
			if (s.grid.some((row) => row[c]))
				return {
					userId: uid,
					room,
					action: { action: 'grid-select', selectionType: 'column', index: c }
				};
		return null;
	}
	return null;
}

/** Public fields only: private decks, piles, packs and decline availability are per viewer. */
function publicState(s) {
	const copy = { ...s, roundCount: s.rounds?.length ?? 0 };
	for (const key of ['deck', 'piles', 'rounds', 'draftedDecks', 'canDecline']) delete copy[key];
	return copy;
}

function assertConverged(A, B, where) {
	assert(A.state && B.state, `${where}: both clients have state`);
	assert.deepEqual(publicState(A.state), publicState(B.state), `${where}: public states identical`);
	for (const room of [A, B]) {
		const visible =
			room.state.finished && room.state.showAllDecks ? room.state.participants.length : 1;
		assert(
			room.state.draftedDecks.filter((deck) => deck.length > 0).length <= visible,
			`${where}: ${room.name} sees only public or own decks`
		);
	}
}

/** A roster/presence frame must carry `{ id, name }` for the lobby, sourced from the D1 user table. */
function assertFrameHasNames(users, label) {
	assert(users.length > 0, `${label}: frame is non-empty`);
	for (const u of users)
		assert(
			typeof u.id === 'string' &&
				u.id.length > 0 &&
				typeof u.name === 'string' &&
				u.name.length > 0,
			`${label}: entry is { id, name } (got ${pretty(u)})`
		);
}

/**
 * The `names` frame must carry a real name for **every stored participant** —
 * including a participant who is not currently connected. That is what stops a
 * live account rendering as an id fragment when you revisit a finished draft.
 */
function assertNamesCoverParticipants(room, participants, label) {
	for (const id of participants)
		assert(
			typeof room.namesById[id] === 'string' && room.namesById[id].length > 0,
			`${label}: names frame has a name for ${id} (got ${pretty(room.namesById[id])})`
		);
}

async function runDraft(method) {
	const u1 = await signIn();
	const u2 = await signIn();
	const c1 = u1.cookie;
	const c2 = u2.cookie;

	const id = await createDraft(method, c1, [u1.id, u2.id]);
	const [t1, t2] = await Promise.all([getTicket(id, c1), getTicket(id, c2)]);

	const A = new Room(`A:${method}`);
	const B = new Room(`B:${method}`);
	A.userId = u1.id;
	B.userId = u2.id;
	await A.open(id, t1);
	await B.open(id, t2);
	await Promise.all([
		A.waitFor((r) => r.roster.length === 2, 'roster=2 A'),
		B.waitFor((r) => r.roster.length === 2, 'roster=2 B')
	]);
	assertFrameHasNames(A.roster, `${method} roster A`);
	assertFrameHasNames(B.roster, `${method} roster B`);

	await startDraft(id, c1);
	await Promise.all([
		A.waitFor((r) => r.state?.started, 'started A'),
		B.waitFor((r) => r.state?.started, 'started B')
	]);
	assertConverged(A, B, `${method} after start`);
	await A.waitFor(
		(r) => r.state?.participants?.every((pid) => r.namesById[pid]),
		`${method} names cover participants A`
	);
	assertNamesCoverParticipants(A, A.state.participants, `${method} names A`);

	let actions = 0;
	let illegalChecked = false;
	while (!A.state.finished && actions < 300) {
		assertConverged(A, B, `${method} before action ${actions}`);
		const step = nextAction(A, B);
		assert(step, `${method}: an action is always available mid-draft`);
		const actor = step.room;

		const vA = A.states;
		const vB = B.states;
		const before = pretty(A.state);
		actor.action(step.action);
		await Promise.all([
			A.waitFor((r) => r.states > vA, `${method} state after action ${actions} A`),
			B.waitFor((r) => r.states > vB, `${method} state after action ${actions} B`)
		]);
		assertConverged(A, B, `${method} after action ${actions}`);
		assert.notEqual(pretty(A.state), before, `${method}: action ${actions} changed the state`);
		actions += 1;

		// Illegal action (once, mid-draft): a pick from the wrong player must be
		// rejected without mutating either client's state.
		if (!illegalChecked && !A.state.finished) {
			illegalChecked = true;
			await assertIllegalRejected(`${method} illegal`, A, B, selectWrongActor(A.state), u1.id);
		}
	}

	assert(A.state.finished, `${method}: draft finished (after ${actions} actions)`);
	assertConverged(A, B, `${method} final`);
	await Promise.all([
		A.waitFor(
			(r) => r.events.some((e) => e.event === 'draft-finished'),
			`${method} draft-finished A`
		),
		B.waitFor(
			(r) => r.events.some((e) => e.event === 'draft-finished'),
			`${method} draft-finished B`
		)
	]);
	assert.equal(
		A.events.filter((e) => e.event === 'draft-finished').length,
		B.events.filter((e) => e.event === 'draft-finished').length,
		`${method}: both saw draft-finished`
	);

	const { res: persistedRes, body: persisted } = await http(`/api/drafts/${id}`, {
		cookie: c1
	});
	assert.equal(persistedRes.status, 200, `${method}: persisted draft read -> 200`);
	assert.equal(persisted.draft.status, 'finished', `${method}: D1 status is finished`);
	assert(
		d1Json(`select finished_at from drafts where id = '${id}'`)[0]?.finished_at > 0,
		`${method}: finished_at persisted`
	);
	assert.deepEqual(
		[...(persisted.draft.participants ?? [])].sort(),
		[...A.state.participants].sort(),
		`${method}: D1 participants match the engine`
	);
	// Winston consumes the whole 24-card pool (12 each), Rochester stops at its
	// 10-card target, and 3×3 Grid overshoots the 8-card target to 9.
	const deckLength = method === 'rochester' ? 10 : method === 'winston' ? 12 : 9;
	const seenDecks = A.state.draftedDecks.filter((deck) => deck.length > 0);
	if (A.state.showAllDecks) {
		assert.deepEqual(
			A.state.draftedDecks.map((deck) => deck.length),
			[deckLength, deckLength],
			`${method}: final decks are ${deckLength} cards each`
		);
	} else {
		assert.equal(seenDecks.length, 1, `${method}: A sees exactly its own final deck`);
		assert.equal(
			B.state.draftedDecks.filter((deck) => deck.length > 0).length,
			1,
			`${method}: B sees exactly its own final deck`
		);
		const ownB = B.state.draftedDecks.find((deck) => deck.length > 0)?.length ?? 0;
		if (method === 'winston') {
			assert.equal(seenDecks[0].length + ownB, 24, 'winston: decks partition the pool');
		} else {
			assert.equal(seenDecks[0].length, deckLength, `${method}: own deck has ${deckLength} cards`);
			assert.equal(ownB, deckLength, `${method}: other own deck has ${deckLength} cards`);
		}
	}

	const errorsBefore = A.errors.length;
	const statesBeforeA = A.states;
	const statesBeforeB = B.states;
	const stateBefore = pretty(A.state);
	A.action({ action: 'pick' });
	await A.waitFor((r) => r.errors.length > errorsBefore, `${method} post-finish action rejected`);
	assert.equal(
		pretty(A.state),
		stateBefore,
		`${method}: post-finish action leaves state unchanged`
	);
	assert.equal(A.states, statesBeforeA, `${method}: post-finish action broadcasts no state A`);
	assert.equal(B.states, statesBeforeB, `${method}: post-finish action broadcasts no state B`);

	A.close();
	B.close();
	console.log(
		`PASS  ${method}: 2 users, ${actions} actions, converged throughout + illegal action rejected`
	);
	return { u1, u2, c1, c2 };
}

/** Send a wrong action from `actor`; assert it errors and neither state nor version moves. */
async function assertIllegalRejected(label, A, B, wrong, u1id) {
	if (!wrong) return;
	const actor = wrong.userId === u1id ? A : B;
	const vA = A.states;
	const vB = B.states;
	const snapshot = pretty(A.state);
	const errorsBefore = actor.errors.length;
	actor.action({ action: 'pick' });
	await actor.waitFor((r) => r.errors.length > errorsBefore, `${label} rejected`);
	assertConverged(A, B, `${label} did not mutate`);
	assert.equal(pretty(A.state), snapshot, `${label}: state unchanged`);
	assert.equal(A.states, vA, `${label}: no state broadcast A`);
	assert.equal(B.states, vB, `${label}: no state broadcast B`);
}

function selectWrongActor(s) {
	if (!s || s.finished) return null;
	if (s.draftMethod === 'rochester') {
		const picked = s.selectedPlayers[0];
		if (picked === undefined) return null;
		return { userId: s.participants[picked] };
	}
	return { userId: s.participants[(s.currentPlayer + 1) % s.participants.length] };
}

// Mid-draft reconnect: drop one client, reconnect, assert it resyncs to the
// exact live state, then finish the draft.
async function runReconnect() {
	const method = 'winston';
	const u1 = await signIn();
	const u2 = await signIn();
	const c1 = u1.cookie;
	const c2 = u2.cookie;
	const id = await createDraft(method, c1, [u1.id, u2.id]);

	const A = new Room('A:reconnect');
	let B = new Room('B:reconnect');
	A.userId = u1.id;
	B.userId = u2.id;
	await A.open(id, await getTicket(id, c1));
	await B.open(id, await getTicket(id, c2));
	await Promise.all([
		A.waitFor((r) => r.roster.length === 2, 'reconnect roster'),
		B.waitFor((r) => r.roster.length === 2, 'reconnect roster')
	]);
	assertFrameHasNames(A.roster, 'reconnect roster A');
	assertFrameHasNames(B.roster, 'reconnect roster B');
	await startDraft(id, c1);
	await Promise.all([
		A.waitFor((r) => r.state?.started, 'reconnect started A'),
		B.waitFor((r) => r.state?.started, 'reconnect started B')
	]);
	await A.waitFor(
		(r) => r.state?.participants?.every((pid) => r.namesById[pid]),
		'reconnect names cover participants'
	);

	// Advance a couple of actions with both connected.
	for (let i = 0; i < 2 && !A.state.finished; i++) {
		const step = nextAction(A, B);
		const actor = step.room;
		const vA = A.states;
		const vB = B.states;
		actor.action(step.action);
		await Promise.all([
			A.waitFor((r) => r.states > vA, 'reconnect act A'),
			B.waitFor((r) => r.states > vB, 'reconnect act B')
		]);
		assertConverged(A, B, 'reconnect mid');
	}

	// Drop B, reconnect as a brand-new socket.
	const snapshotBefore = pretty(B.state);
	B.close();
	await A.waitFor((r) => r.presence.length === 1, 'presence down to 1');
	// The dropped seat is still a stored participant: the names frame (not presence)
	// must keep naming it — the whole point of the fix.
	assertNamesCoverParticipants(A, A.state.participants, 'reconnect names while B disconnected');
	B = new Room('B2:reconnect');
	B.userId = u2.id;
	await B.open(id, await getTicket(id, c2));
	await B.waitFor((r) => r.state?.started, 'reconnect resynced state');
	assert.equal(
		pretty(B.state),
		snapshotBefore,
		'reconnected client resynced to the exact live state'
	);
	assertConverged(A, B, 'reconnect after resync');
	await Promise.all([
		A.waitFor((r) => r.presence.length === 2, 'presence back to 2'),
		B.waitFor((r) => r.presence.length === 2, 'presence back to 2')
	]);

	// Finish the draft with the reconnected client.
	let actions = 0;
	while (!A.state.finished && actions < 300) {
		const step = nextAction(A, B);
		const actor = step.room;
		const vA = A.states;
		const vB = B.states;
		actor.action(step.action);
		await Promise.all([
			A.waitFor((r) => r.states > vA, 'reconnect finish A'),
			B.waitFor((r) => r.states > vB, 'reconnect finish B')
		]);
		assertConverged(A, B, 'reconnect finish converge');
		actions += 1;
	}
	assert(A.state.finished, 'reconnect: draft finished');
	assertConverged(A, B, 'reconnect final');
	A.close();
	B.close();
	console.log(
		`PASS  reconnect: dropped + resynced exactly, draft finished (${actions} further actions)`
	);
}

// Grid regression, live: an indivisible pool (24 cards / 2 players / target 13)
// used to livelock the DO — 2·13 > 24, so the players end uneven (14 and 10)
// with grid + deck empty and never both reach target. A 5×5 grid holds all 24
// cards up front, so the deck is dry from the start.
async function runGridIndivisible() {
	const u1 = await signIn();
	const u2 = await signIn();
	const { res, body } = await http('/api/drafts', {
		method: 'POST',
		cookie: u1.cookie,
		body: pretty({
			draft: {
				draft_method: 'grid',
				pool_size: 24,
				number_of_players: 2,
				number_of_piles: 5,
				pack_size: 3,
				drafted_deck_size: 13
			},
			cubes: Array.from({ length: 24 }, (_, index) => ({ card_id: CARD_ID, index }))
		})
	});
	assert.equal(res.status, 201, `indivisible grid create -> 201 (got ${res.status})`);
	const id = body.id;

	const A = new Room('A:grid-indivisible');
	const B = new Room('B:grid-indivisible');
	A.userId = u1.id;
	B.userId = u2.id;
	await A.open(id, await getTicket(id, u1.cookie));
	await B.open(id, await getTicket(id, u2.cookie));
	await Promise.all([
		A.waitFor((r) => r.roster.length === 2, 'indivisible roster=2 A'),
		B.waitFor((r) => r.roster.length === 2, 'indivisible roster=2 B')
	]);
	await startDraft(id, u1.cookie);
	await Promise.all([
		A.waitFor((r) => r.state?.started, 'indivisible started A'),
		B.waitFor((r) => r.state?.started, 'indivisible started B')
	]);

	let actions = 0;
	while (!A.state.finished && actions < 50) {
		const step = nextAction(A, B);
		assert(step, 'indivisible grid: an action is always available');
		const actor = step.room;
		const vA = A.states;
		const vB = B.states;
		actor.action(step.action);
		await Promise.all([
			A.waitFor((r) => r.states > vA, 'indivisible action A'),
			B.waitFor((r) => r.states > vB, 'indivisible action B')
		]);
		assertConverged(A, B, 'indivisible converge');
		actions += 1;
	}
	assert(A.state.finished, 'indivisible grid: draft finished');
	const ownDecks = [
		...A.state.draftedDecks.filter((deck) => deck.length > 0),
		...B.state.draftedDecks.filter((deck) => deck.length > 0)
	]
		.map((deck) => deck.length)
		.sort((a, b) => a - b);
	assert.deepEqual(ownDecks, [10, 14], 'indivisible grid: uneven decks 14 + 10');
	A.close();
	B.close();
	console.log(`PASS  grid indivisible pool (24 cards, target 13): finished, decks 14 + 10`);
}

// Waiting-room admission: a `number_of_players: 2` draft admits two distinct
// users, refuses a third, and lets a seat-holder reconnect without consuming a
// third seat. After start, a signed-in non-participant may connect read-only but
// cannot act.
async function runAdmission() {
	const u1 = await signIn();
	const u2 = await signIn();
	const u3 = await signIn();
	const id = await createDraft('winston', u1.cookie, [u1.id, u2.id]);

	const A = new Room('A:admission');
	await A.open(id, await getTicket(id, u1.cookie));
	await A.waitFor((r) => r.roster.length === 1, 'admission roster=1 A');
	assertFrameHasNames(A.roster, 'admission roster=1 A');

	// Mint a ticket for the third user while a seat is still free; the DO must
	// still refuse the upgrade once the room has filled (it is authoritative).
	const tC = await getTicket(id, u3.cookie);

	const B = new Room('B:admission');
	await B.open(id, await getTicket(id, u2.cookie));
	await Promise.all([
		A.waitFor((r) => r.roster.length === 2, 'admission roster=2 A'),
		B.waitFor((r) => r.roster.length === 2, 'admission roster=2 B')
	]);
	assertFrameHasNames(A.roster, 'admission roster=2 A');
	assertFrameHasNames(B.roster, 'admission roster=2 B');

	const C = new Room('C:admission');
	await assert.rejects(
		() => C.open(id, tC),
		/socket error before open/,
		'DO refuses the upgrade when full'
	);

	// A fresh ticket is now refused before it is even issued (best-effort mirror).
	const { res: fullRes, body: fullBody } = await http(`/api/drafts/${id}/connect`, {
		cookie: u3.cookie
	});
	assert.equal(fullRes.status, 403, `third user connect -> 403 full (got ${fullRes.status})`);
	assert.equal(fullBody?.error, 'Draft room is full', 'third user gets the full message');
	assert.equal(A.roster.length, 2, 'refused third user did not connect');

	// A second socket for an already-seated user: allowed, no extra seat.
	const A2 = new Room('A2:admission');
	await A2.open(id, await getTicket(id, u1.cookie));
	await A2.waitFor((r) => r.roster.length === 2, 'admission duplicate socket roster=2');
	assert.equal(A.roster.length, 2, 'reconnecting seat-holder does not consume a third seat');
	A2.close();

	// Start the draft; the waiting-room capacity rule no longer applies.
	await startDraft(id, u1.cookie);
	await Promise.all([
		A.waitFor((r) => r.state?.started, 'admission started A'),
		B.waitFor((r) => r.state?.started, 'admission started B')
	]);

	// After start: a signed-in non-participant may connect read-only (spectator).
	const { res: afterStart, body: afterBody } = await http(`/api/drafts/${id}/connect`, {
		cookie: u3.cookie
	});
	assert.equal(
		afterStart.status,
		200,
		`non-participant connect after start -> 200 (got ${afterStart.status})`
	);
	assert(afterBody?.ticket, 'spectator is issued a ticket');

	const C2 = new Room('C2:spectator');
	await C2.open(id, afterBody.ticket);
	await C2.waitFor((r) => r.state?.started, 'spectator sees started state');
	assertConverged(A, C2, 'spectator sees the live state');
	assertFrameHasNames(C2.presence, 'spectator presence');

	// A spectator cannot act: the engine's participant check rejects the write,
	// and neither state nor version moves.
	const spectatorErrorsBefore = C2.errors.length;
	const spectatorSnapshot = pretty(A.state);
	const vA = A.states;
	C2.action({ action: 'pick' });
	await C2.waitFor((r) => r.errors.length > spectatorErrorsBefore, 'spectator action rejected');
	assert.match(C2.errors.at(-1).message, /Not a participant/, 'spectator gets participant error');
	assert.equal(pretty(A.state), spectatorSnapshot, 'spectator action did not mutate state');
	assert.equal(A.states, vA, 'spectator action broadcast no state');
	assertConverged(A, C2, 'spectator action left both states identical');

	// A participant action still succeeds — whoever holds the current turn.
	const actorId = A.state.participants[A.state.currentPlayer];
	const actor = actorId === u1.id ? A : B;
	const vA2 = A.states;
	const vB2 = B.states;
	const vSpectator = C2.states;
	actor.action({ action: 'pick' });
	await Promise.all([
		A.waitFor((r) => r.states > vA2, 'participant action applied (A)'),
		B.waitFor((r) => r.states > vB2, 'participant action applied (B)'),
		C2.waitFor((r) => r.states > vSpectator, 'participant action applied (spectator)')
	]);
	assertConverged(A, B, 'participants converged after action');
	assertConverged(A, C2, 'spectator converged after a participant action');
	C2.close();

	const B2 = new Room('B2:admission');
	await B2.open(id, await getTicket(id, u2.cookie));
	await B2.waitFor((r) => r.state?.started, 'participant reconnect resynced');
	assertConverged(B, B2, 'participant reconnect after start');
	B2.close();

	A.close();
	B.close();
	console.log(
		'PASS  admission: waiting-room capacity, spectator read-only (action rejected), participant reconnect'
	);
}

/** Drive a two-client draft to `finished`; returns the action count. */
async function playOut(A, B, leftId, label, maxActions = 100) {
	A.userId ||= leftId;
	B.userId ||= A.state.participants.find((id) => id !== leftId) ?? '';
	let actions = 0;
	while (!A.state.finished && actions < maxActions) {
		assertConverged(A, B, `${label} before action ${actions}`);
		const step = nextAction(A, B);
		assert(step, `${label}: an action is always available`);
		const actor = step.room;
		const vA = A.states;
		const vB = B.states;
		actor.action(step.action);
		await Promise.all([
			A.waitFor((r) => r.states > vA, `${label} action ${actions} A`),
			B.waitFor((r) => r.states > vB, `${label} action ${actions} B`)
		]);
		assertConverged(A, B, `${label} after action ${actions}`);
		actions += 1;
	}
	assert(A.state.finished, `${label}: finished after ${actions} actions`);
	return actions;
}

/** Start auth/repeat guards, then start a capacity-3 room with only two seats live. */
async function runStartGuards() {
	const u1 = await signIn();
	const u2 = await signIn();
	const id = await createRawDraft(
		{
			draft_method: 'winston',
			pool_size: 24,
			number_of_players: 2,
			number_of_piles: 3,
			pack_size: 3
		},
		cubes24(),
		u1.cookie
	);

	const noncreator = await http(`/api/drafts/${id}/start`, {
		method: 'POST',
		cookie: u2.cookie,
		body: '{}'
	});
	assert.equal(
		noncreator.res.status,
		403,
		`noncreator start -> 403 (got ${noncreator.res.status})`
	);
	assert.equal(
		(await http(`/api/drafts/${id}`, { cookie: u1.cookie })).body.draft.status,
		'waiting',
		'refused start leaves the draft waiting'
	);

	const A = new Room('A:start-guards');
	const B = new Room('B:start-guards');
	await A.open(id, await getTicket(id, u1.cookie));
	await B.open(id, await getTicket(id, u2.cookie));
	await Promise.all([
		A.waitFor((r) => r.roster.length === 2, 'start-guards roster=2 A'),
		B.waitFor((r) => r.roster.length === 2, 'start-guards roster=2 B')
	]);
	await startDraft(id, u1.cookie);
	await Promise.all([
		A.waitFor((r) => r.state?.started, 'start-guards started A'),
		B.waitFor((r) => r.state?.started, 'start-guards started B')
	]);
	const statesBefore = A.states;
	const stateBefore = pretty(A.state);
	const repeat = await http(`/api/drafts/${id}/start`, {
		method: 'POST',
		cookie: u1.cookie,
		body: '{}'
	});
	assert.equal(repeat.res.status, 409, `repeated start -> 409 (got ${repeat.res.status})`);
	assert.equal(A.states, statesBefore, 'repeated start broadcasts no state');
	assert.equal(pretty(A.state), stateBefore, 'repeated start leaves the engine unchanged');
	A.close();
	B.close();

	// Capacity 3, but only two seats connected: start persists the union of the
	// stored creator and live presence, so the engine runs with exactly two.
	const earlyId = await createRawDraft(
		{
			draft_method: 'winston',
			pool_size: 24,
			number_of_players: 3,
			number_of_piles: 3,
			pack_size: 3
		},
		cubes24(),
		u1.cookie
	);
	const E1 = new Room('E1:early-start');
	const E2 = new Room('E2:early-start');
	await E1.open(earlyId, await getTicket(earlyId, u1.cookie));
	await E2.open(earlyId, await getTicket(earlyId, u2.cookie));
	await Promise.all([
		E1.waitFor((r) => r.roster.length === 2, 'early-start roster=2 E1'),
		E2.waitFor((r) => r.roster.length === 2, 'early-start roster=2 E2')
	]);
	await startDraft(earlyId, u1.cookie);
	await Promise.all([
		E1.waitFor((r) => r.state?.started, 'early-start started E1'),
		E2.waitFor((r) => r.state?.started, 'early-start started E2')
	]);
	const actions = await playOut(E1, E2, u1.id, 'early-start');
	assert.equal(E1.state.participants.length, 2, 'early start keeps exactly the live seats');
	const earlyGot = await http(`/api/drafts/${earlyId}`, { cookie: u1.cookie });
	assert.equal(earlyGot.body.draft.status, 'finished', 'early-started draft finishes');
	E1.close();
	E2.close();
	console.log(
		`PASS  start guards: noncreator 403, repeat 409, capacity-3 started with 2 seats (${actions} actions)`
	);
}

/** One sourced winston draft with two permanent accounts records exactly one launch. */
async function runLaunchDraft() {
	const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const u1 = await signUpPermanent(`launch-${stamp}@e2e.test`);
	const u2 = await signUpPermanent(`launch2-${stamp}@e2e.test`);
	const published = await http('/api/cubes', {
		method: 'POST',
		cookie: u1.cookie,
		body: pretty({
			name: `Live Launch ${stamp}`,
			visibility: 'public',
			allowDuplicate: true,
			cards: [{ card_id: CARD_ID, index: 0 }]
		})
	});
	assert.equal(
		published.res.status,
		201,
		`publish launch cube -> 201 (got ${published.res.status})`
	);
	const cubeId = published.body.id;
	const id = await createRawDraft(
		{
			draft_method: 'winston',
			pool_size: 24,
			number_of_players: 2,
			number_of_piles: 3,
			pack_size: 3,
			source_cube_id: cubeId
		},
		cubes24(),
		u1.cookie
	);

	const A = new Room('A:launch');
	const B = new Room('B:launch');
	await A.open(id, await getTicket(id, u1.cookie));
	await B.open(id, await getTicket(id, u2.cookie));
	await Promise.all([
		A.waitFor((r) => r.roster.length === 2, 'launch roster=2 A'),
		B.waitFor((r) => r.roster.length === 2, 'launch roster=2 B')
	]);
	await startDraft(id, u1.cookie);
	await Promise.all([
		A.waitFor((r) => r.state?.started, 'launch started A'),
		B.waitFor((r) => r.state?.started, 'launch started B')
	]);
	const actions = await playOut(A, B, u1.id, 'launch');
	assert.equal(
		(await http(`/api/drafts/${id}`, { cookie: u1.cookie })).body.draft.status,
		'finished',
		'launch draft persisted as finished'
	);
	const launchCount = () =>
		d1Json(
			`select count(*) as n from cube_launches where cube_id = '${cubeId}' and user_id = '${u1.id}'`
		)[0].n;
	assert.equal(launchCount(), 1, 'finished sourced draft recorded exactly one launch');

	const C = new Room('C:launch-reconnect');
	await C.open(id, await getTicket(id, u1.cookie));
	await C.waitFor((r) => r.state?.finished, 'launch reconnect sees finished');
	C.close();
	assert.equal(launchCount(), 1, 'reconnect did not record a second launch');
	A.close();
	B.close();
	console.log(
		`PASS  launch-on-finish: sourced winston (${actions} actions) -> one launch, reconnect no-op`
	);
}

// >500-card create smoke: exercises the chunked client card fetch path's server
// side and the batched D1 writes. 600 cubes span 30 inserts (CUBE_BATCH 20)
// grouped into `db.batch` round-trips, well past the single-statement limits.
async function runLargeCubeSmoke() {
	const u1 = await signIn();
	const N = 600;
	const { res, body } = await http('/api/drafts', {
		method: 'POST',
		cookie: u1.cookie,
		body: pretty({
			draft: {
				draft_method: 'winston',
				pool_size: N,
				number_of_players: 2,
				number_of_piles: 3,
				pack_size: 15,
				drafted_deck_size: N / 2
			},
			cubes: Array.from({ length: N }, (_, index) => ({ card_id: CARD_ID, index }))
		})
	});
	assert.equal(res.status, 201, `large cube create -> 201 (got ${res.status})`);
	assert(body?.id, 'large cube create returns an id');
	const { res: getRes, body: got } = await http(`/api/drafts/${body.id}`, { cookie: u1.cookie });
	assert.equal(getRes.status, 200, `large cube get -> 200 (got ${getRes.status})`);
	assert.equal(got?.cubes?.length, N, `large cube read back has all ${N} cubes`);
	console.log(`PASS  large cube: ${N}-cube draft created (batched writes) + read back`);
}

// ───────────────────────────── server lifecycle ────────────────────────────

function seedLocalDb() {
	const migrations = spawnSync(
		'pnpm',
		[
			'exec',
			'wrangler',
			'd1',
			'migrations',
			'apply',
			'ygo-draft',
			'--local',
			'--force',
			...persistArgs
		],
		{ stdio: 'inherit' }
	);
	if (migrations.status !== 0) throw new Error('Failed to apply local D1 migrations');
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
	const file = join(tmpdir(), `ygo-seed-${process.pid}.sql`);
	writeFileSync(file, sql);
	const seed = spawnSync(
		'pnpm',
		['exec', 'wrangler', 'd1', 'execute', 'ygo-draft', '--local', '--file', file, ...persistArgs],
		{ stdio: 'inherit' }
	);
	if (seed.status !== 0) throw new Error('Failed to seed local D1');
}

// A run killed at the shell level leaves its detached `wrangler dev` holding the
// port. The readiness poll would then "find" that stale server and drive the
// suites against the wrong build/D1 state, which looks like a hang. Clear it first.
function killPort(port) {
	const out = spawnSync('bash', ['-c', `lsof -ti:${port} 2>/dev/null || true`], {
		encoding: 'utf8'
	}).stdout.trim();
	for (const pid of out.split(/\s+/).filter(Boolean)) {
		const n = Number(pid);
		if (!Number.isFinite(n) || n === process.pid) continue;
		try {
			process.kill(n, 'SIGKILL');
			console.log(`  (cleared stale listener on ${port}: pid ${n})`);
		} catch {
			/* already gone */
		}
	}
}

async function startServer() {
	if (process.env.BASE_URL) {
		if (process.env.LOCAL_D1 === '1') {
			console.log(`Seeding local D1 for ${BASE} ...`);
			seedLocalDb();
		}
		console.log(`Using existing server at ${BASE}`);
		return;
	}
	if (!existsSync('.svelte-kit/cloudflare/_worker.js')) throw new Error('Build first: pnpm build');
	killPort(PORT);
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
			// better-auth's baseURL must match the request origin or svelteKitHandler
			// drops requests; override .dev.vars' 4173 to the test port.
			'--var',
			`BETTER_AUTH_URL:http://localhost:${PORT}`
		],
		{ stdio: 'ignore', detached: true }
	);
	for (let i = 0; i < 60; i++) {
		try {
			// Poll a Worker-handled route, not `/` (assets can serve before the worker boots).
			const res = await fetch(`${BASE}/api/cards?ids=`);
			// Require the WORKER response, not the SPA fallback (which also 200s HTML).
			if (
				res.status === 200 &&
				(res.headers.get('content-type') || '').includes('application/json')
			)
				return;
		} catch {
			/* not up yet */
		}
		await sleep(500);
	}
	throw new Error(`wrangler dev did not become ready on ${BASE} within 30s`);
}

function stopServer() {
	if (!server) return;
	try {
		process.kill(-server.pid, 'SIGTERM'); // kill the detached process group
	} catch {
		/* already gone */
	}
	// Belt and braces: the group kill can miss if the group was re-parented.
	killPort(PORT);
}

// A killed run must not orphan the detached `wrangler dev` group.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
	process.on(signal, () => {
		stopServer();
		process.exit(130);
	});
}

async function step(label, fn) {
	const t = Date.now();
	await fn();
	console.log(`   [${((Date.now() - t) / 1000).toFixed(1)}s] ${label}`);
}

async function main() {
	await step('engine rules', () => testEngine());
	await step('payload probe', () => measurePayload());
	await step('start server', () => startServer());
	await step('large-cube smoke', () => runLargeCubeSmoke());
	for (const method of ['winston', 'rochester', 'grid']) {
		await step(`draft: ${method}`, () => runDraft(method));
	}
	await step('grid indivisible', () => runGridIndivisible());
	await step('reconnect', () => runReconnect());
	await step('admission', () => runAdmission());
	await step('start guards', () => runStartGuards());
	await step('launch on finish', () => runLaunchDraft());
	console.log('\nALL PASS');
}

try {
	await main();
	stopServer();
	// Node keeps fetch keep-alive sockets open; exit explicitly once done.
	process.exit(0);
} catch (err) {
	console.error('\nFAIL:', err?.stack ?? err);
	stopServer();
	process.exit(1);
}
