import * as api from '#lib/api/index.ts';
import { cardImageUrl } from '#lib/card-image.ts';

/**
 * Fetches card data through the `/api` boundary (server populates + caches
 * missing cards from YGOProDeck).
 * @param cardIds Array of card IDs to fetch
 * @returns Array of card data objects
 */
export async function fetchCardData(cardIds: number[]) {
	try {
		if (!cardIds || cardIds.length === 0) {
			return { cards: [], error: null };
		}

		const cards = await api.getCards(cardIds);
		return { cards, error: null };
	} catch (error) {
		console.error('Error in fetchCardData:', error);
		return { cards: [], error: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * Gets a direct URL for a card image on the public R2 domain.
 * @param cardId The ID of the card
 * @param isSmall Whether to get the small image
 * @returns The URL string
 */
export function getImageUrl(cardId: number, isSmall: boolean = false): string {
	return cardImageUrl(cardId, isSmall);
}

/**
 * Gets multiple image URLs for card images in a single batch.
 * @param cardIds Array of card IDs
 * @param isSmall Whether to get small images
 * @returns Map of card IDs to their URLs
 */
export function getMultipleImageUrls(
	cardIds: number[],
	isSmall: boolean = false
): Map<number, string> {
	const result = new Map<number, string>();
	for (const cardId of cardIds) {
		result.set(cardId, cardImageUrl(cardId, isSmall));
	}
	return result;
}

/**
 * Maps data from the cards table format to the format required by the components
 * Processes multiple cards in a batch for efficiency
 * @param cards Array of card data from the database
 * @returns Array of formatted card objects for components
 */
export function formatCardsFromDatabase(
	cards: Array<{
		id: number;
		name: string;
		type: string;
		api_data: any;
		quantity?: number;
		custom_rarity?: string | null;
		index?: number;
		bundle_parent_index?: number | null;
		is_free?: boolean;
		role_key?: string;
	}>
): any[] {
	if (cards.length === 0) {
		return [];
	}

	// Get all card IDs for image URLs
	const cardIds = cards.map((card) => card.id);
	const fullSizeUrls = getMultipleImageUrls(cardIds, false);
	const smallSizeUrls = getMultipleImageUrls(cardIds, true);

	// Format each card with the image URLs
	return cards.map((card) => ({
		id: card.id,
		imageUrl: fullSizeUrls.get(card.id) || '',
		smallImageUrl: smallSizeUrls.get(card.id) || '',
		name: card.name,
		type: card.type,
		apiData: {
			type: card.api_data.type,
			desc: card.api_data.desc,
			atk: card.api_data.atk,
			def: card.api_data.def,
			level: card.api_data.level,
			race: card.api_data.race,
			attribute: card.api_data.attribute,
			archetype: card.api_data.archetype,
			rarity: card.api_data.misc_info?.[0]?.md_rarity
		},
		quantity: card.quantity || 1,
		custom_rarity: card.custom_rarity || null,
		index: card.index,
		bundle_parent_index: card.bundle_parent_index ?? null,
		is_free: card.is_free === true,
		isFree: card.is_free === true,
		role_key: card.role_key
	}));
}
