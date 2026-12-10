import * as api from '$lib/api';
import { authClient } from '$lib/auth-client';
import { fetchCardData, formatCardsFromDatabase } from '$lib/services/cardService';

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

/**
 * Loads the current pack for an asynchronous draft
 * @param draftId - The ID of the draft
 * @param userId - The ID of the user
 * @param packNumber - The current pack number
 * @param packSize - The size of each pack
 * @returns A promise that resolves to the cards in the current pack
 */
export async function loadAsyncDraftPack(
    draftId: string,
    userId: string,
    packNumber: number,
    packSize: number
): Promise<any[]> {
    try {
        const { draft, cubes } = await api.getDraft(draftId);

        // Find the index of the current user in participants array
        const participantIndex = (draft.participants ?? []).findIndex((id) => id === userId);

        if (participantIndex === -1) {
            console.error("User is not a participant in this draft");
            throw new Error("You are not a participant in this draft");
        }

        // Calculate totalPacks similar to getAsyncDraftDetails
        const picksPerPack = draft.picks_per_pack ?? 1;
        const targetDeckSize =
            draft.drafted_deck_size ||
            Math.floor((draft.pool_size ?? 0) / (draft.number_of_players ?? 1));
        const totalPacks = Math.ceil(targetDeckSize / picksPerPack);

        // Calculate the starting index for this pack, accounting for user position.
        // This ensures each user gets a completely different set of cards.
        const userOffset = participantIndex * packSize * totalPacks;
        const baseStartIndex = (packNumber - 1) * packSize;
        const startIndex = baseStartIndex + userOffset;
        const endIndex = startIndex + packSize - 1;

        console.log(`Loading pack for user at position ${participantIndex} with offset ${userOffset}`);
        console.log(`Pack range: ${startIndex} to ${endIndex}`);

        // Get cards for the current pack that haven't been picked yet
        const packCubes = cubes
            .filter((c) => c.picked === false && (c.index ?? -1) >= startIndex && (c.index ?? -1) <= endIndex)
            .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

        if (packCubes.length === 0) {
            return [];
        }

        // Fetch and format the full card details
        const cardIds = packCubes.map((card) => card.card_id as number);
        const { cards, error: cardError } = await fetchCardData(cardIds);
        if (cardError) {
            console.error("Error fetching card details:", cardError);
            throw new Error(`Failed to fetch card details: ${cardError}`);
        }

        return joinCubeWithCards(packCubes, formatCardsFromDatabase(cards));
    } catch (error) {
        console.error("Error in loadAsyncDraftPack:", error);
        throw error;
    }
}

/**
 * Joins an asynchronous draft by adding the user to the participants
 * @param draftId - The ID of the draft to join
 * @returns A promise that resolves when the user successfully joins the draft
 */
export async function joinAsyncDraft(draftId: string): Promise<boolean> {
    try {
        await api.joinDraft(draftId);
        console.log("Successfully joined draft:", draftId);
        return true;
    } catch (error) {
        console.error("Error in joinAsyncDraft:", error);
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
        console.error("Error in pickCardInAsyncDraft:", error);
        throw error;
    }
}

/**
 * Loads all cards that have been picked by a user in an asynchronous draft
 * @param draftId - The ID of the draft
 * @param userId - The ID of the user
 * @returns A promise that resolves to the cards picked by the user
 */
export async function loadPickedCards(draftId: string, userId: string): Promise<any[]> {
    try {
        const { cubes } = await api.getDraft(draftId);
        const pickedCards = cubes
            .filter((c) => c.owner === userId && c.picked === true)
            .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

        if (pickedCards.length === 0) {
            return [];
        }

        // Fetch and format the full card details
        const cardIds = pickedCards.map((card) => card.card_id as number);
        const { cards, error: cardError } = await fetchCardData(cardIds);
        if (cardError) {
            console.error("Error fetching card details:", cardError);
            throw new Error(`Failed to fetch card details: ${cardError}`);
        }

        return joinCubeWithCards(pickedCards, formatCardsFromDatabase(cards));
    } catch (error) {
        console.error("Error in loadPickedCards:", error);
        throw error;
    }
}

/**
 * Gets the draft details including pack size, picks per pack, and target deck size
 * @param draftId - The ID of the draft
 * @returns A promise that resolves to the draft details
 */
export async function getAsyncDraftDetails(draftId: string): Promise<{
    packSize: number;
    picksPerPack: number;
    targetDeckSize: number;
    totalPacks: number;
    currentPackNumber: number;
    picksRemainingInPack: number;
    participants: string[];
}> {
    try {
        const { draft, cubes } = await api.getDraft(draftId);

        const { data } = await authClient.getSession();
        const userId = data?.user?.id;
        if (!userId) {
            throw new Error("No authenticated user found.");
        }

        const packSize = draft.pack_size ?? 0;
        const picksPerPack = draft.picks_per_pack ?? 1;
        const targetDeckSize =
            draft.drafted_deck_size ||
            Math.floor((draft.pool_size ?? 0) / (draft.number_of_players ?? 1));
        const pickedCount = cubes.filter((c) => c.owner === userId && c.picked === true).length;

        // Calculate current pack number and picks remaining
        const currentPackNumber = Math.floor(pickedCount / picksPerPack) + 1;
        const picksRemainingInPack = picksPerPack - (pickedCount % picksPerPack);
        const totalPacks = Math.ceil(targetDeckSize / picksPerPack);

        return {
            packSize,
            picksPerPack,
            targetDeckSize,
            totalPacks,
            currentPackNumber,
            picksRemainingInPack,
            participants: draft.participants ?? []
        };
    } catch (error) {
        console.error("Error in getAsyncDraftDetails:", error);
        throw error;
    }
}

/**
 * Checks if the async draft is completed for a user
 * @param draftId - The ID of the draft
 * @param userId - The ID of the user
 * @param targetDeckSize - The target deck size for the draft
 * @returns A promise that resolves to true if the draft is completed, false otherwise
 */
export async function isAsyncDraftCompleted(
    draftId: string,
    userId: string,
    targetDeckSize: number
): Promise<boolean> {
    try {
        const { cubes } = await api.getDraft(draftId);
        const count = cubes.filter((c) => c.owner === userId && c.picked === true).length;
        return count >= targetDeckSize;
    } catch (error) {
        console.error("Error in isAsyncDraftCompleted:", error);
        throw error;
    }
}
