/**
 * Composed card-grid images for Discord — used by the grid turn message, and
 * available to any renderer that needs more images than Discord's 10-embed cap
 * allows. Blits the small `cards/{id}_small` JPEGs into one attachment with
 * `@cf-wasm/photon`, a WASM build of Rust `photon` for workerd/edge. Photon
 * auto-initialises from a `.wasm` import at module load (its `workerd.js` entry
 * runs `initPhoton.sync` at scope), so there is no init step to call — importing
 * this module is enough. One message can then show a whole board instead
 * of many embeds.
 *
 * Row/column labels are NOT drawn into the image: the caller puts `Row n`/`Col n`
 * in the message text, so the compositor takes card image bytes and a column
 * count and nothing else.
 *
 * The return value is *encoded* image bytes, deliberately encoder-agnostic: this
 * implementation writes JPEG, but a lossless DCT-domain compositor could replace
 * it later without touching callers.
 *
 * Composition copies each card's raw rows straight into one RGBA buffer rather
 * than calling photon's `watermark()`: the cards are opaque, so a memcpy is
 * byte-identical to watermark's per-pixel blend while skipping its clone-the-
 * destination-per-blit and its `bigint` coordinate footgun (measured ~30% faster
 * for a 25-card grid — see scripts/card-grid-bench.mjs). Every `PhotonImage` is
 * still `free()`d in a `finally`; a leaked one OOMs a reused isolate.
 */
import { PhotonImage } from '@cf-wasm/photon';

/** Pixel size of the `cards/{id}_small` variant, verified against the R2 files. */
export const CARD_W = 268;
export const CARD_H = 391;

const GAP = 12; // between cells
const PAD = 16; // outer margin
/** JPEG quality for the attachment; the sources are already JPEG, so this is a mild re-encode. */
const JPEG_QUALITY = 85;
/** Grid background, RGBA — a dark neutral that frames the brown/gold card borders. */
const BG: readonly [number, number, number, number] = [0x1e, 0x1f, 0x22, 0xff];

export interface CardGridInput {
	/** Row-major card JPEG bytes, laid out left-to-right then top-to-bottom. */
	cards: Uint8Array[];
	columns: number;
}

export interface GridLayout {
	columns: number;
	rows: number;
	width: number;
	height: number;
	/** Left edge of a 0-based column, in pixels. */
	x(column: number): number;
	/** Top edge of a 0-based row, in pixels. */
	y(row: number): number;
}

/** Pure layout math for `count` cells in `columns` columns; a partial last row is allowed. */
export function gridLayout(count: number, columns: number): GridLayout {
	const cols = Math.max(1, Math.floor(columns));
	const rows = Math.max(1, Math.ceil(count / cols));
	return {
		columns: cols,
		rows,
		width: 2 * PAD + cols * CARD_W + (cols - 1) * GAP,
		height: 2 * PAD + rows * CARD_H + (rows - 1) * GAP,
		x: (column) => PAD + column * (CARD_W + GAP),
		y: (row) => PAD + row * (CARD_H + GAP)
	};
}

/** Compose `input.cards` into one encoded image. */
export async function composeCardGrid(input: CardGridInput): Promise<Uint8Array> {
	const layout = gridLayout(input.cards.length, input.columns);
	const grid = backgroundPixels(layout.width, layout.height);
	for (let i = 0; i < input.cards.length; i++) {
		const card = PhotonImage.new_from_byteslice(input.cards[i]);
		try {
			if (card.get_width() !== CARD_W || card.get_height() !== CARD_H) {
				throw new Error(
					`card ${i} is ${card.get_width()}×${card.get_height()}, expected the ${CARD_W}×${CARD_H} small variant`
				);
			}
			const raw = card.get_raw_pixels(); // RGBA, copied out of wasm
			const ox = layout.x(i % layout.columns);
			const oy = layout.y(Math.floor(i / layout.columns));
			for (let y = 0; y < CARD_H; y++) {
				const src = y * CARD_W * 4;
				grid.set(raw.subarray(src, src + CARD_W * 4), ((oy + y) * layout.width + ox) * 4);
			}
		} finally {
			card.free();
		}
	}
	const image = new PhotonImage(grid, layout.width, layout.height);
	try {
		return image.get_bytes_jpeg(JPEG_QUALITY);
	} finally {
		image.free();
	}
}

/** An RGBA buffer pre-filled with {@link BG} (PhotonImage zero-fills to transparent black). */
function backgroundPixels(width: number, height: number): Uint8Array {
	const px = new Uint8Array(width * height * 4);
	for (let i = 0; i < px.length; i += 4) {
		px[i] = BG[0];
		px[i + 1] = BG[1];
		px[i + 2] = BG[2];
		px[i + 3] = BG[3];
	}
	return px;
}
