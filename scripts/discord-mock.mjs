#!/usr/bin/env node
/**
 * Offline Discord REST mock — a dependency-free Node `http` server that stands in
 * for `https://discord.com/api/v10` so the bot can be exercised with zero network
 * calls. It records every request (method, path, headers, parsed body or raw
 * multipart) to a JSON file and returns canned responses for the endpoints the
 * bot uses; any other path returns 404 (still recorded).
 *
 * Launch the mock:
 *   node scripts/discord-mock.mjs
 *   MOCK_PORT=4192 MOCK_LOG=/tmp/opencode/discord-mock.json node scripts/discord-mock.mjs
 * The startup line prints the port and the recorded-requests JSON path.
 *
 * Launch the Worker against it:
 *   wrangler dev worker/index.ts --port 4191 --infer-origin-from-routes=false \
 *     --var DISCORD_API_BASE:http://localhost:4192 \
 *     --var DISCORD_PUBLIC_KEY:<hex> \
 *     --var BETTER_AUTH_URL:http://localhost:4191
 *
 * `scripts/discord-selfcheck.mjs` does both of these itself and asserts on the log.
 */
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const PORT = Number(process.env.MOCK_PORT || 4192);
const LOG = process.env.MOCK_LOG || join(tmpdir(), `discord-mock-${process.pid}.json`);

const CHANNEL_ID = '900000000000000001';
const MESSAGE_ID = '900000000000000002';
// The attachment id the mock reports for a message that uploaded a file; the bot
// records it on the binding so a later re-push can retain instead of re-uploading.
const ATTACHMENT_ID = '900000000000000077';
// Fixed ids the bot relies on: the DM channel + its (deleted) message, and the
// interaction's original message read back by `captureAnnouncement`. Kept in
// lockstep with scripts/discord-selfcheck.mjs.
const DM_CHANNEL_ID = '900000000000000099';
const DM_MESSAGE_ID = '900000000000000098';
const ANNOUNCEMENT_CHANNEL_ID = '900000000000000088';
const ANNOUNCEMENT_MESSAGE_ID = '900000000000000089';
// A recipient whose FIRST DM-channel create fails with 50007 (DMs closed) — the
// bot must warn the room once and then recover on a later successful send.
const DM_FAIL_RECIPIENT = '910000000000000009';
const dmChannelAttempts = new Map();

// Channel ids are handed out in create order (…001, …002, …). Distinct ids matter
// for the concurrent-join case: the losing create must be a different thread from
// the winner's, because the loser DELETEs exactly the thread it just made.
let channelSeq = 0;
const nextChannelId = () => String(BigInt(CHANNEL_ID) + BigInt(channelSeq++));

/** The `{id, name, type}` guild channels created so far, so a parent lookup finds one. */
const guildChannels = [];
/**
 * Threads the mock treats as archived: every thread starts archived here, standing
 * in for the documented "can archive early under pressure" behaviour, so the bot's
 * unarchive-and-retry guard is exercised on each thread's first message write.
 */
const archivedThreads = new Set();

/** The id/guild segment of a `/channels/{id}…` or `/guilds/{guild}…` path. */
const idAt2 = (path) => path.split('/')[2];

