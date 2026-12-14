import { and, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import type { Db } from '#lib/server/db/index.ts';
import { cards, cubes, discordBindings, drafts, publicCubes } from '#lib/server/db/schema.ts';
import type { CubeInput } from '#lib/api/types.ts';

/** D1 caps a statement at 100 bound params; every id list is read in chunks this size. */
const ID_CHUNK = 100;

/** A `discord_bindings` row (the `created_at` bookkeeping column is omitted). */
export interface Binding {
	channelId: string;
	guildId: string | null;
	draftId: string;
	messageId: string | null;
	/** The public announcement's channel + message id, or null if never captured. */
	announcementChannelId: string | null;
	announcementMessageId: string | null;
	/** The turn message's card-grid attachment (Discord snowflake), or null. */
	attachmentId: string | null;
	/** The composition hash that attachment was uploaded for; skip a re-upload when it matches. */
	attachmentHash: string | null;
	createdBy: string | null;
}

/** Everything the web card tooltip shows, keyed by card id; `desc` is `''` when absent. */
export interface CardMeta {
	name: string;
	type: string;
	desc: string;
	atk?: number;
	def?: number;
	level?: number;
	attribute?: string;
	race?: string;
	archetype?: string;
	/** Custom rarity wins over the Master Duel one, matching the web tooltip. */
	rarity?: string;
}

/**
 * Card metadata by id (the `cards` row plus the web tooltip's stats), for ids that
 * exist in `cards`. Pass the owning `draftId` to fold in a per-draft custom rarity;
 * without it (pre-create callers) only the Master Duel rarity is read.
 */
export async function getCardMeta(
	db: Db,
	ids: number[],
	draftId?: string
): Promise<Map<number, CardMeta>> {
	// The rarity join always binds `draftId ?? ''` — an empty string is still a
	// bound parameter — so every statement carries one extra param and a full
	// 100-id chunk would exceed D1's 100-bound-param cap. Leave room unconditionally.
	const budget = ID_CHUNK - 1;
	const out = new Map<number, CardMeta>();
	for (let i = 0; i < ids.length; i += budget) {
		const rows = await db
			.select({
				id: cards.id,
				name: cards.name,
				type: sql<string | null>`json_extract(${cards.apiData}, '$.type')`,
				desc: sql<string | null>`json_extract(${cards.apiData}, '$.desc')`,
				atk: sql<number | null>`json_extract(${cards.apiData}, '$.atk')`,
				def: sql<number | null>`json_extract(${cards.apiData}, '$.def')`,
				level: sql<number | null>`json_extract(${cards.apiData}, '$.level')`,
				attribute: sql<string | null>`json_extract(${cards.apiData}, '$.attribute')`,
				race: sql<string | null>`json_extract(${cards.apiData}, '$.race')`,
				archetype: sql<string | null>`json_extract(${cards.apiData}, '$.archetype')`,
				apiRarity: sql<string | null>`json_extract(${cards.apiData}, '$.misc_info[0].md_rarity')`,
				customRarity: cubes.customRarity
			})
			.from(cards)
			.leftJoin(cubes, and(eq(cubes.cardId, cards.id), eq(cubes.draftId, draftId ?? '')))
			.where(inArray(cards.id, ids.slice(i, i + budget)));
		for (const r of rows) {
			out.set(r.id, {
				name: r.name,
				type: r.type ?? '',
				desc: r.desc ?? '',
				atk: r.atk ?? undefined,
				def: r.def ?? undefined,
				level: r.level ?? undefined,
				attribute: r.attribute ?? undefined,
				race: r.race ?? undefined,
				archetype: r.archetype ?? undefined,
				rarity: r.customRarity ?? r.apiRarity ?? undefined
			});
		}
	}
	return out;
}

/** A published cube's cards, ready to seed a draft; `null` if it is missing or removed. */
export async function getCubeCards(db: Db, cubeId: string): Promise<CubeInput[] | null> {
	const [row] = await db
		.select({ cards: publicCubes.cards })
		.from(publicCubes)
		.where(and(eq(publicCubes.id, cubeId), ne(publicCubes.status, 'removed')))
		.limit(1);
	return row ? row.cards : null;
}

export async function getDraft(
	db: Db,
	draftId: string
): Promise<typeof drafts.$inferSelect | null> {
	const [row] = await db.select().from(drafts).where(eq(drafts.id, draftId)).limit(1);
	return row ?? null;
}

/** The nine `discord_bindings` columns a `Binding` carries (no `created_at`). */
const BINDING_COLUMNS = {
	channelId: discordBindings.channelId,
	guildId: discordBindings.guildId,
	draftId: discordBindings.draftId,
	messageId: discordBindings.messageId,
	announcementChannelId: discordBindings.announcementChannelId,
	announcementMessageId: discordBindings.announcementMessageId,
	attachmentId: discordBindings.attachmentId,
	attachmentHash: discordBindings.attachmentHash,
	createdBy: discordBindings.createdBy
};

/** The single binding row matching `where`, or null. Shared by both getters. */
async function selectBinding(db: Db, where: SQL): Promise<Binding | null> {
	const [row] = await db.select(BINDING_COLUMNS).from(discordBindings).where(where).limit(1);
	return row ?? null;
}

export function getBinding(db: Db, channelId: string): Promise<Binding | null> {
	return selectBinding(db, eq(discordBindings.channelId, channelId));
}

export function getBindingByDraft(db: Db, draftId: string): Promise<Binding | null> {
	return selectBinding(db, eq(discordBindings.draftId, draftId));
}

/** Idempotent upsert keyed on the channel. */
export async function setBinding(db: Db, b: Binding): Promise<void> {
	await db
		.insert(discordBindings)
		.values(b)
		.onConflictDoUpdate({
			target: discordBindings.channelId,
			set: {
				guildId: b.guildId,
				draftId: b.draftId,
				messageId: b.messageId,
				announcementChannelId: b.announcementChannelId,
				announcementMessageId: b.announcementMessageId,
				attachmentId: b.attachmentId,
				attachmentHash: b.attachmentHash,
				createdBy: b.createdBy
			}
		});
}

/** Record where the public announcement lives (captured after create). */
export async function setBindingAnnouncement(
	db: Db,
	channelId: string,
	announcementChannelId: string,
	announcementMessageId: string
): Promise<void> {
	await db
		.update(discordBindings)
		.set({ announcementChannelId, announcementMessageId })
		.where(eq(discordBindings.channelId, channelId));
}

/**
 * Record the room's live message id together with the card-grid attachment it now
 * carries (id + composition hash; both null when the message has no image).
 */
export async function setBindingMessage(
	db: Db,
	channelId: string,
	messageId: string,
	attachmentId: string | null,
	attachmentHash: string | null
): Promise<void> {
	await db
		.update(discordBindings)
		.set({ messageId, attachmentId, attachmentHash })
		.where(eq(discordBindings.channelId, channelId));
}

export async function clearBinding(db: Db, channelId: string): Promise<void> {
	await db.delete(discordBindings).where(eq(discordBindings.channelId, channelId));
}
