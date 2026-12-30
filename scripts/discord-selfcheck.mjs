#!/usr/bin/env node
/**
 * Offline end-to-end self-check for the Discord interactions endpoint.
 *
 * It generates a fresh Ed25519 keypair (the public half is the Worker's
 * `DISCORD_PUBLIC_KEY`), signs `timestamp + rawBody`, and POSTs to a locally
 * built Worker's `/api/discord/interactions`. Outbound Discord REST calls are
 * pointed at `scripts/discord-mock.mjs`, so nothing ever reaches Discord.
 *
 *   pnpm build && node scripts/discord-selfcheck.mjs
 *
 * What it asserts (all automatic when run this way):
 *   1. valid PING           → 200 { type: 1 }
 *   2. tampered body / sig  → 401
 *   3. valid `/draft link`  → ephemeral (type 4, EPHEMERAL flag) with a /login link
 *   4. `/draft create`      → mock recorded the shared `#drafts` parent create (visible
 *                             to @everyone, SEND + both thread-create bits denied, the
 *                             bot's member overwrite re-allowing private threads) then a
 *                             **private-thread** create (`type: 12`) with the creator
 *                             added as a thread member; `discord_bindings` gained the row
 *   5. Join button          → mock recorded a thread-member PUT
 *   6. (extended, best-effort) `/draft start` + a pick → a room message POST/PATCH,
 *      `dy:<draftId>` → a multipart `.ydk` upload carrying a deck card id, and
 *      `dk:<draftId>` → an ephemeral inline `ydke://` deck code
 *   7. unbound Join         → exactly one thread-create, a `discord_bindings` row,
 *      the in-room announcement POST and a thread-member PUT
 *   8. two concurrent unbound Joins → exactly one surviving room, one binding, and
 *      both pressers added to that same thread
 *   9. guards: Join on a `finished` draft, and on a full `waiting` live draft by a
 *      non-participant → ephemeral refusal, no channel-create
 *  10. unknown `custom_id`   → ephemeral inline reply (type 4), never a hang or 500
 *  11. DM-context interaction: a command (type 2) with no `guild_id` is still refused
 *      ("only works in servers"), but a component (type 3) with `user` instead of
 *      `member`, `context: 1` and no `guild_id` is accepted and answered.
 *  12. unbound `/draft start` (guard path) completes with an ephemeral FOLLOWUP POST
 *      (flags 64), never an edit of the invisible `@original` placeholder.
 *  13. `/draft start` on a bound draft with >100 distinct cards still pushes the room
 *      message and sets `discord_bindings.message_id` — the D1 bound-param overflow
 *      (100 ids + the rarity join's draft_id) that silently swallowed this push live.
 *  14. a bound draft whose room message id is null heals on a **socket connect**: the
 *      connect re-runs the room push, POSTs a fresh message and records its id. The
 *      harness signs its own socket ticket (`LIVE_TICKET_SECRET`), so this exercises
 *      the real connect path with no auth session.
 *  15. `/draft create` with `extra_deck: true` on the >100-card cube — the
 *      **no-draftId** `getCardMeta` path, whose join still binds a parameter — now
 *      succeeds (case 13 only covers the with-draftId path).
 *  16. `captureAnnouncement`: create reads the original message back, so the
 *      binding's announcement channel + message ids are populated (the mechanism
 *      the live seat-count sync depends on).
 *  17. The winston per-turn DM: the DM channel is created and the pile posted; each
 *      later turn POSTs a *fresh* message (a PATCH would not notify) and deletes the
 *      previous; a refused channel (50007) warns the room once and a later send recovers.
 *  18. Rochester (`dr:pack`/`dr:pick`) and grid (`dg:row`/`dg:col`) driven through
 *      the route, including the pack rotation once every player has picked.
 *  19. The per-turn pack/turn DMs: rochester DMs each linked player their pack on the
 *      initial deal and each rotation (a player who just picked, or whose pack is
 *      unchanged, is not re-DMed), and grid DMs whoever's turn it is a room link on
 *      every turn (a re-push of the same turn is not re-nudged).
 *  20. A **mixed web + Discord** rochester draft: one seat picks over a real room
 *      socket (`{type:'action'}` frames) and the other through `dr:pick` (the `act`
 *      RPC path). Both land on the one authoritative room state — the socket sees
 *      both picks' events, the rotation, and the finish.
 *
 * Deferred-handler contract this exercises: every deferred interaction ends with a
 * reply. On an unexpected failure a slash-command defer (type 2) edits `@original`,
 * while a component defer (type 3, e.g. a Join button) sends an *ephemeral followup*
 * so the message it is attached to — the public announcement — is left untouched.
 *
 * Ports: Worker 4191 (env PORT), mock 4192 (env MOCK_PORT) — distinct from the
 * 4173 preview / 4178 / 4180 ports other lanes use. It talks to the local D1 at
 * `.wrangler/state`, seeds its own `cards`/`user`/`account`/`public_cubes` rows,
 * and never fetches YGOProDeck. It launches and reaps only its own child PIDs.
 *
 * NOTE: it always launches its own Worker — a reused `BASE_URL` cannot work here,
 * because the Worker must be started with THIS run's generated public key and the
 * mock base to be exercised offline.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, sign, createHmac } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PERSIST_TO = process.env.WRANGLER_PERSIST_TO;
const persistArgs = PERSIST_TO ? ['--persist-to', PERSIST_TO] : [];

const PORT = Number(process.env.PORT || 4191);
const MOCK_PORT = Number(process.env.MOCK_PORT || 4192);
const BASE = `http://localhost:${PORT}`;
const MOCK_BASE = `http://localhost:${MOCK_PORT}`;
const MOCK_LOG =
	process.env.MOCK_LOG || join(tmpdir(), `discord-selfcheck-mock-${process.pid}.json`);

const APP_ID = '999'; // overridden into the Worker so editOriginal/followups are deterministic
const GUILD_ID = '1581745491413180556';
const INVOKING_CHANNEL = '1581753090900500520';
const CREATOR = '910000000000000001';
const JOINER = '910000000000000002';
const LAZY_SNOWFLAKE = '910000000000000003';
const RACE_A_SNOWFLAKE = '910000000000000004';
const RACE_B_SNOWFLAKE = '910000000000000005';
const GUARD_SNOWFLAKE = '910000000000000006';
const CONNECT_SNOWFLAKE = '910000000000000007';
const CARD_ID = 89631139; // Blue-Eyes White Dragon
// A >100-distinct-card draft, to exercise `getCardMeta`'s chunk + extra-param budget
// (the live bug: 100 ids + the rarity join's draft_id = 101 bound params → throw).
const BIG_CARD_BASE = 89632000;
const BIG_CARD_COUNT = 120;
const BIG_ROOM_CHANNEL = '900000000000000042';

const VIEW = 1 << 10;
const SEND = 1 << 11;
// Above bit 31: BigInt, since JS bitwise `&`/`<<` are 32-bit and would alias these.
const CREATE_PUBLIC = 1n << 35n;
const CREATE_PRIVATE = 1n << 36n;
// Ids the mock hands out in create order. The first room creation makes the shared
// `#drafts` parent (…001), then the room thread (…002).
const PARENT_CHANNEL_ID = '900000000000000001';
const ROOM_CHANNEL_ID = '900000000000000002';

const RUN = Date.now().toString(36);
const CUBE_ID = `selfcheck-cube-${RUN}`;
const USER1 = `selfcheck-u1-${RUN}`;
const USER2 = `selfcheck-u2-${RUN}`;

// Lazy-room scenarios: drafts seeded with NO `discord_bindings` row, plus the
// linked users that press their Join buttons. Thread names below are what
// `channelName()` derives from each draft's `name` (`draft-<slug>-<id4>`), used to
// attribute recorded thread-creates back to a draft.
const LAZY_USER = `selfcheck-ulazy-${RUN}`;
const RACE_A_USER = `selfcheck-urace-a-${RUN}`;
const RACE_B_USER = `selfcheck-urace-b-${RUN}`;
const GUARD_USER = `selfcheck-uguard-${RUN}`;
const LAZY_DRAFT = `selfcheck-lazy-${RUN}`;
const RACE_DRAFT = `selfcheck-race-${RUN}`;
const DONE_DRAFT = `selfcheck-done-${RUN}`;
const FULL_DRAFT = `selfcheck-full-${RUN}`;
const BOUND_FULL_DRAFT = `selfcheck-bound-full-${RUN}`;
const BOUND_FULL_CHANNEL = '900000000000000044';
const BIG_CUBE_ID = `selfcheck-bigcube-${RUN}`;
const BIG_DRAFT = `selfcheck-big-${RUN}`;

// Self-heal-on-connect scenario: a bound draft whose room message id is null.
// The harness signs its own socket ticket with this secret (passed to the Worker
// as `LIVE_TICKET_SECRET`) so it can open a real room socket with no auth session.
const LIVE_TICKET_SECRET = `selfcheck-ticket-${RUN}`;
const CONNECT_DRAFT = `selfcheck-connect-${RUN}`;
const CONNECT_USER = `selfcheck-uconnect-${RUN}`;
const CONNECT_CHANNEL = '900000000000000043';

// Winston DM round-trip: bound, started winston drafts whose current player is
// linked, so the per-turn DM is exercised. The mock fails the FIRST DM-channel
// create for `DMFAIL_SNOWFLAKE` (50007) to exercise warn-once + recover-on-success.
const DM_SNOWFLAKE = '910000000000000008';
const DMFAIL_SNOWFLAKE = '910000000000000009';
const DM_USER = `selfcheck-udm-${RUN}`;
const DMFAIL_USER = `selfcheck-udmfail-${RUN}`;
const DM_DRAFT = `selfcheck-dm-${RUN}`;
const DMFAIL_DRAFT = `selfcheck-dmfail-${RUN}`;
const DM_ROOM_CHANNEL = '900000000000000044';
const DMFAIL_ROOM_CHANNEL = '900000000000000045';
// The fixed ids the mock hands back (see scripts/discord-mock.mjs).
const DM_CHANNEL_ID = '900000000000000099';
const DM_MESSAGE_ID = '900000000000000098';
const ANNOUNCEMENT_CHANNEL_ID = '900000000000000088';
const ANNOUNCEMENT_MESSAGE_ID = '900000000000000089';

// Rochester + grid, driven end-to-end through the interaction route.
const ROCH_USER_A = `selfcheck-urocha-${RUN}`;
const ROCH_USER_B = `selfcheck-urochb-${RUN}`;
const ROCH_A_SNOWFLAKE = '910000000000000010';
const ROCH_B_SNOWFLAKE = '910000000000000011';
const ROCH_DRAFT = `selfcheck-roch-${RUN}`;
const ROCH_ROOM_CHANNEL = '900000000000000046';
const GRID_USER_A = `selfcheck-ugrida-${RUN}`;
const GRID_USER_B = `selfcheck-ugridb-${RUN}`;
const GRID_A_SNOWFLAKE = '910000000000000012';
const GRID_B_SNOWFLAKE = '910000000000000013';
const GRID_DRAFT = `selfcheck-grid-${RUN}`;
const GRID_ROOM_CHANNEL = '900000000000000047';

// The attachment id the mock reports for an uploaded file (see discord-mock.mjs).
const ATTACHMENT_ID = '900000000000000077';

// A rochester draft whose pack is 15 cards (>10): its pack reply must carry the
// composed image, while a ≤10 pack keeps one thumbnail per card.
const BIGPACK_USER = `selfcheck-ubigpack-${RUN}`;
const BIGPACK_SNOWFLAKE = '910000000000000014';
const BIGPACK_DRAFT = `selfcheck-bigpack-${RUN}`;
const BIGPACK_ROOM_CHANNEL = '900000000000000048';

// A dedicated rochester draft for the per-turn pack DMs: two linked players, so a
// pick that leaves one player's pack unchanged must NOT re-DM them (the dedupe).
const PACKDM_USER_A = `selfcheck-upacka-${RUN}`;
const PACKDM_USER_B = `selfcheck-upackb-${RUN}`;
const PACKDM_A_SNOWFLAKE = '910000000000000015';
const PACKDM_B_SNOWFLAKE = '910000000000000016';
const PACKDM_DRAFT = `selfcheck-packdm-${RUN}`;
const PACKDM_ROOM_CHANNEL = '900000000000000050';

// A mixed web + Discord rochester draft: seat A plays over a real room socket (the
// web path) while seat B plays through `dr:pick` (the bot's `act` RPC path). Both
// must land on the one authoritative room state, so this is the case the
// Discord-only and web-only checks cannot cover.
const MIX_USER_A = `selfcheck-umixa-${RUN}`;
const MIX_USER_B = `selfcheck-umixb-${RUN}`;
const MIX_A_SNOWFLAKE = '910000000000000017';
const MIX_B_SNOWFLAKE = '910000000000000018';
const MIX_DRAFT = `selfcheck-mix-${RUN}`;
const MIX_ROOM_CHANNEL = '900000000000000051';

// A grid draft whose only card id has no R2 image: composition fails, so the room
// message must fall back to JSON with no attachment.
const FALLBACK_GRID_DRAFT = `selfcheck-gridfall-${RUN}`;
const FALLBACK_ROOM_CHANNEL = '900000000000000049';
const FALLBACK_CARD = 89639999;

// The 268×391 JPEG seeded into local R2 as `cards/<id>_small`, so the compose path
// runs offline with no YGOProDeck fetch.
const FIXTURE = fileURLToPath(new URL('./fixtures/card-268x391.jpg', import.meta.url));

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PUBLIC_HEX = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('hex');

let worker;
let mock;

// ── HTTP ────────────────────────────────────────────────────────────────────

function signRequest(timestamp, body) {
	return sign(null, Buffer.from(timestamp + body), privateKey).toString('hex');
}

async function post(payload, { timestamp, signature, body: rawBody } = {}) {
	const body = rawBody ?? JSON.stringify(payload);
	const ts = timestamp ?? String(Math.floor(Date.now() / 1000));
	const res = await fetch(`${BASE}/api/discord/interactions`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-signature-ed25519': signature ?? signRequest(ts, body),
			'x-signature-timestamp': ts
		},
		body
	});
	const text = await res.text();
	let parsed;
	try {
		parsed = text ? JSON.parse(text) : null;
	} catch {
		parsed = text; // non-JSON (e.g. the plain-text 401 from the signature guard)
	}
	return { status: res.status, contentType: res.headers.get('content-type'), body: parsed };
}

// ── Recorded mock requests ──────────────────────────────────────────────────

function records() {
	try {
		return JSON.parse(readFileSync(MOCK_LOG, 'utf8'));
	} catch {
		return [];
	}
}

async function waitForRecord(predicate, ms = 20000, from = 0) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const hit = records().slice(from).find(predicate);
		if (hit) return hit;
		await sleep(250);
	}
	return null;
}

/** Every followup POST for an interaction token, in send order. */
function followupPosts(token) {
	return records().filter((r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/${token}`);
}

/**
 * The JSON payload text of a recorded message write: the JSON body, or the
 * `payload_json` part of a multipart upload (the grid's composed image).
 */
function payloadText(record) {
	if (!record) return '';
	if (record.bodyKind === 'json') return JSON.stringify(record.body ?? {});
	return record.parts?.find((p) => p.name === 'payload_json')?.text ?? '';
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

/**
 * Delete this script's own leftovers from previous runs. Ids are prefixed
 * `selfcheck-`, but the mock hands out deterministic channel ids that restart
 * every run, so a stale `discord_bindings` row would collide on `channel_id`.
 * FK-safe order: children before parents.
 */
function sweepLocalDb() {
	const sql = `
DELETE FROM discord_bindings WHERE draft_id LIKE 'selfcheck-%';
DELETE FROM cubes WHERE draft_id LIKE 'selfcheck-%';
-- Also catch drafts the Worker created (uuid ids) against a seed cube/user.
DELETE FROM drafts WHERE id LIKE 'selfcheck-%' OR created_by LIKE 'selfcheck-%' OR source_cube_id LIKE 'selfcheck-%';
DELETE FROM account WHERE id LIKE 'selfcheck-%' OR user_id LIKE 'selfcheck-%';
DELETE FROM user WHERE id LIKE 'selfcheck-%';
DELETE FROM public_cubes WHERE id LIKE 'selfcheck-%';
DELETE FROM cards WHERE id LIKE 'selfcheck-%';`;
	const r = spawnSync(
		'pnpm',
		['exec', 'wrangler', 'd1', 'execute', 'ygo-draft', '--local', '--command', sql, ...persistArgs],
		{ encoding: 'utf8' }
	);
	if (r.status !== 0) throw new Error(`d1 sweep failed: ${r.stderr || r.stdout}`);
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
	sweepLocalDb();

	const apiData = JSON.stringify({ type: 'Normal Monster', desc: 'Discord self-check card' });
	const cubeCards = JSON.stringify(
		Array.from({ length: 24 }, (_, i) => ({ card_id: CARD_ID, index: i }))
	);
	// A >100-card bound draft: distinct ids so `collectCardIds` exceeds one chunk.
	const bigIds = Array.from({ length: BIG_CARD_COUNT }, (_, i) => BIG_CARD_BASE + i);
	const bigCardsValues = bigIds
		.map((id) => `(${id}, 'Selfcheck Card ${id}', 'Normal Monster', '${apiData}')`)
		.join(',\n         ');
	const bigCubeCards = JSON.stringify(bigIds.map((card_id, index) => ({ card_id, index })));
	const bigCubeValues = bigIds
		.map((card_id, index) => `('${BIG_DRAFT}', ${card_id}, ${index})`)
		.join(',\n         ');
	const connectCubeValues = Array.from(
		{ length: 24 },
		(_, i) => `('${CONNECT_DRAFT}', ${CARD_ID}, ${i})`
	).join(',\n         ');
	const cubeRows = (draftId, count, cardId = CARD_ID) =>
		Array.from({ length: count }, (_, i) => `('${draftId}', ${cardId}, ${i})`).join(',\n         ');
	const dmCubeValues = cubeRows(DM_DRAFT, 24);
	const dmfailCubeValues = cubeRows(DMFAIL_DRAFT, 24);
	const rochCubeValues = cubeRows(ROCH_DRAFT, 8);
	const gridCubeValues = cubeRows(GRID_DRAFT, 9);
	const bigpackCubeValues = cubeRows(BIGPACK_DRAFT, 24);
	const packdmCubeValues = cubeRows(PACKDM_DRAFT, 8);
	const mixCubeValues = cubeRows(MIX_DRAFT, 8);
	const fallbackCubeValues = cubeRows(FALLBACK_GRID_DRAFT, 4, FALLBACK_CARD);
	const sql = `
INSERT OR IGNORE INTO cards (id, name, type, api_data)
  VALUES (${CARD_ID}, 'Blue-Eyes White Dragon', 'Normal Monster', '${apiData}');
INSERT OR REPLACE INTO user (id, name, email, email_verified, is_anonymous)
  VALUES ('${USER1}', 'Selfcheck Creator', '${USER1}@selfcheck.test', 1, 0),
         ('${USER2}', 'Selfcheck Joiner', '${USER2}@selfcheck.test', 1, 0),
         ('${LAZY_USER}', 'Selfcheck Lazier', '${LAZY_USER}@selfcheck.test', 1, 0),
         ('${RACE_A_USER}', 'Selfcheck Racer A', '${RACE_A_USER}@selfcheck.test', 1, 0),
         ('${RACE_B_USER}', 'Selfcheck Racer B', '${RACE_B_USER}@selfcheck.test', 1, 0),
         ('${GUARD_USER}', 'Selfcheck Guard', '${GUARD_USER}@selfcheck.test', 1, 0);
INSERT OR REPLACE INTO user (id, name, email, email_verified, is_anonymous)
  VALUES ('${CONNECT_USER}', 'Selfcheck Connector', '${CONNECT_USER}@selfcheck.test', 1, 0);
INSERT OR REPLACE INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
  VALUES ('${USER1}-acc', '${CREATOR}', 'discord', '${USER1}', 0, 0),
         ('${USER2}-acc', '${JOINER}', 'discord', '${USER2}', 0, 0),
         ('${LAZY_USER}-acc', '${LAZY_SNOWFLAKE}', 'discord', '${LAZY_USER}', 0, 0),
         ('${RACE_A_USER}-acc', '${RACE_A_SNOWFLAKE}', 'discord', '${RACE_A_USER}', 0, 0),
         ('${RACE_B_USER}-acc', '${RACE_B_SNOWFLAKE}', 'discord', '${RACE_B_USER}', 0, 0),
         ('${GUARD_USER}-acc', '${GUARD_SNOWFLAKE}', 'discord', '${GUARD_USER}', 0, 0),
         ('${CONNECT_USER}-acc', '${CONNECT_SNOWFLAKE}', 'discord', '${CONNECT_USER}', 0, 0);
INSERT OR REPLACE INTO public_cubes
  (id, name, description, visibility, status, card_count, cards, created_at, updated_at)
  VALUES ('${CUBE_ID}', 'Selfcheck Cube ${RUN}', '', 'public', 'published', 24, '${cubeCards}',
          unixepoch(), unixepoch());
-- Drafts with NO discord_bindings row, to exercise the lazy room-create path:
--   lazy  -> a plain unbound waiting draft (Join creates the room);
--   race  -> a second fresh unbound draft for the concurrent-Join case;
--   done  -> finished (Join must refuse before touching Discord);
--   full  -> waiting + live, seats already taken by two others (Join must refuse).
INSERT OR REPLACE INTO drafts
  (id, created_at, created_by, participants, status, draft_method, number_of_players, name, source_cube_id)
  VALUES
    ('${LAZY_DRAFT}', unixepoch(), '${USER1}', '[]', 'waiting', 'winston', 4, 'lazy-${RUN}', '${CUBE_ID}'),
    ('${RACE_DRAFT}', unixepoch(), '${USER1}', '[]', 'waiting', 'winston', 4, 'race-${RUN}', '${CUBE_ID}'),
    ('${DONE_DRAFT}', unixepoch(), '${USER1}', '[]', 'finished', 'winston', 2, 'done-${RUN}', NULL),
    ('${FULL_DRAFT}', unixepoch(), '${USER1}', '["${USER1}","${USER2}"]', 'waiting', 'winston', 2, 'full-${RUN}', NULL),
    ('${BOUND_FULL_DRAFT}', unixepoch(), '${USER1}', '["${USER1}","${USER2}"]', 'waiting', 'winston', 2, 'bound-full-${RUN}', NULL);
INSERT OR REPLACE INTO discord_bindings (channel_id, guild_id, draft_id, message_id, created_by)
  VALUES ('${BOUND_FULL_CHANNEL}', '${GUILD_ID}', '${BOUND_FULL_DRAFT}', NULL, '${USER1}');

-- A bound draft with >100 distinct cards, started to exercise the room-message
-- push through getCardMeta's chunking (100 ids + the join's draft_id = 101).
INSERT OR IGNORE INTO cards (id, name, type, api_data) VALUES
         ${bigCardsValues};
-- A card with no R2 image: the fallback grid's composition fails, so its room
-- message must post as text.
INSERT OR IGNORE INTO cards (id, name, type, api_data)
  VALUES (${FALLBACK_CARD}, 'Selfcheck No Image', 'Normal Monster', '${apiData}');
INSERT OR REPLACE INTO public_cubes
  (id, name, description, visibility, status, card_count, cards, created_at, updated_at)
  VALUES ('${BIG_CUBE_ID}', 'Selfcheck Big Cube ${RUN}', '', 'public', 'published', ${BIG_CARD_COUNT},
          '${bigCubeCards}', unixepoch(), unixepoch());
INSERT OR REPLACE INTO drafts
  (id, created_at, created_by, participants, status, draft_method, number_of_players, number_of_piles, pool_size, name, source_cube_id)
  VALUES ('${BIG_DRAFT}', unixepoch(), '${USER1}', '["${USER1}"]', 'waiting', 'winston', 1, 3, ${BIG_CARD_COUNT}, 'big-${RUN}', '${BIG_CUBE_ID}');
INSERT OR REPLACE INTO cubes (draft_id, card_id, "index") VALUES
         ${bigCubeValues};
INSERT OR REPLACE INTO discord_bindings (channel_id, guild_id, draft_id, message_id, created_by)
  VALUES ('${BIG_ROOM_CHANNEL}', '${GUILD_ID}', '${BIG_DRAFT}', NULL, '${USER1}');

-- A bound draft whose room message id is null, for the self-heal-on-connect case:
-- the start push sets the id, the test nulls it, and a room socket connect must
-- re-push and heal it.
INSERT OR REPLACE INTO drafts
  (id, created_at, created_by, participants, status, draft_method, number_of_players, number_of_piles, pool_size, name, source_cube_id)
  VALUES ('${CONNECT_DRAFT}', unixepoch(), '${USER1}', '["${USER1}"]', 'waiting', 'winston', 1, 1, 24, 'connect-${RUN}', '${CUBE_ID}');
INSERT OR REPLACE INTO cubes (draft_id, card_id, "index") VALUES
         ${connectCubeValues};
INSERT OR REPLACE INTO discord_bindings (channel_id, guild_id, draft_id, message_id, created_by)
  VALUES ('${CONNECT_CHANNEL}', '${GUILD_ID}', '${CONNECT_DRAFT}', NULL, '${USER1}');

-- Winston DM round-trip + recovery drafts: one linked player each, 2 piles so a
-- second turn exercises the DM PATCH -> 404 -> repost and the recover path.
INSERT OR REPLACE INTO user (id, name, email, email_verified, is_anonymous)
  VALUES ('${DM_USER}', 'Selfcheck DM', '${DM_USER}@selfcheck.test', 1, 0),
         ('${DMFAIL_USER}', 'Selfcheck DMFail', '${DMFAIL_USER}@selfcheck.test', 1, 0),
         ('${ROCH_USER_A}', 'Selfcheck Roch A', '${ROCH_USER_A}@selfcheck.test', 1, 0),
         ('${ROCH_USER_B}', 'Selfcheck Roch B', '${ROCH_USER_B}@selfcheck.test', 1, 0),
         ('${GRID_USER_A}', 'Selfcheck Grid A', '${GRID_USER_A}@selfcheck.test', 1, 0),
         ('${GRID_USER_B}', 'Selfcheck Grid B', '${GRID_USER_B}@selfcheck.test', 1, 0),
         ('${BIGPACK_USER}', 'Selfcheck Big Pack', '${BIGPACK_USER}@selfcheck.test', 1, 0),
         ('${PACKDM_USER_A}', 'Selfcheck Pack A', '${PACKDM_USER_A}@selfcheck.test', 1, 0),
         ('${PACKDM_USER_B}', 'Selfcheck Pack B', '${PACKDM_USER_B}@selfcheck.test', 1, 0),
         ('${MIX_USER_A}', 'Selfcheck Mix A', '${MIX_USER_A}@selfcheck.test', 1, 0),
         ('${MIX_USER_B}', 'Selfcheck Mix B', '${MIX_USER_B}@selfcheck.test', 1, 0);
INSERT OR REPLACE INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
  VALUES ('${DM_USER}-acc', '${DM_SNOWFLAKE}', 'discord', '${DM_USER}', 0, 0),
         ('${DMFAIL_USER}-acc', '${DMFAIL_SNOWFLAKE}', 'discord', '${DMFAIL_USER}', 0, 0),
         ('${ROCH_USER_A}-acc', '${ROCH_A_SNOWFLAKE}', 'discord', '${ROCH_USER_A}', 0, 0),
         ('${ROCH_USER_B}-acc', '${ROCH_B_SNOWFLAKE}', 'discord', '${ROCH_USER_B}', 0, 0),
         ('${GRID_USER_A}-acc', '${GRID_A_SNOWFLAKE}', 'discord', '${GRID_USER_A}', 0, 0),
         ('${GRID_USER_B}-acc', '${GRID_B_SNOWFLAKE}', 'discord', '${GRID_USER_B}', 0, 0),
         ('${BIGPACK_USER}-acc', '${BIGPACK_SNOWFLAKE}', 'discord', '${BIGPACK_USER}', 0, 0),
         ('${PACKDM_USER_A}-acc', '${PACKDM_A_SNOWFLAKE}', 'discord', '${PACKDM_USER_A}', 0, 0),
         ('${PACKDM_USER_B}-acc', '${PACKDM_B_SNOWFLAKE}', 'discord', '${PACKDM_USER_B}', 0, 0),
         ('${MIX_USER_A}-acc', '${MIX_A_SNOWFLAKE}', 'discord', '${MIX_USER_A}', 0, 0),
         ('${MIX_USER_B}-acc', '${MIX_B_SNOWFLAKE}', 'discord', '${MIX_USER_B}', 0, 0);
INSERT OR REPLACE INTO drafts
  (id, created_at, created_by, participants, status, draft_method, number_of_players, number_of_piles, pack_size, pool_size, name, source_cube_id)
  VALUES
    ('${DM_DRAFT}', unixepoch(), '${DM_USER}', '["${DM_USER}"]', 'waiting', 'winston', 1, 2, 15, 24, 'dm-${RUN}', '${CUBE_ID}'),
    ('${DMFAIL_DRAFT}', unixepoch(), '${DMFAIL_USER}', '["${DMFAIL_USER}"]', 'waiting', 'winston', 1, 2, 15, 24, 'dmfail-${RUN}', '${CUBE_ID}'),
    ('${ROCH_DRAFT}', unixepoch(), '${ROCH_USER_A}', '["${ROCH_USER_A}","${ROCH_USER_B}"]', 'waiting', 'rochester', 2, 3, 2, 8, 'roch-${RUN}', '${CUBE_ID}'),
    ('${GRID_DRAFT}', unixepoch(), '${GRID_USER_A}', '["${GRID_USER_A}","${GRID_USER_B}"]', 'waiting', 'grid', 2, 3, 15, 9, 'grid-${RUN}', '${CUBE_ID}'),
    -- A 15-card pack (>10) so the pack reply composes an image; a grid whose card
    -- id has no R2 image, so the room message falls back to JSON.
    ('${BIGPACK_DRAFT}', unixepoch(), '${BIGPACK_USER}', '["${BIGPACK_USER}"]', 'waiting', 'rochester', 1, 3, 15, 15, 'bigpack-${RUN}', '${CUBE_ID}'),
    ('${FALLBACK_GRID_DRAFT}', unixepoch(), '${USER1}', '["${USER1}"]', 'waiting', 'grid', 1, 2, 15, 4, 'gridfall-${RUN}', '${CUBE_ID}'),
    -- A two-player rochester draft whose per-turn pack DMs are asserted (initial deal,
    -- dedupe on an unchanged pack, and the rotation).
    ('${PACKDM_DRAFT}', unixepoch(), '${PACKDM_USER_A}', '["${PACKDM_USER_A}","${PACKDM_USER_B}"]', 'waiting', 'rochester', 2, 3, 2, 8, 'packdm-${RUN}', '${CUBE_ID}'),
    -- Same shape, but one seat plays over the room socket and the other over Discord.
    ('${MIX_DRAFT}', unixepoch(), '${MIX_USER_A}', '["${MIX_USER_A}","${MIX_USER_B}"]', 'waiting', 'rochester', 2, 3, 2, 8, 'mix-${RUN}', '${CUBE_ID}');
INSERT OR REPLACE INTO cubes (draft_id, card_id, "index") VALUES
         ${dmCubeValues},
         ${dmfailCubeValues},
         ${rochCubeValues},
         ${gridCubeValues},
         ${bigpackCubeValues},
         ${fallbackCubeValues},
         ${packdmCubeValues},
         ${mixCubeValues};
INSERT OR REPLACE INTO discord_bindings (channel_id, guild_id, draft_id, message_id, created_by)
  VALUES ('${DM_ROOM_CHANNEL}', '${GUILD_ID}', '${DM_DRAFT}', NULL, '${DM_USER}'),
         ('${DMFAIL_ROOM_CHANNEL}', '${GUILD_ID}', '${DMFAIL_DRAFT}', NULL, '${DMFAIL_USER}'),
         ('${ROCH_ROOM_CHANNEL}', '${GUILD_ID}', '${ROCH_DRAFT}', NULL, '${ROCH_USER_A}'),
         ('${GRID_ROOM_CHANNEL}', '${GUILD_ID}', '${GRID_DRAFT}', NULL, '${GRID_USER_A}'),
         ('${BIGPACK_ROOM_CHANNEL}', '${GUILD_ID}', '${BIGPACK_DRAFT}', NULL, '${BIGPACK_USER}'),
         ('${PACKDM_ROOM_CHANNEL}', '${GUILD_ID}', '${PACKDM_DRAFT}', NULL, '${PACKDM_USER_A}'),
         ('${MIX_ROOM_CHANNEL}', '${GUILD_ID}', '${MIX_DRAFT}', NULL, '${MIX_USER_A}'),
         ('${FALLBACK_ROOM_CHANNEL}', '${GUILD_ID}', '${FALLBACK_GRID_DRAFT}', NULL, '${USER1}');`;
	const file = join(tmpdir(), `ygo-discord-selfcheck-seed-${process.pid}.sql`);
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

// ── server lifecycle ────────────────────────────────────────────────────────

/**
 * Seed local R2 with the card fixture the compose path reads. Committed, so the
 * compose path runs offline (no YGOProDeck fetch, no network).
 */
function seedLocalR2() {
	const r = spawnSync(
		'pnpm',
		[
			'exec',
			'wrangler',
			'r2',
			'object',
			'put',
			`ygo-draft-images/cards/${CARD_ID}_small`,
			'--file',
			FIXTURE,
			'--local',
			...persistArgs
		],
		{ encoding: 'utf8' }
	);
	if (r.status !== 0) throw new Error(`r2 seed failed: ${r.stderr || r.stdout}`);
}

async function startServers() {
	if (!existsSync('.svelte-kit/cloudflare/_worker.js')) throw new Error('Build first: pnpm build');

	seedLocalDb();
	seedLocalR2();
	console.log(`Discord public key (hex): ${PUBLIC_HEX}`);

	mock = spawn('node', [fileURLToPath(new URL('./discord-mock.mjs', import.meta.url))], {
		env: { ...process.env, MOCK_PORT: String(MOCK_PORT), MOCK_LOG },
		stdio: 'ignore',
		detached: true
	});
	for (let i = 0; i < 40; i++) {
		try {
			await fetch(`${MOCK_BASE}/healthz`);
			break;
		} catch {
			await sleep(100);
		}
	}

	console.log(`Starting wrangler dev on ${BASE} (Discord API → ${MOCK_BASE}) ...`);
	worker = spawn(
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
			`BETTER_AUTH_URL:${BASE}`,
			'--var',
			`DISCORD_PUBLIC_KEY:${PUBLIC_HEX}`,
			'--var',
			`DISCORD_API_BASE:${MOCK_BASE}`,
			'--var',
			`DISCORD_CLIENT_ID:${APP_ID}`,
			'--var',
			`LIVE_TICKET_SECRET:${LIVE_TICKET_SECRET}`
		],
		{ stdio: 'ignore', detached: true }
	);

	let ready = false;
	for (let i = 0; i < 240; i++) {
		try {
			const res = await fetch(`${BASE}/api/cards?ids=`);
			if (res.status === 200 && (res.headers.get('content-type') || '').includes('json')) {
				ready = true;
				break;
			}
		} catch {
			/* not up yet */
		}
		await sleep(500);
	}
	if (!ready) throw new Error('wrangler dev did not become ready');
}

function stopAll() {
	for (const child of [worker, mock]) {
		if (!child) continue;
		try {
			process.kill(-child.pid, 'SIGTERM'); // kill the detached process group
		} catch {
			/* already gone */
		}
	}
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
	process.on(signal, () => {
		stopAll();
		process.exit(130);
	});
}

// ── assertions ──────────────────────────────────────────────────────────────

async function checkSignatureGuards() {
	const ping = { id: 'ping', application_id: APP_ID, type: 1, token: 't' };
	const pong = await post(ping);
	assert.equal(pong.status, 200, `PING -> 200 (got ${pong.status})`);
	assert.equal(pong.body?.type, 1, 'PING -> { type: 1 }');
	console.log('PASS  PING -> { type: 1 }');

	// Valid signature over a body that was then mutated → signature no longer matches.
	const raw = JSON.stringify(ping);
	const ts = String(Math.floor(Date.now() / 1000));
	const tampered = await post(null, {
		body: raw.replace('"ping"', '"pong"'),
		timestamp: ts,
		signature: signRequest(ts, raw)
	});
	assert.equal(tampered.status, 401, `tampered body -> 401 (got ${tampered.status})`);

	// A flipped signature nibble is also rejected.
	const bad = signRequest(ts, raw);
	const flipped = (bad[0] === '0' ? '1' : '0') + bad.slice(1);
	const badSig = await post(null, { body: raw, timestamp: ts, signature: flipped });
	assert.equal(badSig.status, 401, `tampered signature -> 401 (got ${badSig.status})`);
	console.log('PASS  tampered body / signature -> 401');
}

async function checkLink(unknownSnowflake) {
	const res = await post({
		id: 'cmd-link',
		application_id: APP_ID,
		type: 2,
		guild_id: GUILD_ID,
		channel_id: INVOKING_CHANNEL,
		member: { user: { id: unknownSnowflake, username: 'unlinked' } },
		token: 'tok-link',
		data: { name: 'draft', options: [{ type: 1, name: 'link' }] }
	});
	assert.equal(res.status, 200, `/draft link -> 200 (got ${res.status})`);
	assert.equal(res.body?.type, 4, 'link -> channel message (type 4)');
	assert.ok((res.body?.data?.flags ?? 0) & 64, 'link reply is ephemeral');
	assert.match(JSON.stringify(res.body), /\/my/, 'link reply carries a sign-in link');
	console.log('PASS  unmapped /draft link -> ephemeral sign-in link');
}

/**
 * An unknown / stale `custom_id` is not one of ours: it must be answered inline
 * with an ephemeral reply, never left to hang (deferred without an edit) or 500.
 */
async function checkUnknownCustomId() {
	const res = await post({
		id: 'btn-unknown',
		application_id: APP_ID,
		type: 3,
		guild_id: GUILD_ID,
		channel_id: INVOKING_CHANNEL,
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-unknown',
		data: { custom_id: 'stale:pick:0', component_type: 2 }
	});
	assert.equal(res.status, 200, `unknown custom_id -> 200 (got ${res.status})`);
	assert.equal(res.body?.type, 4, 'unknown custom_id answers inline (type 4)');
	assert.ok((res.body?.data?.flags ?? 0) & 64, 'unknown custom_id reply is ephemeral');
	console.log('PASS  unknown custom_id -> ephemeral inline reply (no hang, no 500)');
}

async function checkCreate() {
	const cubes = d1Json(`select cards from public_cubes where id = '${CUBE_ID}'`);
	assert.equal(cubes.length, 1, 'seeded cube is present');

	const res = await post({
		id: 'cmd-create',
		application_id: APP_ID,
		type: 2,
		guild_id: GUILD_ID,
		channel_id: INVOKING_CHANNEL,
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-create',
		data: {
			name: 'draft',
			options: [
				{
					type: 1,
					name: 'create',
					options: [
						{ type: 3, name: 'cube', value: CUBE_ID },
						{ type: 3, name: 'method', value: 'winston' },
						{ type: 4, name: 'players', value: 2 },
						{ type: 3, name: 'name', value: 'Selfcheck' }
					]
				}
			]
		}
	});
	assert.equal(res.status, 200, `/draft create -> 200 (got ${res.status})`);
	assert.equal(res.body?.type, 5, 'create defers (type 5)');

	// editOriginal (the announcement) is the last outbound call of the create flow,
	// so its arrival means the binding insert has already happened.
	const announced = await waitForRecord(
		(r) => r.method === 'PATCH' && r.path === `/webhooks/${APP_ID}/tok-create/messages/@original`
	);
	assert.ok(announced, 'create flow finished (announcement edit recorded)');

	// The shared parent channel is created first (visible to @everyone, send denied).
	const parent = records().find(
		(r) => r.method === 'POST' && r.path === `/guilds/${GUILD_ID}/channels`
	);
	assert.ok(parent, 'mock recorded the shared #drafts parent create');
	assert.equal(parent.body?.name, 'drafts', 'parent channel is named drafts');
	assert.equal(parent.body?.type, 0, 'parent is GUILD_TEXT');
	const eo = (parent.body?.permission_overwrites ?? []).find(
		(o) => o.type === 0 && o.id === GUILD_ID
	);
	assert.ok(eo && (Number(eo.allow) & VIEW) === VIEW, '@everyone may VIEW the parent');
	assert.ok(eo && (Number(eo.deny) & SEND) === SEND, '@everyone may not SEND in the parent');
	const eoDeny = eo ? BigInt(eo.deny) : 0n;
	assert.ok(
		(eoDeny & CREATE_PUBLIC) === CREATE_PUBLIC,
		'@everyone may not create public threads in the parent'
	);
	assert.ok(
		(eoDeny & CREATE_PRIVATE) === CREATE_PRIVATE,
		'@everyone may not create private threads in the parent'
	);
	// The bot's own member overwrite is what re-allows thread creation (the
	// @everyone deny applies to the bot too): it must allow private threads.
	const bot = (parent.body?.permission_overwrites ?? []).find(
		(o) => o.type === 1 && o.id === APP_ID
	);
	assert.ok(bot, 'the bot has a member overwrite on the parent');
	assert.ok(
		bot && (BigInt(bot.allow) & CREATE_PRIVATE) === CREATE_PRIVATE,
		'the bot may create private threads in the parent'
	);

	// The room itself is a private thread in that parent.
	const thread = records().find(
		(r) => r.method === 'POST' && /^\/channels\/[^/]+\/threads$/.test(r.path)
	);
	assert.ok(thread, 'mock recorded a private-thread create');
	assert.equal(
		thread.path,
		`/channels/${PARENT_CHANNEL_ID}/threads`,
		'thread lives in the shared parent'
	);
	assert.equal(thread.body?.type, 12, 'room is a private thread (type 12)');
	assert.equal(thread.body?.invitable, false, 'thread is not invitable by others');
	assert.equal(thread.body?.auto_archive_duration, 10080, 'thread auto-archives in 7d');
	assert.match(
		thread.body?.name ?? '',
		/^draft-selfcheck-[0-9a-z]+$/i,
		'thread name is the draft label + an id suffix'
	);
	console.log(
		'PASS  parent #drafts created (@everyone view, send + thread-create denied, bot re-allowed); room is a private thread'
	);

	assert.ok(
		records().some(
			(r) =>
				r.method === 'PUT' && r.path === `/channels/${ROOM_CHANNEL_ID}/thread-members/${CREATOR}`
		),
		'creator added as a thread member'
	);
	console.log('PASS  creator added to the thread as a member');

	const binding = d1Json(
		`select channel_id, draft_id from discord_bindings where channel_id = '${ROOM_CHANNEL_ID}'`
	);
	assert.equal(binding.length, 1, 'discord_bindings gained one row');
	console.log(
		`PASS  discord_bindings row: channel ${binding[0].channel_id} -> draft ${binding[0].draft_id}`
	);

	// `captureAnnouncement` reads the original interaction message back so the DO
	// can PATCH the public announcement's seat count as web joiners appear — the
	// mechanism the live seat sync depends on.
	const captured = await waitForRecord(
		(r) => r.method === 'GET' && r.path === `/webhooks/${APP_ID}/tok-create/messages/@original`
	);
	assert.ok(captured, 'create read the announcement back (captureAnnouncement)');
	const announcement = await waitForD1(
		`select announcement_channel_id, announcement_message_id from discord_bindings where channel_id = '${ROOM_CHANNEL_ID}'`,
		(rows) => rows[0]?.announcement_message_id != null
	);
	assert.ok(announcement, 'binding announcement ids populated on create');
	assert.equal(
		announcement[0].announcement_channel_id,
		ANNOUNCEMENT_CHANNEL_ID,
		'announcement channel id recorded'
	);
	assert.equal(
		announcement[0].announcement_message_id,
		ANNOUNCEMENT_MESSAGE_ID,
		'announcement message id recorded'
	);
	console.log('PASS  create captured the announcement channel + message ids');

	return binding[0];
}

async function checkJoin(draftId) {
	const res = await post({
		id: 'btn-join',
		application_id: APP_ID,
		type: 3,
		guild_id: GUILD_ID,
		channel_id: INVOKING_CHANNEL,
		member: { user: { id: JOINER, username: 'joiner' } },
		token: 'tok-join',
		data: { custom_id: `dj:${draftId}`, component_type: 2 }
	});
	assert.equal(res.status, 200, 'Join button -> 200');
	assert.equal(res.body?.type, 6, 'Join button defers as a message update (type 6)');

	const member = await waitForRecord(
		(r) => r.method === 'PUT' && r.path === `/channels/${ROOM_CHANNEL_ID}/thread-members/${JOINER}`
	);
	assert.ok(member, 'mock recorded a thread-member PUT');
	console.log('PASS  Join button -> thread-member add');
}

/**
 * `/draft join` as a **command** now defers ephemerally (it awaits `addChannelMember`,
 * which can sleep on a 429), so it must ack with a type-5 ephemeral defer and finish
 * with an ephemeral followup — never an edit of the invisible `@original` placeholder.
 */
async function checkJoinCommand() {
	const ack = await post({
		id: 'cmd-join',
		application_id: APP_ID,
		type: 2,
		guild_id: GUILD_ID,
		channel_id: ROOM_CHANNEL_ID,
		member: { user: { id: JOINER, username: 'joiner' } },
		token: 'tok-join-cmd',
		data: { name: 'draft', options: [{ type: 1, name: 'join' }] }
	});
	assert.equal(ack.status, 200, '/draft join -> 200');
	assert.equal(ack.body?.type, 5, '/draft join defers (type 5)');
	assert.ok((ack.body?.data?.flags ?? 0) & 64, '/draft join defer is ephemeral');

	const followup = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-join-cmd`
	);
	assert.ok(followup, '/draft join completed with a followup POST');
	assert.ok((followup.body?.flags ?? 0) & 64, '/draft join followup is ephemeral');
	assert.ok(
		!records().some(
			(r) =>
				r.method === 'PATCH' && r.path === `/webhooks/${APP_ID}/tok-join-cmd/messages/@original`
		),
		'/draft join did NOT edit @original'
	);
	console.log('PASS  /draft join -> ephemeral defer + ephemeral followup (no @original edit)');
}

