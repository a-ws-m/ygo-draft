/**
 * Single source of truth for card image URLs on the public R2 custom domain
 * (`img.ygo.moriarty-media.uk`, attached to the `ygo-draft-images` bucket).
 *
 * Imported by both the browser (`src/lib/services/cardService.ts`) and the
 * Worker (`worker/draft-room.ts`), so the server-side draft projection and the
 * client always point at the same host. Keys are extension-less passthrough
 * JPEGs written by the bulk uploader and the card-image queue consumer:
 *   cards/{id} · cards/{id}_small
 */
export const CARD_IMAGE_BASE = 'https://img.ygo.moriarty-media.uk';

/** Public URL for a card image (full size by default). */
export function cardImageUrl(cardId: number, small = false): string {
	return `${CARD_IMAGE_BASE}/cards/${cardId}${small ? '_small' : ''}`;
}
