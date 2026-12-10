import * as api from '$lib/api';

// Cache for storing S3 URLs to reduce redundant calls
interface UrlCache {
    url: string;
    lastChecked: number; // Unix timestamp in milliseconds
}

// URL cache: cardId_size -> {url, lastChecked}
const imageUrlCache = new Map<string, UrlCache>();

// S3 bucket configuration for images
const S3_BUCKET_REGION = import.meta.env.VITE_AWS_REGION || 'us-east-1';
const S3_BUCKET_AVIF = import.meta.env.VITE_S3_BUCKET_AVIF || 'ygo-card-images-avif';
const USE_DIRECT_S3 = true; // Flag to toggle between direct S3 URLs and Supabase Storage

/**
 * Constructs the storage path for a card image
 * @param cardId The ID of the card
 * @param isSmall Whether to use the small image bucket
 * @returns The storage path for the image
 */
export function getCardImagePath(cardId: number, isSmall: boolean = false): string {
    return `${cardId}${isSmall ? '_small' : ''}.avif`;
}

/**
 * Generates a direct S3 URL for a card image
 * @param cardId The ID of the card
 * @param isSmall Whether to get the small image
 * @returns URL string pointing to the S3 object
 */
export function getDirectS3Url(cardId: number, isSmall: boolean = false): string {
    // Generate the filename
    const fileName = `${cardId}${isSmall ? '_small' : ''}.avif`;

    // Construct and return the S3 URL
    return `https://${S3_BUCKET_AVIF}.s3.${S3_BUCKET_REGION}.amazonaws.com/${fileName}`;
}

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
        console.error("Error in fetchCardData:", error);
        return { cards: [], error: error instanceof Error ? error.message : String(error) };
    }
}

/**
 * Gets a direct URL for a card image from S3
 * @param cardId The ID of the card
 * @param isSmall Whether to get the small image
 * @returns The URL string
 */
export function getImageUrl(cardId: number, isSmall: boolean = false): string {
    const cacheKey = `${cardId}_${isSmall ? 'small' : 'full'}`;
    const now = Date.now();

    // Use cache if available and not too old (1 day cache validity)
    const cached = imageUrlCache.get(cacheKey);
    if (cached && (now - cached.lastChecked) < 24 * 60 * 60 * 1000) {
        return cached.url;
    }

    // Get a direct S3 URL for the AVIF image
    const imageUrl = getDirectS3Url(cardId, isSmall);

    // Update cache with the URL
    imageUrlCache.set(cacheKey, {
        url: imageUrl,
        lastChecked: now
    });

    return imageUrl;
}

/**
 * Gets multiple image URLs for card images in a single batch
 * @param cardIds Array of card IDs
 * @param isSmall Whether to get small images
 * @returns Map of card IDs to their URLs
 */
export function getMultipleImageUrls(cardIds: number[], isSmall: boolean = false): Map<number, string> {
    const result = new Map<number, string>();
    const now = Date.now();

    for (const cardId of cardIds) {
        const cacheKey = `${cardId}_${isSmall ? 'small' : 'full'}`;
        const cached = imageUrlCache.get(cacheKey);

        if (cached && (now - cached.lastChecked) < 24 * 60 * 60 * 1000) {
            // Use cached URL if it's not too old
            result.set(cardId, cached.url);
        } else {
            // Generate S3 URL for AVIF
            const imageUrl = getDirectS3Url(cardId, isSmall);

            // Store the URL in the result map
            result.set(cardId, imageUrl);

            // Update cache
            imageUrlCache.set(cacheKey, {
                url: imageUrl,
                lastChecked: now
            });
        }
    }

    return result;
}

/**
 * Gets public URLs for card images stored in the public storage bucket
 * @param cardIds Array of card IDs
 * @param isSmall Whether to get small images
 * @returns Map of card IDs to their public URLs
 */
export function getPublicImageUrls(cardIds: number[], isSmall: boolean = false): Map<number, string> {
    const result = new Map<number, string>();

    for (const cardId of cardIds) {
        // Always use direct S3 URLs for AVIF images
        const imageUrl = getDirectS3Url(cardId, isSmall);
        result.set(cardId, imageUrl);
    }

    return result;
}

/**
 * Maps data from the cards table format to the format required by the components
 * Processes multiple cards in a batch for efficiency
 * @param cards Array of card data from the database
 * @returns Array of formatted card objects for components
 */
export function formatCardsFromDatabase(cards: Array<{
    id: number;
    name: string;
    type: string;
    api_data: any;
    quantity?: number;
    custom_rarity?: string | null;
}>): any[] {
    if (cards.length === 0) {
        return [];
    }

    // Get all card IDs for image URLs
    const cardIds = cards.map(card => card.id);

    // Get direct S3 URLs for all cards without awaiting
    const fullSizeUrls = USE_DIRECT_S3
        ? getMultipleImageUrls(cardIds, false)
        : getPublicImageUrls(cardIds, false);

    const smallSizeUrls = USE_DIRECT_S3
        ? getMultipleImageUrls(cardIds, true)
        : getPublicImageUrls(cardIds, true);

    // Format each card with the image URLs
    return cards.map(card => ({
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
            rarity: card.api_data.misc_info?.[0]?.md_rarity,
        },
        quantity: card.quantity || 1,
        custom_rarity: card.custom_rarity || null
    }));
}