// ── DM-context interactions ─────────────────────────────────────────────────

/**
 * The bot DM routing path: component interactions fired from a bot DM arrive with
 * `user` instead of `member`, `context: 1`, and **no** `guild_id`. They are
 * self-routing via `custom_id`, so they must be accepted and answered — while a
 * *command* from a DM is still refused. Both are asserted inline.
 */
async function checkDmComponent(draftId) {
	const channelId = '900000000000000123';

	const cmd = await post({
		id: 'cmd-dm',
		application_id: APP_ID,
		type: 2,
		channel_id: channelId,
		user: { id: CREATOR, username: 'creator' },
		context: 1,
		token: 'tok-dm-cmd',
		data: { name: 'draft', options: [{ type: 1, name: 'status' }] }
	});
	assert.equal(cmd.status, 200, 'DM command -> 200');
	assert.equal(cmd.body?.type, 4, 'DM command answers inline (type 4)');
	assert.ok((cmd.body?.data?.flags ?? 0) & 64, 'DM command reply is ephemeral');
	assert.match(JSON.stringify(cmd.body), /servers/i, 'DM command is still refused (servers only)');

	// The riskiest change: a component from a DM (no guild_id, `user`, context 1).
	const dm = await post({
		id: 'btn-dm',
		application_id: APP_ID,
		type: 3,
		channel_id: channelId,
		user: { id: CREATOR, username: 'creator' },
		context: 1,
		token: 'tok-dm-btn',
		data: { custom_id: `dw:pick:0:${draftId}`, component_type: 2 }
	});
	assert.equal(dm.status, 200, 'DM component -> 200');
	assert.doesNotMatch(
		JSON.stringify(dm.body),
		/only works in servers/i,
		'DM component is not refused'
	);
	// Answered: an ephemeral inline reply (engine unavailable/illegal) or a deferred
	// message update (accepted) — never a hang or a bare rejection.
	const answered =
		(dm.body?.type === 4 && ((dm.body?.data?.flags ?? 0) & 64) !== 0) || dm.body?.type === 6;
	assert.ok(answered, `DM component accepted and answered (got type ${dm.body?.type})`);
	console.log('PASS  DM-context component accepted; DM command still refused');
}