// Canned responses keyed by (method, path). Order matters only where patterns
// could overlap; each regex is anchored to a full segment shape. A route may use
// `handle({body, path}) -> {status, payload}` when it needs request state.
const ROUTES = [
	{
		method: 'GET',
		re: /^\/guilds\/[^/]+\/channels$/,
		handle: ({ path }) => ({
			status: 200,
			payload: guildChannels.filter((c) => c.guildId === idAt2(path))
		})
	},
	{
		method: 'POST',
		re: /^\/guilds\/[^/]+\/channels$/,
		handle: ({ body, path }) => {
			const channel = {
				id: nextChannelId(),
				name: body?.name,
				type: body?.type ?? 0,
				guildId: idAt2(path)
			};
			guildChannels.push(channel);
			return { status: 201, payload: channel };
		}
	},
	{ method: 'PUT', re: /^\/applications\/[^/]+\/guilds\/[^/]+\/commands$/, status: 200, body: [] },
	{ method: 'PUT', re: /^\/applications\/[^/]+\/commands$/, status: 200, body: [] },
	// The interaction's original message, read back by `captureAnnouncement` so the
	// DO can refresh the public announcement's seat count as web joiners appear.
	{
		method: 'GET',
		re: /^\/webhooks\/[^/]+\/[^/]+\/messages\/@original$/,
		status: 200,
		body: { id: ANNOUNCEMENT_MESSAGE_ID, channel_id: ANNOUNCEMENT_CHANNEL_ID }
	},
	// Interaction followups (POST) and edits of the original (PATCH) — where the
	// deferred replies actually land (e.g. the pack messages), so they must be
	// validated like a channel message write.
	{
		method: 'POST',
		re: /^\/webhooks\/[^/]+\/[^/]+$/,
		handle: ({ body, bodyKind, parts }) => webhookMessage(body, bodyKind, parts)
	},
	{
		method: 'PATCH',
		re: /^\/webhooks\/[^/]+\/[^/]+\/messages\/[^/]+$/,
		handle: ({ body, bodyKind, parts }) => webhookMessage(body, bodyKind, parts)
	},
	// Bot DM channel. The recovery test's recipient fails its FIRST create with
	// 50007 (DMs closed) so the bot's warn-once + recover-on-success path runs;
	// every other call returns the (idempotent) DM channel.
	{
		method: 'POST',
		re: /^\/users\/@me\/channels$/,
		handle: ({ body }) => {
			const recipient = body?.recipient_id;
			if (recipient === DM_FAIL_RECIPIENT) {
				const attempts = (dmChannelAttempts.get(recipient) ?? 0) + 1;
				dmChannelAttempts.set(recipient, attempts);
				if (attempts === 1)
					return {
						status: 403,
						payload: { message: 'Cannot send messages to this user', code: 50007 }
					};
			}
			return { status: 200, payload: { id: DM_CHANNEL_ID, type: 1 } };
		}
	},
	// A room is a private thread in the shared `#drafts` parent.
	{
		method: 'POST',
		re: /^\/channels\/[^/]+\/threads$/,
		handle: ({ body }) => {
			const thread = { id: nextChannelId(), type: body?.type ?? 12 };
			archivedThreads.add(thread.id);
			return { status: 201, payload: thread };
		}
	},
	// Private-thread membership (the bot's per-user access grant). Like a message
	// write, adding a member to an archived thread fails with 50083, so the bot's
	// unarchive-and-retry guard must cover this route too.
	{
		method: 'PUT',
		re: /^\/channels\/[^/]+\/thread-members\/[^/]+$/,
		handle: ({ path }) =>
			archivedThreads.has(idAt2(path))
				? { status: 400, payload: { message: 'Thread is archived', code: 50083 } }
				: { status: 204, payload: null }
	},
	{
		method: 'POST',
		re: /^\/channels\/[^/]+\/messages$/,
		handle: ({ path, method, bodyKind, body, parts }) =>
			messageWrite(idAt2(path), method, bodyKind, body, parts)
	},
	{
		method: 'PATCH',
		re: /^\/channels\/[^/]+\/messages\/[^/]+$/,
		handle: ({ path, method, bodyKind, body, parts }) =>
			messageWrite(idAt2(path), method, bodyKind, body, parts)
	},
	// Unarchive: the bot's recovery PATCH clears the mock's simulated archive.
	{
		method: 'PATCH',
		re: /^\/channels\/[^/]+$/,
		handle: ({ body, path }) => {
			const id = idAt2(path);
			if (body?.archived === false) archivedThreads.delete(id);
			return { status: 200, payload: { id } };
		}
	},
	{ method: 'GET', re: /^\/channels\/[^/]+$/, status: 204, body: null },
	{ method: 'PUT', re: /^\/channels\/[^/]+$/, status: 204, body: null },
	{ method: 'DELETE', re: /^\/channels\/[^/]+$/, status: 204, body: null }
];

/**
 * A message write to an archived thread is rejected with JSON code 50083. A PATCH
 * to the DM channel 404s (a deleted DM message), so the bot's repost-in-DM path
 * runs; a DM message POST returns the fixed `DM_MESSAGE_ID`. A multipart write
 * uploaded a file (`files[0]`), so the response reports its attachment id — the
 * bot records it on the binding to retain instead of re-uploading later.
 */
