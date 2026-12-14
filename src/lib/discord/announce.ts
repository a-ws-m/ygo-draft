/**
 * The #lfg discovery advert for a public draft, shared by the bot's
 * `/draft create` and the web `POST /api/drafts` route (so a web-created public
 * draft is advertised in #lfg too). Deliberately dependency-light: it takes the
 * already-rendered deep link + summary, not a draft row, so either caller can
 * supply them. Best effort — the draft is already live, so a failed post must
 * not surface to the creator.
 */
import { eq } from 'drizzle-orm';
import { getDb, type Db } from '#lib/server/db/index.ts';
import { drafts, publicCubes } from '#lib/server/db/schema.ts';
import type { DraftSummary } from './render.ts';
import { renderLfgPost } from './render.ts';
import { discordApi } from './rest.ts';
import { recordError } from './diagnostics.ts';

/** This server's #lfg channel — public drafts are announced here. */
export const LFG_CHANNEL_ID = '1581772903995940864';

/**
 * The `DraftSummary` for a draft id, for a caller that doesn't already hold the
 * row (the web `POST /api/drafts` route). Resolves `cubeName` from the source
 * public cube; `name` is the creator label. `null` when the draft is gone.
 */
export async function summaryForDraft(db: Db, draftId: string): Promise<DraftSummary | null> {
	const [draft] = await db.select().from(drafts).where(eq(drafts.id, draftId)).limit(1);
	if (!draft) return null;
	let cubeName: string | null = null;
	if (draft.sourceCubeId) {
		const [cube] = await db
			.select({ name: publicCubes.name })
			.from(publicCubes)
			.where(eq(publicCubes.id, draft.sourceCubeId))
			.limit(1);
		cubeName = cube?.name ?? null;
	}
	return {
		method: draft.draftMethod ?? '',
		players: draft.numberOfPlayers ?? 0,
		poolSize: draft.poolSize,
		piles: draft.numberOfPiles,
		packSize: draft.packSize,
		deckSize: draft.draftedDeckSize,
		picksPerPack: draft.picksPerPack,
		cubeName,
		name: draft.name
	};
}

export async function announceLfg(
	env: Env,
	draftId: string,
	webUrl: string,
	summary: DraftSummary
): Promise<void> {
	try {
		await discordApi(env, `/channels/${LFG_CHANNEL_ID}/messages`, {
			method: 'POST',
			body: JSON.stringify(renderLfgPost(draftId, webUrl, summary))
		});
	} catch (e) {
		console.error('Discord LFG post failed', e);
		try {
			await recordError(getDb(), 'lfg-failed', e, { draftId });
		} catch {
			/* diagnostics must never throw */
		}
	}
}