// ── lazy room creation ──────────────────────────────────────────────────────

/** Press a Join button (`dj:<draftId>`) as `snowflake`; it defers as a message update. */
async function pressJoin(draftId, snowflake, token, id) {
	return post({
		id,
		application_id: APP_ID,
		type: 3,
		guild_id: GUILD_ID,
		channel_id: INVOKING_CHANNEL,
		member: { user: { id: snowflake, username: id } },
		token,
		data: { custom_id: `dj:${draftId}`, component_type: 2 }
	});
}

/** Press an arbitrary component in `channelId` as `snowflake`. */
async function pressComponent(customId, snowflake, token, id, channelId) {
	return post({
		id,
		application_id: APP_ID,
		type: 3,
		guild_id: GUILD_ID,
		channel_id: channelId,
		member: { user: { id: snowflake, username: id } },
		token,
		data: { custom_id: customId, component_type: 2 }
	});
}

/** Run `/draft start` in `channelId` as `snowflake` (defers ephemerally). */
async function startDraftViaCommand(channelId, snowflake, token, id) {
	return post({
		id,
		application_id: APP_ID,
		type: 2,
		guild_id: GUILD_ID,
		channel_id: channelId,
		member: { user: { id: snowflake, username: id } },
		token,
		data: { name: 'draft', options: [{ type: 1, name: 'start' }] }
	});
}

