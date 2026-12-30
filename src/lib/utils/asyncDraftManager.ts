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
		custom_rarity: entry.custom_rarity,
		bundle_parent_index: entry.bundle_parent_index,
		is_free: entry.is_free,
		isFree: entry.is_free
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
	/** Pool picks only; attached/free cards never advance the pack counter. */
	poolPickCount: number;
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
			(c) =>
				c.picked === false &&
				c.bundle_parent_index == null &&
				!c.is_free &&
				(c.index ?? -1) >= startIndex &&
				(c.index ?? -1) <= endIndex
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
	const pickedPool = picked.filter((c) => c.bundle_parent_index == null && !c.is_free);
	const freeRows = cubes.filter((c) => c.is_free);

	const participantIndex = participants.indexOf(userId);
	const poolPickCount = pickedPool.length;
	const completed = poolPickCount >= targetDeckSize;
	const currentPackNumber = Math.floor(poolPickCount / picksPerPack) + 1;
	// The final pack can be short of a full picks-per-pack allowance; never ask
	// the UI for more cards than the target deck still needs.
	const picksRemainingInPack = completed
		? 0
		: Math.min(picksPerPack - (poolPickCount % picksPerPack), targetDeckSize - poolPickCount);
	const pack =
		participantIndex === -1
			? []
			: packSlice(cubes, participantIndex, currentPackNumber, packSize, totalPacks);

	const childRows = cubes.filter((c) => c.bundle_parent_index != null);
	const allIds = [
		...new Set([...pack, ...picked, ...freeRows, ...childRows].map((c) => c.card_id as number))
	];
	let formatted: any[] = [];
	if (allIds.length > 0) {
		const { cards, error } = await fetchCardData(allIds);
		if (error) throw new Error(`Failed to fetch card details: ${error}`);
		formatted = formatCardsFromDatabase(cards);
	}

	const bundlesByParent = new Map<number, api.CubeRow[]>();
	for (const child of childRows) {
		const parent = child.bundle_parent_index as number;
		const list = bundlesByParent.get(parent) ?? [];
		list.push(child);
		bundlesByParent.set(parent, list);
	}
	const withBundle = (card: any) => {
		const bundle = bundlesByParent.get(card.card_index);
		return bundle ? { ...card, bundle: joinCubeWithCards(bundle, formatted) } : card;
	};

	return {
		draft,
		packSize,
		picksPerPack,
		targetDeckSize,
		totalPacks,
		currentPackNumber,
		picksRemainingInPack,
		participants,
		currentPack: joinCubeWithCards(pack, formatted).map(withBundle),
		pickedCards: joinCubeWithCards([...picked, ...freeRows], formatted).map(withBundle),
		poolPickCount,
		completed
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