function messageWrite(channelId, method, bodyKind, body, parts) {
	if (archivedThreads.has(channelId))
		return { status: 400, payload: { message: 'Thread is archived', code: 50083 } };
	if (channelId === DM_CHANNEL_ID && method === 'PATCH')
		return { status: 404, payload: { message: 'Unknown Message', code: 10008 } };
	// Enforce Discord's message limits here so an over-cap message fails the
	// self-check offline instead of only on real Discord (e.g. a components-v2
	// message whose displayable text exceeds 4000 chars). Multipart carries its JSON
	// payload in the `payload_json` part.
	const data =
		bodyKind === 'multipart' ? safeJson(parts?.find((p) => p.name === 'payload_json')?.text) : body;
	const invalid = validateMessage(data, bodyKind, parts);
	if (invalid) return invalid;
	const payload = { id: channelId === DM_CHANNEL_ID ? DM_MESSAGE_ID : MESSAGE_ID };
	if (bodyKind === 'multipart')
		payload.attachments = [{ id: ATTACHMENT_ID, filename: 'cards.jpg' }];
	return { status: 200, payload };
}

/** A followup POST or an `@original` edit — validated like a channel message write. */
function webhookMessage(body, bodyKind, parts) {
	const data =
		bodyKind === 'multipart' ? safeJson(parts?.find((p) => p.name === 'payload_json')?.text) : body;
	const invalid = validateMessage(data, bodyKind, parts);
	if (invalid) return invalid;
	return { status: 200, payload: { id: MESSAGE_ID } };
}

// Discord's message limits (the subset the bot can plausibly hit), enforced by the
// mock. `v2Text` is the components-v2 displayable-text budget.
const LIMITS = { content: 2000, embeds: 10, embedChars: 6000, components: 40, v2Text: 4000 };

function safeJson(text) {
	try {
		return text ? JSON.parse(text) : null;
	} catch {
		return null;
	}
}

/** A 400 in Discord's error shape, or null when the payload is within limits. */
function validateMessage(data, bodyKind, parts) {
	if (!data || typeof data !== 'object') return null;
	const fail = (code, message, errors) => ({ status: 400, payload: { message, code, errors } });
	const form = (field, code, message) =>
		fail('Invalid Form Body', 50035, { [field]: { _errors: [{ code, message }] } });

	if (typeof data.content === 'string' && data.content.length > LIMITS.content)
		return form('content', 'BASE_TYPE_MAX_LENGTH', `Must be ${LIMITS.content} or fewer in length.`);
	if (Array.isArray(data.embeds) && data.embeds.length > LIMITS.embeds)
		return form('embeds', 'BASE_TYPE_MAX_LENGTH', `Must be ${LIMITS.embeds} or fewer in length.`);
	if (Array.isArray(data.embeds) && embedChars(data.embeds) > LIMITS.embedChars)
		return form(
			'embeds',
			'EMBED_TOTAL_CHARACTERS_EXCEEDED',
			`Embed size exceeds maximum size of ${LIMITS.embedChars}`
		);
	if (Array.isArray(data.components) && countComponents(data.components) > LIMITS.components)
		return form(
			'components',
			'BASE_TYPE_MAX_LENGTH',
			`Must be ${LIMITS.components} or fewer in length.`
		);

	if ((data.flags ?? 0) & 32768) {
		// A components-v2 message carries no content/embeds and caps its total
		// displayable text (Text Displays + media-gallery captions).
		if (data.content || (Array.isArray(data.embeds) && data.embeds.length))
			return fail('Invalid Form Body', 50035, {
				_errors: [
					{
						code: 'COMPONENT_V2_CONTENT_NOT_ALLOWED',
						message: 'Content and embeds are not allowed on a components v2 message.'
					}
				]
			});
		if (v2Text(data.components ?? []) > LIMITS.v2Text)
			return form(
				'components',
				'COMPONENT_DISPLAYABLE_TEXT_SIZE_EXCEEDED',
				`Components displayable text size exceeds maximum size of ${LIMITS.v2Text}`
			);
	}

	const files = bodyKind === 'multipart' ? (parts ?? []).filter((p) => p.filename).length : 0;
	if (files > LIMITS.attachments)
		return form(
			'attachments',
			'BASE_TYPE_MAX_LENGTH',
			`Must be ${LIMITS.attachments} or fewer in length.`
		);
	return null;
}

/** Total displayable text in a components-v2 tree: Text Displays + gallery captions. */
function v2Text(components) {
	let n = 0;
	for (const c of components ?? []) {
		if (!c || typeof c !== 'object') continue;
		if (c.type === 10) n += (c.content ?? '').length; // Text Display
		if (c.type === 12) for (const item of c.items ?? []) n += (item?.description ?? '').length; // Media Gallery
		if (c.type === 11) n += (c.description ?? '').length; // Thumbnail
		if (Array.isArray(c.components)) n += v2Text(c.components); // Section / Action Row / Container
	}
	return n;
}