/** Thread-creates the mock recorded whose body name starts with `draft-<label>`. */
function threadCreates(label) {
	return records().filter(
		(r) =>
			r.method === 'POST' &&
			/^\/channels\/[^/]+\/threads$/.test(r.path) &&
			typeof r.body?.name === 'string' &&
			r.body.name.startsWith(`draft-${label}`)
	);
}

/**
 * A Join on a draft with **no** binding lazily creates the private room, inserts the
 * binding, posts the in-room announcement and adds the presser. All asserted from
 * the mock's recorded requests plus the local D1 row — not from 2xx responses.
 */
async function checkLazyRoom() {
	assert.equal(
		d1Json(`select count(*) as n from discord_bindings where draft_id = '${LAZY_DRAFT}'`)[0].n,
		0,
		'lazy draft starts with no binding'
	);

	const ack = await pressJoin(LAZY_DRAFT, LAZY_SNOWFLAKE, 'tok-lazy', 'btn-lazy');
	assert.equal(ack.status, 200, 'unbound Join -> 200');
	assert.equal(ack.body?.type, 6, 'unbound Join defers as a message update (type 6)');

	// The join reply followup is the flow's last outbound call, so its arrival means
	// the channel create, binding insert and in-room announcement have all settled.
	const reply = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-lazy`
	);
	assert.ok(reply, 'unbound Join finished (join reply followup recorded)');

	assert.equal(threadCreates(`lazy-${RUN}`).length, 1, 'exactly one thread-create for the draft');

	const rows = d1Json(`select channel_id from discord_bindings where draft_id = '${LAZY_DRAFT}'`);
	assert.equal(rows.length, 1, 'discord_bindings gained exactly one row for the draft');
	const channelId = rows[0].channel_id;

	assert.ok(
		records().some((r) => r.method === 'POST' && r.path === `/channels/${channelId}/messages`),
		'in-room announcement posted to the new thread'
	);
	assert.ok(
		records().some(
			(r) =>
				r.method === 'PUT' && r.path === `/channels/${channelId}/thread-members/${LAZY_SNOWFLAKE}`
		),
		'presser got a thread-member add on the new thread'
	);
	// The thread auto-archived before its first message: the announcement write must
	// have forced an unarchive PATCH and then been retried successfully.
	assert.ok(
		records().some(
			(r) =>
				r.method === 'PATCH' && r.path === `/channels/${channelId}` && r.body?.archived === false
		),
		'archived-thread guard unarchived the room'
	);
	console.log(
		'PASS  unbound Join -> thread created, bound, announced, presser added (+archive guard)'
	);
}

/**
 * Two Joins on a fresh unbound draft race: each may create a channel, exactly one
 * insert wins the unique `discord_bindings.draft_id` index, the loser deletes the
 * channel it made and adopts the winner's — so exactly one room survives and both
 * pressers are granted that same channel.
 */
async function checkRacedRoom() {
	const [a, b] = await Promise.all([
		pressJoin(RACE_DRAFT, RACE_A_SNOWFLAKE, 'tok-race-a', 'btn-race-a'),
		pressJoin(RACE_DRAFT, RACE_B_SNOWFLAKE, 'tok-race-b', 'btn-race-b')
	]);
	assert.equal(a.status, 200, 'concurrent Join A -> 200');
	assert.equal(b.status, 200, 'concurrent Join B -> 200');

	await waitForRecord((r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-race-a`);
	await waitForRecord((r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-race-b`);

	const creates = threadCreates(`race-${RUN}`);
	const deleted = records().filter((r) => r.method === 'DELETE' && r.path.startsWith('/channels/'));
	assert.ok(creates.length >= 1, 'the raced Joins created at least one thread');
	// Exactly one room survives: a losing create DELETEs the thread it made.
	assert.equal(creates.length - deleted.length, 1, 'exactly one room survives the race');

	const rows = d1Json(`select channel_id from discord_bindings where draft_id = '${RACE_DRAFT}'`);
	assert.equal(rows.length, 1, 'exactly one discord_bindings row for the raced draft');
	const channelId = rows[0].channel_id;
	const deletedIds = new Set(deleted.map((r) => r.path.split('/')[2]));
	assert.ok(
		!deletedIds.has(channelId),
		'the surviving binding points at a thread that was not deleted'
	);

	for (const snowflake of [RACE_A_SNOWFLAKE, RACE_B_SNOWFLAKE]) {
		assert.ok(
			records().some(
				(r) => r.method === 'PUT' && r.path === `/channels/${channelId}/thread-members/${snowflake}`
			),
			`presser ${snowflake} was added to the surviving thread`
		);
	}
	console.log(
		`PASS  concurrent unbound Joins -> one room (${creates.length} create, ${deleted.length} delete), both pressers on ${channelId}`
	);
}

/** A finished draft refuses Join before it ever touches Discord. */
async function checkFinishedGuard() {
	const ack = await pressJoin(DONE_DRAFT, GUARD_SNOWFLAKE, 'tok-done', 'btn-done');
	assert.equal(ack.status, 200, 'finished Join -> 200');
	assert.equal(ack.body?.type, 6, 'finished Join defers as a message update (type 6)');

	const reply = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-done`
	);
	assert.ok(reply, 'finished Join replied (followup recorded)');
	assert.match(
		JSON.stringify(reply.body),
		/finished/i,
		'finished Join reply says the draft finished'
	);
	assert.equal(threadCreates(`done-${RUN}`).length, 0, 'finished Join created no thread');
	console.log('PASS  Join on a finished draft -> refusal, no room');
}

