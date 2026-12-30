import { cards, cubes, drafts } from '#lib/server/db/schema.ts';
import type { CardRow, CubeRow, DraftRow } from '#lib/api/types.ts';

type DraftSelect = typeof drafts.$inferSelect;
type CubeSelect = typeof cubes.$inferSelect;
type CardSelect = typeof cards.$inferSelect;

/** Consistent JSON error shape for every `/api` route. */
export const fail = (status: number, message: string) =>
	Response.json({ error: message }, { status });

/** Drizzle columns are camelCase; the wire DTOs keep the old Supabase snake_case row shape. */
export const toDraft = (d: DraftSelect): DraftRow => ({
	id: d.id,
	created_at: Math.floor(d.createdAt.getTime() / 1000),
	created_by: d.createdBy,
	participants: d.participants ?? null,
	status: d.status,
	draft_method: d.draftMethod,
	pool_size: d.poolSize,
	number_of_players: d.numberOfPlayers,
	number_of_piles: d.numberOfPiles,
	pack_size: d.packSize,
	drafted_deck_size: d.draftedDeckSize,
	picks_per_pack: d.picksPerPack,
	show_all_decks: d.showAllDecks,
	bundle_skip_turn: d.bundleSkipTurn,
	name: d.name,
	source_cube_id: d.sourceCubeId
});

export const toCube = (c: CubeSelect): CubeRow => ({
	id: c.id,
	draft_id: c.draftId,
	card_id: c.cardId,
	index: c.index,
	owner: c.owner,
	picked: c.picked,
	custom_rarity: c.customRarity,
	bundle_parent_index: c.bundleParentIndex,
	is_free: c.isFree
});

/**
 * Redact pick ownership and — for asynchronous drafts — picks outside the
 * viewer's own slice. The cube card list stays public so every viewer can
 * hydrate card bodies; who took what does not.
 */
export function projectCubesForViewer(
	draft: Pick<
		DraftRow,
		| 'draft_method'
		| 'participants'
		| 'pack_size'
		| 'picks_per_pack'
		| 'drafted_deck_size'
		| 'pool_size'
		| 'number_of_players'
	>,
	cubes: CubeRow[],
	userId: string | undefined
): CubeRow[] {
	const participants = draft.participants ?? [];
	const participantIndex = userId ? participants.indexOf(userId) : -1;
	if (participantIndex === -1)
		return cubes.map((cube) => ({ ...cube, owner: null, picked: false }));

	const async = draft.draft_method === 'asynchronous';
	const packSize = draft.pack_size ?? 0;
	const picksPerPack = draft.picks_per_pack ?? 1;
	const targetDeckSize =
		draft.drafted_deck_size ||
		Math.floor((draft.pool_size ?? 0) / Math.max(1, draft.number_of_players ?? 1));
	const totalPacks = picksPerPack > 0 ? Math.ceil(targetDeckSize / picksPerPack) : 0;
	const sliceStart = participantIndex * packSize * totalPacks;
	const sliceEnd = sliceStart + packSize * totalPacks - 1;
	const inSlice = (index: number | null) =>
		index !== null && index >= sliceStart && index <= sliceEnd;
	const visible = (cube: CubeRow) =>
		inSlice(cube.index) || (cube.bundle_parent_index != null && inSlice(cube.bundle_parent_index));

	return cubes.map((cube) => ({
		...cube,
		owner: cube.owner === userId ? cube.owner : null,
		picked: async ? !!(cube.picked && visible(cube)) : cube.picked
	}));
}

/**
 * Project a full stored `api_data` blob to the fields the client actually reads.
 *
 * D1 keeps the whole record — `refreshCardData` and the public-cube seeder read
 * `misc_info[0].tcg_date` etc. straight off the row, so only the `/api/cards`
 * HTTP response is slimmed. The client reads `type`, `desc`, `atk`, `def`,
 * `level`, `race`, `attribute`, `archetype` (`formatCardsFromDatabase`, then
 * `CardDetails`/`CardList`/`CardChart` and the YDK/CSV exporters) and
 * `misc_info[0].md_rarity` (the rarity badge). Everything else — `card_sets`,
 * `card_prices`, `card_images`, `ygoprodeck_url`, the rest of `misc_info` — is
 * dropped; that is ~79% of the payload.
 */
export function projectApiData(apiData: unknown): CardRow['api_data'] {
	const d = (apiData ?? {}) as Record<string, unknown>;
	const misc = Array.isArray(d.misc_info)
		? (d.misc_info[0] as Record<string, unknown> | undefined)
		: undefined;
	return {
		type: d.type,
		desc: d.desc,
		atk: d.atk,
		def: d.def,
		level: d.level,
		race: d.race,
		attribute: d.attribute,
		archetype: d.archetype,
		misc_info: misc ? [{ md_rarity: misc.md_rarity }] : []
	};
}

export const toCard = (c: CardSelect): CardRow => ({
	id: c.id,
	name: c.name,
	type: c.type,
	api_data: projectApiData(c.apiData)
});
