import { getDb } from '#lib/server/db/index.ts';
import { recordError, recordStage } from './diagnostics.ts';
import type { InteractionCallbackData } from './types.ts';

export const DISCORD_API = 'https://discord.com/api/v10';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Seconds to wait before a 429 retry: the `Retry-After` header, else body `retry_after`. */
async function retryAfterSeconds(res: Response): Promise<number> {
	const header = res.headers.get('Retry-After');
	if (header !== null) return Number(header) || 0;
	const body = (await res
		.clone()
		.json()
		.catch(() => null)) as { retry_after?: number } | null;
	return body?.retry_after ?? 0;
}

/** The JSON `code` in a non-2xx body, or undefined. Never throws. */
async function errorCode(res: Response): Promise<number | undefined> {
	const body = (await res
		.clone()
		.json()
		.catch(() => null)) as { code?: number } | null;
	return body?.code;
}

/**
 * The channel id when `path` writes into a channel/thread and can hit the archived
 * error (50083): a message write, or a thread-member add (a joiner added to an
 * archived thread fails the same way). Else null.
 */
function messageChannelId(path: string): string | null {
	const m = /^\/channels\/([^/]+)\/(?:messages|thread-members)(?:\/|$)/.exec(path);
	return m ? m[1] : null;
}

/**
 * Call the Discord REST API with the bot token. Retries once on HTTP 429 after
 * the advertised delay. Never throws on a non-2xx: logs and returns the response
 * so callers decide what to do.
 */
export async function discordApi(
	env: Env,
	path: string,
	init: RequestInit = {}
): Promise<Response> {
	const headers = new Headers(init.headers);
	headers.set('Authorization', `Bot ${env.DISCORD_BOT_TOKEN}`);
	// A FormData body must keep the runtime's own multipart Content-Type (with its
	// boundary); forcing JSON here would corrupt it. Every other call is JSON.
	if (!(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
	// Test seam: an offline Discord mock can stand in via DISCORD_API_BASE (passed
	// to `wrangler dev` with --var in the self-check); production leaves it unset.
	const base = (env as unknown as { DISCORD_API_BASE?: string }).DISCORD_API_BASE || DISCORD_API;
	const url = path.startsWith('http') ? path : `${base}${path}`;

	let res = await fetch(url, { ...init, headers });
	if (res.status === 429) {
		const seconds = await retryAfterSeconds(res);
		await sleep(seconds * 1000);
		res = await fetch(url, { ...init, headers });
	}
	// A write into an archived thread fails with JSON code 50083, and threads can
	// archive *early* under pressure. Unarchive and replay the request once. The
	// unarchive call is a raw fetch (not routed back through here), so no recursion.
	if (!res.ok) {
		const channelId = messageChannelId(path);
		if (channelId && (await errorCode(res)) === 50083) {
			console.warn(`Discord: thread ${channelId} archived, unarchiving for ${path}`);
			await fetch(`${base}/channels/${channelId}`, {
				method: 'PATCH',
				headers,
				body: JSON.stringify({ archived: false })
			}).catch(() => {});
			res = await fetch(url, { ...init, headers });
		}
	}
	// The outbound method and a token-redacted path, for both the error and the
	// success breadcrumb below.
	const method = init.method ?? 'GET';
	const safePath = path.replace(/(\/webhooks\/\d+\/)[^/]+/, '$1[token]');
	if (!res.ok) {
		// Read (a clone of) the error body so a failed edit is visible in `wrangler
		// tail`; the original body stays readable for the caller. Never throws.
		const body = await res
			.clone()
			.text()
			.catch(() => '');
		console.error(
			`Discord API ${init.method ?? 'GET'} ${safePath} → ${res.status} ${body.slice(0, 500)}`
		);
		// Durable capture: an outbound call is invisible in the tail, and a rejected
		// edit is otherwise silent when the caller ignores the response. Redact the
		// webhook token segment so no credential lands in `meta`; never throws.
		try {
			const db = getDb();
			await recordError(db, 'discord-api', new Error(`HTTP ${res.status}`), {
				method,
				path: safePath,
				status: res.status,
				body: body.slice(0, 1500)
			});
			await recordStage(db, `api:${method} ${safePath}`, { status: res.status });
		} catch (e) {
			console.error('Discord diagnostics failed', e);
		}
	} else if (safePath.includes('/webhooks/')) {
		// Success breadcrumb for interaction-completion calls (edits + followups): a
		// stalled "thinking" interaction leaves no other evidence in the tail. Never
		// throws.
		try {
			await recordStage(getDb(), `api:${method} ${safePath}`, { status: res.status });
		} catch (e) {
			console.error('Discord diagnostics failed', e);
		}
	}
	return res;
}

/**
 * `payload_json` + one `files[0]` JPEG — the multipart body a message POST/PATCH
 * uses to attach the composed card grid. Passed straight to `discordApi`, which
 * leaves a FormData body's Content-Type (and its boundary) alone.
 */
export function multipartMessage(
	data: Record<string, unknown>,
	image: { filename: string; bytes: Uint8Array }
): FormData {
	const form = new FormData();
	form.set('payload_json', JSON.stringify(data));
	form.set('files[0]', new File([image.bytes.slice()], image.filename, { type: 'image/jpeg' }));
	return form;
}

/** Edit the message sent as the initial interaction response. */
export async function editOriginal(
	env: Env,
	applicationId: string,
	token: string,
	data: InteractionCallbackData
): Promise<void> {
	await discordApi(env, `/webhooks/${applicationId}/${token}/messages/@original`, {
		method: 'PATCH',
		body: JSON.stringify(data)
	});
}

/** Send a followup message for an interaction. */
export async function createFollowup(
	env: Env,
	applicationId: string,
	token: string,
	data: InteractionCallbackData
): Promise<void> {
	await discordApi(env, `/webhooks/${applicationId}/${token}`, {
		method: 'POST',
		body: JSON.stringify(data)
	});
}

/**
 * Send a followup as `multipart/form-data`: a `payload_json` part plus one
 * attached file (used to return a `.ydk`). `discordApi` forces
 * `Content-Type: application/json`, which would corrupt a FormData body, so this
 * posts directly — same base seam and same single 429 retry.
 */
export async function createFollowupWithFile(
	env: Env,
	applicationId: string,
	token: string,
	data: InteractionCallbackData,
	file: { filename: string; content: string }
): Promise<void> {
	const form = new FormData();
	form.set('payload_json', JSON.stringify(data));
	form.set('files[0]', new File([file.content], file.filename, { type: 'text/plain' }));
	// No Content-Type: the runtime adds the multipart boundary.
	const headers = new Headers({ Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` });
	const base = (env as unknown as { DISCORD_API_BASE?: string }).DISCORD_API_BASE || DISCORD_API;
	const url = `${base}/webhooks/${applicationId}/${token}`;

	let res = await fetch(url, { method: 'POST', headers, body: form });
	if (res.status === 429) {
		await sleep((await retryAfterSeconds(res)) * 1000);
		res = await fetch(url, { method: 'POST', headers, body: form });
	}
	if (!res.ok) {
		console.error(`Discord followup upload → ${res.status}`);
		// Durable capture: a rejected upload is otherwise silent (the caller ignores
		// the response). Redact the webhook token; never throws.
		try {
			await recordError(getDb(), 'discord-api', new Error(`HTTP ${res.status}`), {
				method: 'POST',
				path: `/webhooks/${applicationId}/[token]`,
				status: res.status
			});
		} catch (e) {
			console.error('Discord diagnostics failed', e);
		}
	}
}