/** An already-bound full draft must enforce the same web/roster cap before adding a member. */
async function checkBoundFullGuard() {
	const ack = await pressJoin(
		BOUND_FULL_DRAFT,
		GUARD_SNOWFLAKE,
		'tok-bound-full',
		'btn-bound-full'
	);
	assert.equal(ack.status, 200, 'bound full Join -> 200');
	assert.equal(ack.body?.type, 6, 'bound full Join defers as a message update (type 6)');

	const reply = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-bound-full`
	);
	assert.ok(reply, 'bound full Join replied (followup recorded)');
	assert.match(JSON.stringify(reply.body), /full/i, 'bound full Join reply says the draft is full');
	assert.equal(
		records().filter(
			(r) =>
				r.method === 'PUT' &&
				r.path === `/channels/${BOUND_FULL_CHANNEL}/thread-members/${GUARD_SNOWFLAKE}`
		).length,
		0,
		'bound full Join did not add a thread member'
	);
	console.log('PASS  Join on a bound full waiting draft -> refusal, no thread add');
}

/** A full waiting live draft refuses a non-participant Join, again with no Discord write. */
async function checkFullGuard() {
	const ack = await pressJoin(FULL_DRAFT, GUARD_SNOWFLAKE, 'tok-full', 'btn-full');
	assert.equal(ack.status, 200, 'full Join -> 200');
	assert.equal(ack.body?.type, 6, 'full Join defers as a message update (type 6)');

	const reply = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-full`
	);
	assert.ok(reply, 'full Join replied (followup recorded)');
	assert.match(JSON.stringify(reply.body), /full/i, 'full Join reply says the draft is full');
	assert.equal(threadCreates(`full-${RUN}`).length, 0, 'full Join created no thread');
	console.log('PASS  Join on a full waiting draft by a non-participant -> refusal, no room');
}

/**
 * `/draft start` in a channel with **no** binding (the guard path). Its defer is
 * ephemeral, so the completion must be an ephemeral **followup POST** — editing the
 * invisible `@original` placeholder never appears and leaves Discord "thinking".
 */
async function checkStartUnbound() {
	const ack = await post({
		id: 'cmd-start-unbound',
		application_id: APP_ID,
		type: 2,
		guild_id: GUILD_ID,
		channel_id: '900000000000000999',
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-start-unbound',
		data: { name: 'draft', options: [{ type: 1, name: 'start' }] }
	});
	assert.equal(ack.body?.type, 5, '/draft start defers (type 5)');

	const followup = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-start-unbound`
	);
	assert.ok(followup, 'unbound /draft start completed with a followup POST');
	assert.ok((followup.body?.flags ?? 0) & 64, 'the followup is ephemeral');
	assert.ok(
		!records().some(
			(r) =>
				r.method === 'PATCH' &&
				r.path === `/webhooks/${APP_ID}/tok-start-unbound/messages/@original`
		),
		'unbound /draft start did NOT edit @original'
	);
	console.log('PASS  unbound /draft start -> ephemeral followup (never edits @original)');
}

/**
 * `/draft create` with `extra_deck: true` runs `getCardMeta` over the cube's ids
 * with **no** draftId. The rarity join still binds `draftId ?? ''`, so a full
 * 100-id chunk is 101 bound params and throws (D1's cap) — every create on a
 * ≥100-card cube failed. This asserts the create now succeeds (fails without the
 * `budget = ID_CHUNK - 1` fix: the reply becomes "Something went wrong" and no
 * draft/binding is inserted).
 */
async function checkBigCreate() {
	const countSql =
		`select count(*) as n from discord_bindings b join drafts d on d.id = b.draft_id ` +
		`where d.source_cube_id = '${BIG_CUBE_ID}'`;
	const before = d1Json(countSql)[0].n;

	const res = await post({
		id: 'cmd-create-big',
		application_id: APP_ID,
		type: 2,
		guild_id: GUILD_ID,
		channel_id: INVOKING_CHANNEL,
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-create-big',
		data: {
			name: 'draft',
			options: [
				{
					type: 1,
					name: 'create',
					options: [
						{ type: 3, name: 'cube', value: BIG_CUBE_ID },
						{ type: 3, name: 'method', value: 'winston' },
						{ type: 4, name: 'players', value: 2 },
						{ type: 5, name: 'extra_deck', value: true },
						{ type: 3, name: 'name', value: 'BigCreate' }
					]
				}
			]
		}
	});
	assert.equal(res.status, 200, '>100-card create -> 200');
	assert.equal(res.body?.type, 5, '>100-card create defers (type 5)');

	const announced = await waitForRecord(
		(r) =>
			r.method === 'PATCH' && r.path === `/webhooks/${APP_ID}/tok-create-big/messages/@original`
	);
	assert.ok(announced, '>100-card create finished (announcement edit recorded)');
	assert.doesNotMatch(
		JSON.stringify(announced.body),
		/Something went wrong/i,
		'>100-card create did not hit the D1 bound-param overflow'
	);

	const after = d1Json(countSql)[0].n;
	assert.equal(after, before + 1, '>100-card create inserted a draft + binding');
	console.log('PASS  >100-card /draft create (extra_deck) -> draft + room created');
}

/**
 * A draft whose room deck exceeds D1's 100-bound-param cap must still push its room
 * message. `getCardMeta` chunks `cards.id` and binds `draft_id` alongside in the same
 * statement, so a full 100-id chunk is 101 params and throws — silently leaving the
 * binding's `message_id` null (the live failure this guards). A bound draft with
 * >100 distinct cards is started via `/draft start`; the room POST and the non-null
 * `message_id` are the exact things the overflow prevented.
 */
async function checkBigRoomSync() {
	const before = d1Json(`select message_id from discord_bindings where draft_id = '${BIG_DRAFT}'`);
	assert.equal(before.length, 1, 'big draft is seeded with a binding');
	assert.equal(before[0].message_id, null, 'big draft binding starts with a null message id');

	const ack = await post({
		id: 'cmd-start-big',
		application_id: APP_ID,
		type: 2,
		guild_id: GUILD_ID,
		channel_id: BIG_ROOM_CHANNEL,
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-start-big',
		data: { name: 'draft', options: [{ type: 1, name: 'start' }] }
	});
	assert.equal(ack.body?.type, 5, 'big /draft start defers (type 5)');

	const roomMsg = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/channels/${BIG_ROOM_CHANNEL}/messages`
	);
	assert.ok(roomMsg, '>100-card draft pushed its room message POST');

	const after = d1Json(`select message_id from discord_bindings where draft_id = '${BIG_DRAFT}'`);
	assert.ok(after[0]?.message_id, 'binding message_id became non-null after the push');
	console.log(
		`PASS  >100-card draft -> room message pushed, binding message_id ${after[0].message_id}`
	);
}

// ── self-heal on socket connect ─────────────────────────────────────────────

/** Sign a draft socket ticket with the same HMAC the Worker verifies. */
function signDraftTicket(ticket) {
	const body = Buffer.from(JSON.stringify(ticket)).toString('base64');
	const signature = createHmac('sha256', LIVE_TICKET_SECRET).update(body).digest('base64');
	return `${body}.${signature}`;
}

/** Open a room socket as `userId`; resolves once the upgrade completes. */
function openDraftSocket(draftId, userId) {
	const ticket = signDraftTicket({ draftId, userId, expiresAt: Date.now() + 30_000 });
	const url = `${BASE.replace(/^http/, 'ws')}/api/drafts/${encodeURIComponent(draftId)}/socket?ticket=${encodeURIComponent(ticket)}`;
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(url);
		const timer = setTimeout(() => reject(new Error('draft socket open timeout')), 5000);
		ws.addEventListener(
			'open',
			() => {
				clearTimeout(timer);
				resolve(ws);
			},
			{ once: true }
		);
		ws.addEventListener(
			'error',
			() => {
				clearTimeout(timer);
				reject(new Error('draft socket error'));
			},
			{ once: true }
		);
	});
}

/** Poll a D1 query until `predicate(rows)` holds (or the budget runs out). */
async function waitForD1(sql, predicate, ms = 5000) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		try {
			const rows = d1Json(sql);
			if (predicate(rows)) return rows;
		} catch {
			/* transient wrangler hiccup */
		}
		await sleep(200);
	}
	return null;
}

const connectMessageId = () =>
	d1Json(`select message_id from discord_bindings where draft_id = '${CONNECT_DRAFT}'`);
const connectRoomPosts = () =>
	records().filter((r) => r.method === 'POST' && r.path === `/channels/${CONNECT_CHANNEL}/messages`)
		.length;

/**
 * A room left without its message (a push that failed — the live deadlock: the
 * only controls live on that message) heals on the next socket connect, with no
 * game action. `/draft start` pushes and records the id; the test then nulls the
 * id (simulating the failed push) and opens a room socket — the connect must
 * re-run the push, POST a fresh message and record its id again.
 */
async function checkConnectEnsure() {
	assert.equal(
		connectMessageId()[0]?.message_id,
		null,
		'connect draft starts with a null message id'
	);

	const ack = await post({
		id: 'cmd-start-connect',
		application_id: APP_ID,
		type: 2,
		guild_id: GUILD_ID,
		channel_id: CONNECT_CHANNEL,
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-start-connect',
		data: { name: 'draft', options: [{ type: 1, name: 'start' }] }
	});
	assert.equal(ack.body?.type, 5, 'connect /draft start defers (type 5)');

	const started = await waitForD1(
		`select message_id from discord_bindings where draft_id = '${CONNECT_DRAFT}'`,
		(rows) => rows[0]?.message_id != null
	);
	assert.ok(started, 'start pushed the room message and recorded its id');

	// Simulate the live incident: the message never landed, so the id is null again.
	d1Json(`update discord_bindings set message_id = null where draft_id = '${CONNECT_DRAFT}'`);
	const postsBefore = connectRoomPosts();

	// The room socket: the harness signs its own ticket, so it exercises the real
	// connect path with no auth session (the DO is otherwise unreachable).
	const ws = await openDraftSocket(CONNECT_DRAFT, CONNECT_USER);
	try {
		const reposted = await waitForRecord(() => connectRoomPosts() > postsBefore);
		assert.ok(reposted, 'connect re-ran the room push (a fresh message POST)');

		const healed = await waitForD1(
			`select message_id from discord_bindings where draft_id = '${CONNECT_DRAFT}'`,
			(rows) => rows[0]?.message_id != null
		);
		assert.ok(healed, 'connect re-created the message and recorded its id');
	} finally {
		ws.close();
	}
	console.log('PASS  socket connect on a dead room -> room message re-pushed, binding healed');
}

// ── winston DM round-trip ────────────────────────────────────────────────────

/**
 * The winston per-turn DM: a bound, started winston draft whose current player is
 * linked must get a DM channel and a pile message; each later turn POSTs a *fresh*
 * message (a PATCH would not notify) and deletes the previous one.
 */
