/**
 * Single source of truth for card image URLs on the public R2 custom domain
 * (`img.ygo.moriarty-media.uk`, attached to the `ygo-draft-images` bucket).
 *
 * Imported by both the browser (`src/lib/services/cardService.ts`) and the
 * Worker (`worker/draft-room.ts`), so the server-side draft projection and the
 * client always point at the same host. Keys are extension-less passthrough
 * JPEGs written by the bulk uploader and the card-image queue consumer:
 *   cards/{id} · cards/{id}_small
 *
 * The two variants are the SAME image at different resolutions, never a crop:
 * 813x1185 and 268x391 (a 0.0954% aspect delta, pure integer rounding — verified
 * against the seeded files). That equality is load-bearing: the avatar stores a
 * normalised crop (`pfp_crop` `{x,y,scale}`, rendered as percentage
 * `background-position`/`background-size` by `Avatar.svelte`), so the same crop
 * maps 1:1 onto either variant. A *cropped* small variant would break the avatar.
 */
export const CARD_IMAGE_BASE = 'https://img.ygo.moriarty-media.uk';

/** Public URL for a card image (full size by default). */
export function cardImageUrl(cardId: number, small = false): string {
	return `${CARD_IMAGE_BASE}/cards/${cardId}${small ? '_small' : ''}`;
}
