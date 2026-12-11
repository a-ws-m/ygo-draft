import * as api from '#lib/api/index.ts';
import { fetchCardData, formatCardsFromDatabase } from '#lib/services/cardService.ts';

/** Join a cube entry (from `/api`) with its formatted card data. */
function joinCubeWithCards(entries: api.CubeRow[], cards: any[]): any[] {
	const cardMap = new Map(cards.map((card) => [card.id, card]));
	return entries.map((entry) => ({
		...cardMap.get(entry.card_id as number),
		card_index: entry.index,
		draft_id: entry.draft_id,
		picked: entry.picked,
		owner: entry.owner,
		pile: entry.pile,
		custom_rarity: entry.custom_rarity
	}));
}

/** Everything one async-draft page interaction needs, derived from a single `getDraft`. */
export interface AsyncDraftState {
	draft: api.DraftRow;
	packSize: number;
	picksPerPack: number;
	targetDeckSize: number;
	totalPacks: number;
	currentPackNumber: number;
	picksRemainingInPack: number;
	participants: string[];
	currentPack: any[];
	pickedCards: any[];
	completed: boolean;
}

/**
 * The pool is sliced into one disjoint contiguous range per participant so each
 * gets a different set of cards: participant `p` owns indexes
 * `[p·packSize·totalPacks, (p+1)·packSize·totalPacks − 1]`, read one `packSize`
 * block per pack. `POST /api/drafts` enforces the same formula server-side.
 */
function packSlice(
	cubes: api.CubeRow[],
	participantIndex: number,
	packNumber: number,
	packSize: number,
	totalPacks: number
): api.CubeRow[] {
	const startIndex = participantIndex * packSize * totalPacks + (packNumber - 1) * packSize;
	const endIndex = startIndex + packSize - 1;
	return cubes
		.filter(
			(c) => c.picked === false && (c.index ?? -1) >= startIndex && (c.index ?? -1) <= endIndex
		)
		.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
}

/**
 * One `getDraft` per interaction: fetch the draft+cubes once, then derive the
 * caller's pack slice, the cards already picked, progress and completion locally.
 */
export async function loadAsyncDraft(draftId: string, userId: string): Promise<AsyncDraftState> {
	const { draft, cubes } = await api.getDraft(draftId);

	const participants = draft.participants ?? [];
	const packSize = draft.pack_size ?? 0;
	const picksPerPack = draft.picks_per_pack ?? 1;
	const targetDeckSize =
		draft.drafted_deck_size || Math.floor((draft.pool_size ?? 0) / (draft.number_of_players ?? 1));
	const totalPacks = Math.ceil(targetDeckSize / picksPerPack);

	const picked = cubes
		.filter((c) => c.owner === userId && c.picked === true)
		.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

	const participantIndex = participants.indexOf(userId);
	const currentPackNumber = Math.floor(picked.length / picksPerPack) + 1;
	const picksRemainingInPack = picksPerPack - (picked.length % picksPerPack);
	const pack =
		participantIndex === -1
			? []
			: packSlice(cubes, participantIndex, currentPackNumber, packSize, totalPacks);

	const allIds = [...new Set([...pack, ...picked].map((c) => c.card_id as number))];
	let formatted: any[] = [];
	if (allIds.length > 0) {
		const { cards, error } = await fetchCardData(allIds);
		if (error) throw new Error(`Failed to fetch card details: ${error}`);
		formatted = formatCardsFromDatabase(cards);
	}

	return {
		draft,
		packSize,
		picksPerPack,
		targetDeckSize,
		totalPacks,
		currentPackNumber,
		picksRemainingInPack,
		participants,
		currentPack: joinCubeWithCards(pack, formatted),
		pickedCards: joinCubeWithCards(picked, formatted),
		completed: picked.length >= targetDeckSize
	};
}

/**
 * Joins an asynchronous draft by adding the user to the participants
 * @param draftId - The ID of the draft to join
 * @returns A promise that resolves when the user successfully joins the draft
 */
export async function joinAsyncDraft(draftId: string): Promise<boolean> {
	try {
		await api.joinDraft(draftId);
		console.log('Successfully joined draft:', draftId);
		return true;
	} catch (error) {
		console.error('Error in joinAsyncDraft:', error);
		throw error;
	}
}

/**
 * Picks a card in an asynchronous draft
 * @param draftId - The ID of the draft
 * @param _userId - The ID of the user (server resolves it from the session)
 * @param cardIndex - The index of the card being picked
 * @returns A promise that resolves when the card is successfully picked
 */
export async function pickCardInAsyncDraft(
	draftId: string,
	_userId: string,
	cardIndex: number
): Promise<void> {
	try {
		await api.pickCard(draftId, cardIndex);
	} catch (error) {
		console.error('Error in pickCardInAsyncDraft:', error);
		throw error;
	}
}