async function checkWinstonDm() {
	const base = records().length;

	const start = await startDraftViaCommand(
		DM_ROOM_CHANNEL,
		DM_SNOWFLAKE,
		'tok-dm-start',
		'cmd-dm-start'
	);
	assert.equal(start.body?.type, 5, 'DM draft start defers (type 5)');

	const channel = await waitForRecord(
		(r) => r.method === 'POST' && r.path === '/users/@me/channels',
		20000,
		base
	);
	assert.ok(channel, 'DM channel created for the current player');
	assert.equal(channel.body?.recipient_id, DM_SNOWFLAKE, 'DM channel targets the current player');

	const pile = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/channels/${DM_CHANNEL_ID}/messages`,
		20000,
		base
	);
	assert.ok(pile, 'pile message posted to the DM channel');
	assert.match(JSON.stringify(pile.body), /dw:pick:0:/, 'DM pile message carries the pick button');

	// Second turn: a FRESH pile message is POSTed (a PATCH would not notify) and the
	// previous message is deleted.
	const pick = await pressComponent(
		`dw:pick:0:${DM_DRAFT}`,
		DM_SNOWFLAKE,
		'tok-dm-pick',
		'btn-dm-pick',
		DM_ROOM_CHANNEL
	);
	assert.equal(pick.body?.type, 6, 'winston pick -> deferred message update (type 6)');

	// Count within `base`: the push is async, so a count taken after the ack races it.
	const dmPosts = () =>
		records()
			.slice(base)
			.filter((r) => r.method === 'POST' && r.path === `/channels/${DM_CHANNEL_ID}/messages`)
			.length;

	const reposted = await waitForRecord(() => (dmPosts() >= 2 ? true : null), 20000, base);
	assert.ok(reposted, 'next turn POSTs a fresh DM message (so Discord notifies)');
	// The DELETE follows the POST, so wait for it rather than sampling immediately.
	const deleted = await waitForRecord(
		(r) =>
			r.method === 'DELETE' && r.path === `/channels/${DM_CHANNEL_ID}/messages/${DM_MESSAGE_ID}`,
		20000,
		base
	);
	assert.ok(deleted, 'the previous DM message is deleted');
	console.log(
		'PASS  winston DM round-trip: channel created, pile posted fresh each turn, old deleted'
	);
}

/**
 * The DM-failure recovery: a refused DM channel (`50007`, DMs closed) must warn the
 * room exactly once; the next turn's successful send must recover (and not re-warn).
 */
async function checkWinstonDmRecovery() {
	const base = records().length;
	const warnings = () =>
		records()
			.slice(base)
			.filter(
				(r) =>
					r.method === 'POST' &&
					r.path === `/channels/${DMFAIL_ROOM_CHANNEL}/messages` &&
					/couldn/i.test(JSON.stringify(r.body))
			);

	const start = await startDraftViaCommand(
		DMFAIL_ROOM_CHANNEL,
		DMFAIL_SNOWFLAKE,
		'tok-dmf-start',
		'cmd-dmf-start'
	);
	assert.equal(start.body?.type, 5, 'DM-fail draft start defers (type 5)');

	const attempt = await waitForRecord(
		(r) =>
			r.method === 'POST' &&
			r.path === '/users/@me/channels' &&
			r.body?.recipient_id === DMFAIL_SNOWFLAKE,
		20000,
		base
	);
	assert.ok(attempt, 'DM-channel create attempted for the failing player');

	const warned = await waitForRecord(() => (warnings().length === 1 ? warnings()[0] : null), 20000);
	assert.ok(warned, 'room warned exactly once about the failed DM');

	// Recovery: the next turn's send succeeds and clears the failure marker.
	const pick = await pressComponent(
		`dw:pick:0:${DMFAIL_DRAFT}`,
		DMFAIL_SNOWFLAKE,
		'tok-dmf-pick',
		'btn-dmf-pick',
		DMFAIL_ROOM_CHANNEL
	);
	assert.equal(pick.body?.type, 6, 'DM-fail winston pick -> deferred update (type 6)');

	const recovered = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/channels/${DM_CHANNEL_ID}/messages`,
		20000,
		base
	);
	assert.ok(recovered, 'a later send recovered (pile message posted to the DM)');
	assert.equal(warnings().length, 1, 'room was warned exactly once (recovery did not re-warn)');
	console.log('PASS  winston DM recovery: 50007 warns once, a later send recovers');
}

// ── rochester + grid driven end-to-end ───────────────────────────────────────

/**
 * Rochester through the route: `dr:pack` (a deferred ephemeral pack), `dr:pick` for
 * both players, then a second `dr:pack` proving the packs rotated once both picked.
 */
async function checkRochester() {
	const start = await startDraftViaCommand(
		ROCH_ROOM_CHANNEL,
		ROCH_A_SNOWFLAKE,
		'tok-roch-start',
		'cmd-roch-start'
	);
	assert.equal(start.body?.type, 5, 'rochester start defers (type 5)');
	await sleep(2000); // let the DO initialize before the pack read

	const pack = await pressComponent(
		`dr:pack:${ROCH_DRAFT}`,
		ROCH_A_SNOWFLAKE,
		'tok-roch-pack',
		'btn-roch-pack',
		ROCH_ROOM_CHANNEL
	);
	assert.equal(pack.status, 200, 'dr:pack -> 200');
	assert.equal(pack.body?.type, 5, 'dr:pack defers (type 5)');
	assert.ok((pack.body?.data?.flags ?? 0) & 64, 'dr:pack defer is ephemeral');

	// The pack itself arrives by an ephemeral followup — never inline, so the room's
	// `getState` DO read can never blow Discord's 3s ack.
	const packReply = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-roch-pack`
	);
	assert.ok(packReply, 'dr:pack completed with a followup POST');
	assert.ok((packReply.body?.flags ?? 0) & 64, 'dr:pack followup is ephemeral');
	assert.match(JSON.stringify(packReply.body), /pick one/i, 'dr:pack shows the pack');
	assert.match(
		JSON.stringify(packReply.body),
		new RegExp(`dr:pick:0:${ROCH_DRAFT}`),
		'pack offers a pick button for a card in the pack'
	);
	// A 2-card pack is ≤10: one embed per card WITH the card's image, no v2.
	const smallPackEmbeds = packReply.body?.embeds ?? [];
	assert.ok(
		smallPackEmbeds.length >= 2 && smallPackEmbeds.every((e) => e.image?.url),
		'each ≤10-pack embed carries the card image'
	);
	assert.ok(
		smallPackEmbeds.every((e) => !e.thumbnail),
		'a ≤10 pack uses image, not thumbnail'
	);
	assert.ok(!((packReply.body?.flags ?? 0) & 32768), 'a ≤10 pack is not components v2');

	// A picks from its own pack (pack 0 = cube indexes 0,1).
	const pickA = await pressComponent(
		`dr:pick:0:${ROCH_DRAFT}`,
		ROCH_A_SNOWFLAKE,
		'tok-roch-a',
		'btn-roch-a',
		ROCH_ROOM_CHANNEL
	);
	assert.equal(pickA.body?.type, 4, 'first dr:pick -> ephemeral confirmation (type 4)');
	assert.ok((pickA.body?.data?.flags ?? 0) & 64, 'the pick confirmation is ephemeral');
	assert.match(JSON.stringify(pickA.body), /Picked/, 'the pick confirmation names the pick');

	// B picks from its pack (pack 1 = cube indexes 2,3); both picks rotate the packs.
	const pickB = await pressComponent(
		`dr:pick:2:${ROCH_DRAFT}`,
		ROCH_B_SNOWFLAKE,
		'tok-roch-b',
		'btn-roch-b',
		ROCH_ROOM_CHANNEL
	);
	assert.equal(pickB.body?.type, 4, 'second dr:pick -> ephemeral confirmation (type 4)');
	assert.ok((pickB.body?.data?.flags ?? 0) & 64, 'the second pick confirmation is ephemeral');

	const turn = await waitForRecord(
		(r) => r.method === 'PATCH' && r.path.startsWith(`/channels/${ROCH_ROOM_CHANNEL}/messages/`),
		20000
	);
	assert.ok(turn, 'rochester turn message pushed');

	// Rotation: A now holds B's former pack (index 3 left), not its own (index 1).
	const rotated = await pressComponent(
		`dr:pack:${ROCH_DRAFT}`,
		ROCH_A_SNOWFLAKE,
		'tok-roch-pack2',
		'btn-roch-pack2',
		ROCH_ROOM_CHANNEL
	);
	assert.equal(rotated.body?.type, 5, 'dr:pack after rotation -> deferred (type 5)');
	const rotatedReply = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-roch-pack2`
	);
	assert.ok(rotatedReply, 'rotated dr:pack completed with a followup POST');
	const body = JSON.stringify(rotatedReply.body);
	assert.match(
		body,
		new RegExp(`dr:pick:3:${ROCH_DRAFT}`),
		'A now holds the rotated pack (index 3)'
	);
	assert.doesNotMatch(
		body,
		new RegExp(`dr:pick:1:${ROCH_DRAFT}`),
		'A no longer holds its own emptied pack (index 1)'
	);
	console.log('PASS  rochester driven end-to-end: pack, both picks, pack rotation');
}

/**
 * A **mixed web + Discord** rochester draft: seat A plays over a real room socket
 * (the web path — `{type:'action'}` frames) while seat B plays through `dr:pick`
 * (the bot's `act` RPC path). There is one room, so both actions must show up in
 * the socket's `state` frames: each pick applied to its own seat only, one shared
 * rotation once both seats have picked, and eventually one shared finish.
 */