/** Every component in a tree, nested ones included (Discord's 40-component cap). */
function countComponents(components) {
	let n = 0;
	for (const c of components ?? []) {
		if (!c || typeof c !== 'object') continue;
		n += 1;
		if (Array.isArray(c.components)) n += countComponents(c.components);
	}
	return n;
}

/** Total characters across a message's embeds (Discord's 6000-char cap). */
function embedChars(embeds) {
	let n = 0;
	for (const e of embeds ?? []) {
		n += (e?.title?.length ?? 0) + (e?.description?.length ?? 0);
		n += (e?.footer?.text?.length ?? 0) + (e?.author?.name?.length ?? 0);
		for (const f of e?.fields ?? []) n += (f?.name?.length ?? 0) + (f?.value?.length ?? 0);
	}
	return n;
}

const requests = [];

/** Split a multipart body into `{name, filename, contentType, size, text|magic}` parts. */
function parseMultipart(buf, contentType) {
	const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
	if (!m) return [];
	const boundary = Buffer.from(`--${(m[1] || m[2]).trim()}`);
	const parts = [];
	let at = buf.indexOf(boundary);
	while (at !== -1) {
		const after = at + boundary.length;
		if (buf.slice(after, after + 2).toString() === '--') break; // closing boundary
		const headerEnd = buf.indexOf('\r\n\r\n', after);
		if (headerEnd === -1) break;
		const next = buf.indexOf(boundary, headerEnd);
		if (next === -1) break;
		const headers = buf.slice(after, headerEnd).toString('utf8');
		// The body runs up to the CRLF that precedes the next boundary.
		const content = buf.slice(headerEnd + 4, next - 2);
		const partType = /content-type:\s*([^\r\n]+)/i.exec(headers)?.[1]?.trim() ?? null;
		parts.push({
			name: /name="([^"]*)"/i.exec(headers)?.[1] ?? null,
			filename: /filename="([^"]*)"/i.exec(headers)?.[1] ?? null,
			contentType: partType,
			size: content.length,
			// Image bytes stay out of the JSON log; text parts (payload_json, a
			// `.ydk`) are recorded verbatim so assertions can read them.
			...(partType?.startsWith('image/')
				? { magic: content.slice(0, 3).toString('hex') }
				: { text: content.toString('utf8') })
		});
		at = next;
	}
	return parts;
}

function parseBody(buf, contentType) {
	if (contentType.includes('multipart/form-data')) {
		return { bodyKind: 'multipart', body: null, parts: parseMultipart(buf, contentType) };
	}
	const raw = buf.toString('utf8');
	if (contentType.includes('application/json') && raw) {
		try {
			return { bodyKind: 'json', body: JSON.parse(raw) };
		} catch {
			/* fall through */
		}
	}
	return { bodyKind: 'raw', body: raw || null };
}

/** Persist the recorded requests. Re-written after routing so each record carries
 *  the response `status` (the self-check asserts on 200s and on enforced 400s). */
function writeLog() {
	try {
		writeFileSync(LOG, JSON.stringify(requests, null, 2));
	} catch (err) {
		console.error(`discord-mock: could not write ${LOG}: ${err}`);
	}
}

const server = createServer((req, res) => {
	const chunks = [];
	req.on('data', (chunk) => chunks.push(chunk));
	req.on('end', () => {
		const path = (req.url || '/').split('?')[0];
		const { bodyKind, body, parts } = parseBody(
			Buffer.concat(chunks),
			req.headers['content-type'] || ''
		);
		const record = {
			method: req.method,
			path: req.url,
			headers: req.headers,
			bodyKind,
			body,
			parts
		};
		requests.push(record);

		const route = ROUTES.find((r) => r.method === req.method && r.re.test(path));
		if (!route) {
			record.status = 404;
			writeLog();
			res.writeHead(404, { 'content-type': 'application/json' });
			res.end('{"message":"not mocked","code":0}');
			return;
		}
		// `body` may be a static value, a factory (fresh ids), or a `handle` for a
		// route that needs the request body/path.
		const { status, payload } = route.handle
			? route.handle({ body, parts, bodyKind, path, method: req.method })
			: {
					status: route.status,
					payload: typeof route.body === 'function' ? route.body() : route.body
				};
		record.status = status;
		writeLog();
		if (payload === null) {
			res.writeHead(status);
			res.end();
			return;
		}
		res.writeHead(status, { 'content-type': 'application/json' });
		res.end(JSON.stringify(payload));
	});
});

server.listen(PORT, () => {
	console.log(`discord-mock listening on http://localhost:${PORT} — recording to ${LOG}`);
});
