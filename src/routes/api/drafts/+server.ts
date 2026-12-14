import { env, waitUntil } from 'cloudflare:workers';
import { desc, eq, inArray } from 'drizzle-orm';
import { getDb } from '#lib/server/db/index.ts';
import { drafts, publicCubes, user } from '#lib/server/db/schema.ts';
import { fail } from '#lib/server/api.ts';
import { createDraft } from '#lib/server/draft-create.ts';
import { discordUserIdFor } from '#lib/discord/identity.ts';
import { announceLfg, summaryForDraft } from '#lib/discord/announce.ts';
import { webUrlFor } from '#lib/discord/render.ts';
import type { CreateDraftRequest } from '#lib/api/types.ts';

export const prerender = false;

const ID_CHUNK = 100; // D1 caps each statement at 100 bound params.

const chunk = <T>(arr: T[], size: number): T[][] => {
	const out: T[][] = [];
	for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
	return out;
};

/** Create a draft then bulk-insert its cubes. Written only by the creator. */
export const POST = async ({ request, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');

	const body = (await request.json().catch(() => null)) as CreateDraftRequest | null;
	if (!body) return fail(400, 'Expected { draft, cubes }');

	// Advertising needs somewhere to mention the creator, so require a linked
	// Discord account up front — before the draft row exists.
	if (body.advertise === true && !(await discordUserIdFor(getDb(), locals.user.id)))
		return fail(403, 'Link a Discord account to advertise a draft.');

	const r = await createDraft(getDb(), body, locals.user.id);
	if (!r.ok) return fail(r.status, r.error);

	// Fire-and-forget: the draft is already live, so a failed advert must never
	// break the response. `waitUntil` keeps the Worker alive for the post, and the
	// catch keeps a throw from surfacing anywhere.
	if (body.advertise === true) {
		waitUntil(
			(async () => {
				try {
					const summary = await summaryForDraft(getDb(), r.id);
					if (summary) await announceLfg(env, r.id, webUrlFor(r.id, summary.method), summary);
				} catch (e) {
					console.error('LFG advert failed', e);
				}
			})()
		);
	}

	return Response.json({ id: r.id }, { status: 201 });
};

/**
 * `GET /api/drafts?mine=1` — the caller's own drafts, newest first (≤50). Each
 * row carries resolved participant names (`participants`, ≤10 ids per draft,
 * chunked `IN` at D1's 100-param cap) and the source cube's name. Session-gated;
 * nothing beyond this DTO is returned.
 */
export const GET = async ({ url, locals }) => {
	if (!locals.user) return fail(401, 'Unauthorized');
	if (url.searchParams.get('mine') !== '1') return fail(400, 'Expected ?mine=1');

	const db = getDb();
	const rows = await db
		.select()
		.from(drafts)
		.where(eq(drafts.createdBy, locals.user.id))
		.orderBy(desc(drafts.createdAt))
		.limit(50);

	const userIds = [...new Set(rows.flatMap((r) => r.participants ?? []))];
	const names = new Map<string, string>();
	for (const part of chunk(userIds, ID_CHUNK)) {
		const users = await db
			.select({ id: user.id, name: user.name })
			.from(user)
			.where(inArray(user.id, part));
		for (const u of users) names.set(u.id, u.name);
	}

	const cubeIds = [...new Set(rows.map((r) => r.sourceCubeId).filter((v): v is string => !!v))];
	const cubeNames = new Map<string, string>();
	for (const part of chunk(cubeIds, ID_CHUNK)) {
		const found = await db
			.select({ id: publicCubes.id, name: publicCubes.name })
			.from(publicCubes)
			.where(inArray(publicCubes.id, part));
		for (const c of found) cubeNames.set(c.id, c.name);
	}

	const list = rows.map((r) => {
		const participants = (r.participants ?? []).map((id) => ({
			id,
			name: names.get(id) ?? 'Unknown'
		}));
		return {
			id: r.id,
			name: r.name,
			status: r.status,
			draft_method: r.draftMethod,
			created_at: Math.floor(r.createdAt.getTime() / 1000),
			finished_at: r.finishedAt ? Math.floor(r.finishedAt.getTime() / 1000) : null,
			source_cube_id: r.sourceCubeId,
			source_cube_name: r.sourceCubeId ? (cubeNames.get(r.sourceCubeId) ?? null) : null,
			participant_count: participants.length,
			participants
		};
	});

	return Response.json({ drafts: list });
};