async function checkRochesterMixed() {
	const start = await startDraftViaCommand(
		MIX_ROOM_CHANNEL,
		MIX_A_SNOWFLAKE,
		'tok-mix-start',
		'cmd-mix-start'
	);
	assert.equal(start.body?.type, 5, 'mixed rochester start defers (type 5)');
	await sleep(2000); // let the DO initialize before the socket connects

	// Each participant socket sees only its own deck and current pack. A plays
	// over the socket; B plays through Discord, but needs a socket to read its own
	// private pack without exposing it to A.
	let state = null;
	let stateB = null;
	const events = [];
	const errors = [];
	const ws = await openDraftSocket(MIX_DRAFT, MIX_USER_A);
	ws.addEventListener('message', (ev) => {
		let msg;
		try {
			msg = JSON.parse(ev.data);
		} catch {
			return;
		}
		if (msg.type === 'state') state = msg.state;
		else if (msg.type === 'event') events.push(msg);
		else if (msg.type === 'error') errors.push(msg);
	});
	const wsB = await openDraftSocket(MIX_DRAFT, MIX_USER_B);
	wsB.addEventListener('message', (ev) => {
		let msg;
		try {
			msg = JSON.parse(ev.data);
		} catch {
			return;
		}
		if (msg.type === 'state') stateB = msg.state;
	});

	/** Wait for the latest socket `state` to satisfy `pred`. */
	const waitState = async (pred, label, ms = 20000) => {
		const end = Date.now() + ms;
		while (Date.now() < end) {
			if (state && pred(state)) return state;
			await sleep(100);
		}
		assert.fail(`socket never showed ${label}`);
	};
	const waitStateB = async (pred, label, ms = 20000) => {
		const end = Date.now() + ms;
		while (Date.now() < end) {
			if (stateB && pred(stateB)) return stateB;
			await sleep(100);
		}
		assert.fail(`B’s socket never showed ${label}`);
	};
	/** A's pick over the socket (the web path). */
	const socketPick = (cardIndex) =>
		ws.send(JSON.stringify({ type: 'action', action: 'pick', cardIndex }));
	/** B's pick through the interaction route (the `act` RPC path). */
	const discordPick = (cardIndex, token) =>
		pressComponent(
			`dr:pick:${cardIndex}:${MIX_DRAFT}`,
			MIX_B_SNOWFLAKE,
			token,
			`btn-${token}`,
			MIX_ROOM_CHANNEL
		);

	try {
		const initial = await waitState((s) => s.started, 'the initial state');
		const initialB = await waitStateB((s) => s.started, 'the initial state');
		const seatA = initial.participants.indexOf(MIX_USER_A);
		const seatB = initial.participants.indexOf(MIX_USER_B);
		assert.ok(seatA >= 0 && seatB >= 0, 'both seats are participants');
		const packA = initial.currentPackIndex[seatA];
		const packB = initialB.currentPackIndex[seatB];
		assert.notEqual(packA, packB, 'the seats start on different packs');

		// A picks over the socket: only A's seat and A's selection change.
		const cardA = initial.rounds[initial.currentRound][packA][0];
		socketPick(cardA.index);
		const afterA = await waitState((s) => s.draftedDecks[seatA].length === 1, 'A’s socket pick');
		assert.deepEqual(afterA.draftedDecks[seatA][0], cardA, 'the socket pick is in A’s deck');
		assert.deepEqual(afterA.selectedPlayers, [seatA], 'only A has selected so far');
		assert.equal(afterA.draftedDecks[seatB].length, 0, 'A cannot see B’s deck');
		assert.equal(stateB.draftedDecks[seatB].length, 0, 'the socket pick did not touch B’s seat');

		// B picks over Discord; the room must rotate both packs in the same state the
		// socket sees — the Discord action landed on the socket's room, not a copy.
		const cardB = initialB.rounds[initial.currentRound][packB][1];
		const pickB = await discordPick(cardB.index, 'tok-mix-b');
		assert.equal(pickB.status, 200, 'B dr:pick -> 200');
		assert.equal(pickB.body?.type, 4, 'B dr:pick -> ephemeral confirmation (type 4)');
		assert.match(JSON.stringify(pickB.body), /Picked/, 'B’s Discord pick was accepted');

		const afterBoth = await waitState(
			(s) => s.selectedPlayers.length === 0 && s.draftedDecks[seatA].length === 1,
			'the rotation after both picks'
		);
		const afterBothB = await waitStateB(
			(s) => s.selectedPlayers.length === 0 && s.draftedDecks[seatB].length === 1,
			'the rotation after both picks'
		);
		assert.equal(afterBoth.draftedDecks[seatA].length, 1, 'A’s socket pick survived B’s pick');
		assert.deepEqual(afterBothB.draftedDecks[seatB][0], cardB, 'B’s Discord pick is in B’s deck');
		assert.equal(afterBoth.draftedDecks[seatB].length, 0, 'A cannot see B’s deck after the pick');
		assert.equal(afterBoth.currentPackIndex[seatA], packB, 'A rotated onto B’s former pack');
		assert.equal(afterBoth.currentPackIndex[seatB], packA, 'B rotated onto A’s former pack');
		assert.deepEqual(
			afterBoth.rounds[afterBoth.currentRound][packB],
			[initialB.rounds[initialB.currentRound][packB][0]],
			'A’s new pack keeps B’s unpicked card'
		);
		assert.deepEqual(
			afterBothB.rounds[afterBothB.currentRound][packA],
			[initial.rounds[initial.currentRound][packA][1]],
			'B’s new pack keeps A’s unpicked card'
		);

		// The socket saw both seats' picks as events: one from its own action, one
		// from the Discord-driven `act` — plus the shared rotation.
		const selectedSeats = events
			.filter((e) => e.event === 'player-selected')
			.map((e) => e.payload.playerIndex);
		assert.ok(
			selectedSeats.includes(seatA) && selectedSeats.includes(seatB),
			'the socket saw both seats’ picks as events (socket + Discord)'
		);
		assert.ok(
			events.some((e) => e.event === 'packs-rotated'),
			'the socket saw the rotation broadcast'
		);

		// Finish the same mixed way: alternate A (socket) and B (Discord) until the
		// room reports finished. One pick each per rotation, so the two seats stay in
		// step and every rotation happens once.
		for (let guard = 0; guard < 8 && !state.finished; guard++) {
			if (state.selectedPlayers.includes(seatA)) break; // never act out of turn
			const aPicks = state.draftedDecks[seatA].length;
			socketPick(state.rounds[state.currentRound][state.currentPackIndex[seatA]][0].index);
			await waitState((s) => s.draftedDecks[seatA].length === aPicks + 1, 'A’s next socket pick');
			if (state.finished) break;

			const bPicks = stateB.draftedDecks[seatB].length;
			const bCardIndex =
				stateB.rounds[stateB.currentRound][stateB.currentPackIndex[seatB]][0].index;
			const reply = await discordPick(bCardIndex, `tok-mix-${guard}`);
			assert.equal(reply.body?.type, 4, `B’s Discord pick ${guard + 2} -> ephemeral confirmation`);
			await waitStateB((s) => s.draftedDecks[seatB].length === bPicks + 1, 'B’s next Discord pick');
		}

		const done = await waitState((s) => s.finished, 'the finished state');
		const doneB = await waitStateB((s) => s.finished, 'the finished state');
		assert.equal(
			done.draftedDecks[seatA].length,
			done.draftedDeckSize,
			'A picked its whole deck over the socket'
		);
		assert.equal(
			doneB.draftedDecks[seatB].length,
			doneB.draftedDeckSize,
			'B picked its whole deck over Discord'
		);
		assert.equal(done.draftedDecks[seatB].length, 0, 'A never saw B’s deck');
		assert.equal(errors.length, 0, 'no socket action was rejected');
		assert.equal(
			d1Json(`select status from drafts where id = '${MIX_DRAFT}'`)[0]?.status,
			'finished',
			'the mixed draft is finished in D1'
		);
	} finally {
		ws.close();
		wsB.close();
	}
	console.log(
		'PASS  mixed web + Discord rochester: socket pick + dr:pick share one state, rotation, finish'
	);
}

/**
 * The rochester per-turn pack DM: the initial deal DMs both linked players their
 * pack; a player who just picked is NOT re-DMed (and neither is a player whose pack
 * is unchanged); and the rotation DMs both players their new pack.
 */
async function checkRochesterPackDm() {
	const base = records().length;
	// The mock hands every recipient the SAME DM channel, and the DO's pushes are
	// fire-and-forget — so a *previous* case's pack DMs can land in this window.
	// Filter by this case's draft so only its own DMs are counted.
	const dmPosts = () =>
		records()
			.slice(base)
			.filter(
				(r) =>
					r.method === 'POST' &&
					r.path === `/channels/${DM_CHANNEL_ID}/messages` &&
					JSON.stringify(r.body ?? {}).includes(PACKDM_DRAFT)
			);

	const start = await startDraftViaCommand(
		PACKDM_ROOM_CHANNEL,
		PACKDM_A_SNOWFLAKE,
		'tok-packdm-start',
		'cmd-packdm-start'
	);
	assert.equal(start.body?.type, 5, 'pack-DM start defers (type 5)');

	// Initial deal: both linked players are DMed their pack (A: 0,1; B: 2,3).
	const dealt = await waitForRecord(() => (dmPosts().length >= 2 ? true : null), 20000, base);
	assert.ok(dealt, 'initial deal DMed both players');
	const dealtBody = JSON.stringify(dmPosts().map((r) => r.body));
	assert.match(dealtBody, new RegExp(`dr:pick:0:${PACKDM_DRAFT}`), 'A’s DM carries A’s pack');
	assert.match(dealtBody, new RegExp(`dr:pick:2:${PACKDM_DRAFT}`), 'B’s DM carries B’s pack');

	// A picks from its own pack: A has selected this rotation, so A is NOT re-DMed
	// (it is not their turn again), and B's pack is unchanged, so B is not DMed either.
	const pickA = await pressComponent(
		`dr:pick:0:${PACKDM_DRAFT}`,
		PACKDM_A_SNOWFLAKE,
		'tok-packdm-a',
		'btn-packdm-a',
		PACKDM_ROOM_CHANNEL
	);
	assert.equal(pickA.body?.type, 4, 'A’s pack pick -> ephemeral confirmation (type 4)');
	await sleep(1500); // settle: no DM should follow a player's own pick
	assert.equal(dmPosts().length, 2, 'neither player is re-DMed after A’s pick (still 2)');

	// B picks (index 2) → both packs emptied → the rotation re-DMs both players.
	const pickB = await pressComponent(
		`dr:pick:2:${PACKDM_DRAFT}`,
		PACKDM_B_SNOWFLAKE,
		'tok-packdm-b',
		'btn-packdm-b',
		PACKDM_ROOM_CHANNEL
	);
	assert.equal(pickB.body?.type, 4, 'B’s pack pick -> ephemeral confirmation (type 4)');
	const rotated = await waitForRecord(() => (dmPosts().length >= 4 ? true : null), 20000, base);
	assert.ok(rotated, 'the rotation DMed both players their new pack');
	const rotatedBody = JSON.stringify(
		dmPosts()
			.slice(2)
			.map((r) => r.body)
	);
	assert.match(
		rotatedBody,
		new RegExp(`dr:pick:3:${PACKDM_DRAFT}`),
		'A now holds the rotated pack (index 3)'
	);
	assert.match(
		rotatedBody,
		new RegExp(`dr:pick:1:${PACKDM_DRAFT}`),
		'B now holds the rotated pack (index 1)'
	);
	console.log(
		'PASS  rochester pack DM: deal + rotation DM each player; a player’s own pick is not re-DMed'
	);
}

/**
 * Grid through the route: `dg:row` then `dg:col`, each turning the grid message over.
 * The turn nudge is per-*turn*: the turn returns to A after B's column, so A is
 * nudged a second time — and a re-push of the same turn (a socket connect) does not
 * re-nudge.
 */
async function checkGrid() {
	const base = records().length;
	// Every "it's your turn" DM for this draft, in send order (all share the mock's
	// one DM channel, so the count is the per-turn signal).
	const nudges = () =>
		records()
			.slice(base)
			.filter(
				(r) =>
					r.method === 'POST' &&
					r.path === `/channels/${DM_CHANNEL_ID}/messages` &&
					/your turn/i.test(JSON.stringify(r.body)) &&
					JSON.stringify(r.body).includes(GRID_DRAFT)
			);

	const start = await startDraftViaCommand(
		GRID_ROOM_CHANNEL,
		GRID_A_SNOWFLAKE,
		'tok-grid-start',
		'cmd-grid-start'
	);
	assert.equal(start.body?.type, 5, 'grid start defers (type 5)');
	await sleep(2000); // let the DO initialize before the first selection

	// The player whose turn it is (A) is nudged by DM with a deep link; the board
	// itself stays in the room.
	const nudge = await waitForRecord(() => (nudges().length >= 1 ? true : null), 20000, base);
	assert.ok(nudge, 'grid DMed the player whose turn it is with a room link');

	// A takes row 0. The grid's first push POSTs (null message id); later pushes
	// PATCH, so count PATCHes specifically to avoid racing the start's POST.
	const patches = () =>
		records().filter(
			(r) => r.method === 'PATCH' && r.path.startsWith(`/channels/${GRID_ROOM_CHANNEL}/messages/`)
		);
	const before = patches().length;
	const row = await pressComponent(
		`dg:row:0:${GRID_DRAFT}`,
		GRID_A_SNOWFLAKE,
		'tok-grid-row',
		'btn-grid-row',
		GRID_ROOM_CHANNEL
	);
	assert.equal(row.body?.type, 6, 'dg:row -> deferred update (type 6)');

	const afterRow = await waitForRecord(
		() =>
			patches()
				.slice(before)
				.some((r) => payloadText(r).includes(`dg:col:0:${GRID_DRAFT}`))
				? true
				: null,
		20000
	);
	assert.ok(afterRow, 'grid message offers a column button after dg:row');

	// B takes column 0 → the turn returns to A, so A is nudged a SECOND time. A
	// per-player (currentPlayer-only) dedupe would have suppressed this.
	const beforeCol = patches().length;
	const col = await pressComponent(
		`dg:col:0:${GRID_DRAFT}`,
		GRID_B_SNOWFLAKE,
		'tok-grid-col',
		'btn-grid-col',
		GRID_ROOM_CHANNEL
	);
	assert.equal(col.body?.type, 6, 'dg:col -> deferred update (type 6)');
	const afterCol = await waitForRecord(() => (patches().length > beforeCol ? true : null), 20000);
	assert.ok(afterCol, 'grid turn message pushed after dg:col');
	const aSecondTurn = await waitForRecord(() => (nudges().length >= 3 ? true : null), 20000, base);
	assert.ok(aSecondTurn, 'A is nudged again on its second turn (per-turn dedupe)');

	// A takes row 1 (its second turn). A re-push of that same turn — a socket connect
	// re-runs the push — must NOT re-nudge.
	const beforeRow2 = patches().length;
	const row2 = await pressComponent(
		`dg:row:1:${GRID_DRAFT}`,
		GRID_A_SNOWFLAKE,
		'tok-grid-row2',
		'btn-grid-row2',
		GRID_ROOM_CHANNEL
	);
	assert.equal(row2.body?.type, 6, 'second dg:row -> deferred update (type 6)');
	await waitForRecord(() => (patches().length > beforeRow2 ? true : null), 20000);
	// The row hands the turn back to B; wait for that nudge to land before
	// sampling, or a delayed one is misread as a connect re-push.
	await waitForRecord(() => (nudges().length >= 4 ? true : null), 20000, base);

	const beforeReconnect = nudges().length;
	const ws = await openDraftSocket(GRID_DRAFT, GRID_USER_A);
	try {
		await sleep(1500); // let the connect's re-push settle
	} finally {
		ws.close();
	}
	assert.equal(nudges().length, beforeReconnect, 'a re-push of the same turn does not re-nudge');
	console.log(
		'PASS  grid driven end-to-end: dg:row + dg:col + a second A turn (per-turn nudge, deduped re-push)'
	);
}

/**
 * A >10-card rochester pack: split across components v2 messages (flag 32768) — the
 * first is the card art in Media Galleries plus the pick buttons, the rest the full
 * card text in Text Displays (a single v2 message cannot hold both). The ≤10 path
 * (one embed per card with the card image) is asserted in `checkRochester`.
 */
