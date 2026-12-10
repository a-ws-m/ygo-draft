import { json } from '@sveltejs/kit';
import { cards, cubes, drafts } from '$lib/server/db/schema';
import type { CardRow, CubeRow, DraftRow } from '$lib/api/types';

type DraftSelect = typeof drafts.$inferSelect;
type CubeSelect = typeof cubes.$inferSelect;
type CardSelect = typeof cards.$inferSelect;

/** Consistent JSON error shape for every `/api` route. */
export const fail = (status: number, message: string) => json({ error: message }, { status });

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
	connected_users: d.connectedUsers,
	number_of_piles: d.numberOfPiles,
	pack_size: d.packSize,
	drafted_deck_size: d.draftedDeckSize,
	picks_per_pack: d.picksPerPack,
	current_player: d.currentPlayer
});

export const toCube = (c: CubeSelect): CubeRow => ({
	id: c.id,
	draft_id: c.draftId,
	card_id: c.cardId,
	index: c.index,
	owner: c.owner,
	pile: c.pile,
	picked: c.picked,
	custom_rarity: c.customRarity
});

export const toCard = (c: CardSelect): CardRow => ({
	id: c.id,
	name: c.name,
	type: c.type,
	api_data: c.apiData
});