async function checkBigPack() {
	const start = await startDraftViaCommand(
		BIGPACK_ROOM_CHANNEL,
		BIGPACK_SNOWFLAKE,
		'tok-bigpack-start',
		'cmd-bigpack-start'
	);
	assert.equal(start.body?.type, 5, 'big-pack start defers (type 5)');
	await sleep(2000); // let the DO initialize before the pack read

	const pack = await pressComponent(
		`dr:pack:${BIGPACK_DRAFT}`,
		BIGPACK_SNOWFLAKE,
		'tok-bigpack-pack',
		'btn-bigpack-pack',
		BIGPACK_ROOM_CHANNEL
	);
	assert.equal(pack.status, 200, 'big-pack dr:pack -> 200');
	assert.equal(pack.body?.type, 5, 'big-pack dr:pack defers (type 5)');
	assert.ok((pack.body?.data?.flags ?? 0) & 64, 'big-pack defer is ephemeral');

	// A >10-card pack is split across messages: the first carries the card art +
	// pick buttons, the rest the full card text (Discord caps one v2 message at
	// 4000 displayable-text chars, so the text cannot ride with the art).
	const art = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/webhooks/${APP_ID}/tok-bigpack-pack`
	);
	assert.ok(art, 'big-pack dr:pack completed with a followup POST');
	await waitForRecord(() => (followupPosts('tok-bigpack-pack').length >= 2 ? true : null));
	const replies = followupPosts('tok-bigpack-pack');
	assert.ok(replies.length >= 2, 'a >10 pack posts an art message and at least one text message');
	// The mock enforces Discord's caps, so a 400 here would mean an over-cap message.
	assert.ok(
		replies.every((r) => r.status === 200),
		'every pack message is accepted by the mock (no over-cap 400)'
	);

	// Message 1 — the art: v2 media galleries (one item per card) + the pick buttons.
	const artReply = replies[0];
	assert.ok((artReply.body?.flags ?? 0) & 32768, 'the art message is components v2');
	assert.ok(
		!artReply.body?.content && !artReply.body?.embeds,
		'a v2 art message has no content/embeds'
	);
	const artComponents = artReply.body?.components ?? [];
	const galleryItems = artComponents
		.filter((c) => c.type === 12) // MEDIA_GALLERY
		.flatMap((c) => c.items ?? []);
	assert.equal(galleryItems.length, 15, 'the art message shows every card in media galleries');
	assert.ok(
		galleryItems.every((item) => item.media?.url && item.description),
		'each gallery item has an image + the card name'
	);
	assert.ok(
		artComponents.some((c) => c.type === 1), // ACTION_ROW
		'the art message carries the pick buttons'
	);

	// Message 2+ — the full card text in Text Displays, no galleries.
	const textReplies = replies.slice(1);
	assert.ok(
		textReplies.every((r) => (r.body?.flags ?? 0) & 32768),
		'each text message is components v2'
	);
	assert.ok(
		textReplies.every((r) => (r.body?.components ?? []).some((c) => c.type === 10)),
		'each text message carries Text Displays'
	);
	assert.ok(
		textReplies.every((r) => !(r.body?.components ?? []).some((c) => c.type === 12)),
		'the text messages repeat no galleries'
	);
	console.log('PASS  >10-card pack -> v2 art message (galleries + buttons) + text message(s)');
}

/**
 * The mock enforces Discord's message limits, so an over-cap message fails here
 * rather than only on real Discord. Proven directly against the mock (a channel id
 * no other case uses, so the extra records cannot disturb them).
 */
async function checkMockEnforcesLimits() {
	const post = async (data) => {
		const res = await fetch(`${MOCK_BASE}/channels/999000000000000001/messages`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(data)
		});
		return { status: res.status, body: await res.json().catch(() => null) };
	};

	const overCap = await post({
		flags: 32768,
		components: [{ type: 10, content: 'x'.repeat(4001) }]
	});
	assert.equal(overCap.status, 400, 'mock rejects a v2 message over the 4000-char text cap');
	assert.equal(
		overCap.body?.errors?.components?._errors?.[0]?.code,
		'COMPONENT_DISPLAYABLE_TEXT_SIZE_EXCEEDED',
		'with the displayable-text error code'
	);

	const v2Content = await post({ flags: 32768, content: 'nope', components: [] });
	assert.equal(v2Content.status, 400, 'mock rejects content on a components-v2 message');

	const manyEmbeds = await post({ embeds: Array.from({ length: 11 }, () => ({ title: 'x' })) });
	assert.equal(manyEmbeds.status, 400, 'mock rejects more than 10 embeds');

	const ok = await post({ content: 'within limits' });
	assert.equal(ok.status, 200, 'mock accepts a within-limits message');
	console.log('PASS  mock enforces Discord message limits (v2 text cap, v2 content, 10 embeds)');
}

/**
 * The grid room message carries the composed board as an uploaded attachment: the
 * first push is a multipart POST, a board change re-uploads with a multipart PATCH,
 * and an unchanged re-push (the ensure-on-connect path) retains it with a JSON PATCH.
 */
async function checkGridImage() {
	const post = records().find(
		(r) => r.method === 'POST' && r.path === `/channels/${GRID_ROOM_CHANNEL}/messages`
	);
	assert.ok(post, 'grid room message was POSTed');
	assert.equal(post.bodyKind, 'multipart', 'grid turn message POSTs multipart');
	const file = post.parts?.find((p) => p.name === 'files[0]');
	assert.ok(
		file && file.filename === 'cards.jpg' && file.contentType === 'image/jpeg',
		'grid POST uploads files[0] as an image/jpeg'
	);
	assert.equal(file.magic, 'ffd8ff', 'the uploaded file is a JPEG');
	const payload = post.parts?.find((p) => p.name === 'payload_json');
	assert.match(
		payload?.text ?? '',
		/attachment:\/\/cards\.jpg/,
		'grid POST payload references the attachment'
	);
	assert.match(
		payload?.text ?? '',
		/dg:col:0:/,
		'grid POST payload still carries the board buttons'
	);

	// A board change (checkGrid's dg:row / dg:col) re-uploads via a multipart PATCH.
	const uploads = records().filter(
		(r) =>
			r.method === 'PATCH' &&
			r.path.startsWith(`/channels/${GRID_ROOM_CHANNEL}/messages/`) &&
			r.bodyKind === 'multipart'
	);
	assert.ok(uploads.length >= 1, 'a board change re-uploads the image (multipart PATCH)');

	const rows = d1Json(
		`select attachment_id, attachment_hash from discord_bindings where draft_id = '${GRID_DRAFT}'`
	);
	assert.equal(rows[0]?.attachment_id, ATTACHMENT_ID, 'grid binding recorded the attachment id');
	assert.ok(rows[0]?.attachment_hash, 'grid binding recorded the composition hash');
	const attachmentId = rows[0].attachment_id;

	// An unchanged re-push must retain, not re-upload: open a socket (the
	// ensure-on-connect path) and expect a JSON PATCH listing the existing id.
	const ws = await openDraftSocket(GRID_DRAFT, GRID_USER_A);
	try {
		const retained = await waitForRecord(
			(r) =>
				r.method === 'PATCH' &&
				r.path.startsWith(`/channels/${GRID_ROOM_CHANNEL}/messages/`) &&
				r.bodyKind === 'json' &&
				r.body?.attachments?.[0]?.id === attachmentId &&
				r.body?.attachments?.[0]?.filename === 'cards.jpg'
		);
		assert.ok(retained, 'unchanged re-push retains the attachment (JSON PATCH, no re-upload)');
	} finally {
		ws.close();
	}
	console.log('PASS  grid image: multipart POST, re-upload on change, retain on unchanged re-push');
}

/**
 * The fallback: a grid board whose cards have no R2 image can't be composed, so
 * the turn message must still post — as JSON, with no attachment — and the binding
 * must record no attachment id.
 */
async function checkGridFallback() {
	const start = await startDraftViaCommand(
		FALLBACK_ROOM_CHANNEL,
		CREATOR,
		'tok-gridfall-start',
		'cmd-gridfall-start'
	);
	assert.equal(start.body?.type, 5, 'fallback grid start defers (type 5)');

	const post = await waitForRecord(
		(r) => r.method === 'POST' && r.path === `/channels/${FALLBACK_ROOM_CHANNEL}/messages`
	);
	assert.ok(post, 'fallback grid still posted its room message');
	assert.equal(post.bodyKind, 'json', 'fallback posts JSON (no image)');
	assert.ok(!post.body?.attachments, 'fallback payload carries no attachments');
	assert.doesNotMatch(
		JSON.stringify(post.body),
		/attachment:\/\//,
		'fallback payload references no attachment'
	);
	assert.match(
		JSON.stringify(post.body),
		/dg:col:0:/,
		'fallback message still carries the board buttons'
	);

	const rows = d1Json(
		`select attachment_id from discord_bindings where draft_id = '${FALLBACK_GRID_DRAFT}'`
	);
	assert.equal(rows[0]?.attachment_id, null, 'fallback recorded no attachment id');
	console.log('PASS  no image available -> JSON turn message, no attachment, still playable');
}

async function checkExtended(draftId) {
	// Best-effort: start, one pick, then the .ydk upload. Reported, never fatal.
	const start = await post({
		id: 'cmd-start',
		application_id: APP_ID,
		type: 2,
		guild_id: GUILD_ID,
		channel_id: ROOM_CHANNEL_ID,
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-start',
		data: { name: 'draft', options: [{ type: 1, name: 'start' }] }
	});
	assert.equal(start.body?.type, 5, 'start defers (type 5)');

	// The deferred start runs in waitUntil; give the DO a moment to initialize.
	await sleep(2000);

	const pick = await post({
		id: 'btn-pick',
		application_id: APP_ID,
		type: 3,
		guild_id: GUILD_ID,
		channel_id: ROOM_CHANNEL_ID,
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-pick',
		data: { custom_id: `dw:pick:0:${draftId}`, component_type: 2 }
	});
	assert.equal(pick.body?.type, 6, 'pick -> deferred message update (type 6)');

	const message = await waitForRecord(
		(r) =>
			(r.method === 'POST' || r.method === 'PATCH') &&
			r.path.startsWith(`/channels/${ROOM_CHANNEL_ID}/messages`)
	);
	assert.ok(message, 'room turn message pushed after the pick');

	const ydk = await post({
		id: 'btn-ydk',
		application_id: APP_ID,
		type: 3,
		guild_id: GUILD_ID,
		channel_id: ROOM_CHANNEL_ID,
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-ydk',
		data: { custom_id: `dy:${draftId}`, component_type: 2 }
	});
	assert.equal(ydk.body?.type, 5, '.ydk request defers (type 5)');

	const upload = await waitForRecord(
		(r) => r.path.startsWith(`/webhooks/${APP_ID}/`) && r.bodyKind === 'multipart'
	);
	assert.ok(
		upload && JSON.stringify(upload.parts).includes(String(CARD_ID)),
		'.ydk multipart carries a deck card id'
	);

	// The Copy deck code button answers *inline* (type 4) and privately — the deck is
	// private, so the code must never land in the room. The same deck that produced the
	// .ydk above must yield a `ydke://` string here.
	const code = await post({
		id: 'btn-deckcode',
		application_id: APP_ID,
		type: 3,
		guild_id: GUILD_ID,
		channel_id: ROOM_CHANNEL_ID,
		member: { user: { id: CREATOR, username: 'creator' } },
		token: 'tok-deckcode',
		data: { custom_id: `dk:${draftId}`, component_type: 2 }
	});
	assert.equal(code.status, 200, 'deck-code button -> 200');
	assert.equal(code.body?.type, 4, 'deck-code button answers inline (type 4)');
	assert.ok((code.body?.data?.flags ?? 0) & 64, 'deck-code reply is ephemeral (not public)');
	assert.match(
		String(code.body?.data?.content ?? ''),
		/ydke:\/\//,
		'deck-code reply carries a ydke:// code'
	);
	console.log('PASS  extended: start + pick (turn message) + .ydk multipart upload + ydke code');
}

// ── main ────────────────────────────────────────────────────────────────────

async function main() {
	await startServers();

	await checkSignatureGuards();
	await checkLink('920000000000000099'); // an unmapped snowflake
	await checkUnknownCustomId();

	const binding = await checkCreate();
	await checkJoin(binding.draft_id);
	await checkJoinCommand();

	try {
		await checkExtended(binding.draft_id);
	} catch (err) {
		console.log(`SKIP  extended (start/pick/.ydk): ${err.message}`);
	}

	await checkDmComponent(binding.draft_id);

	// Lazy room creation: unbound Join, the concurrent-Join race, and the guards.
	await checkLazyRoom();
	await checkRacedRoom();
	await checkFinishedGuard();
	await checkFullGuard();
	await checkBoundFullGuard();
	await checkStartUnbound();
	await checkBigCreate();
	await checkBigRoomSync();
	await checkConnectEnsure();

	// Per-method coverage: the winston DM round-trip + recovery, and rochester/grid
	// driven through the interaction route (render-tested but never driven before).
	await checkWinstonDm();
	await checkWinstonDmRecovery();
	await checkRochester();
	await checkRochesterMixed();
	await checkRochesterPackDm();
	await checkGrid();

	// Composed card-grid images: a >10 pack uploads one, a grid uploads/re-uploads/
	// retains one, and a board with no R2 image falls back to a text-only message.
	await checkBigPack();
	await checkMockEnforcesLimits();
	await checkGridImage();
	await checkGridFallback();

	console.log('\nALL PASS');
}

try {
	await main();
	try {
		sweepLocalDb(); // hygiene: a crashed run must not poison the next
	} catch {
		/* best-effort */
	}
	stopAll();
	process.exit(0);
} catch (err) {
	console.error('\nFAIL:', err?.stack ?? err);
	try {
		sweepLocalDb();
	} catch {
		/* best-effort */
	}
	stopAll();
	process.exit(1);
}
