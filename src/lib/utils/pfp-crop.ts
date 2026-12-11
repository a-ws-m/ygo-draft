import type { CropArea } from 'svelte-easy-crop';
import type { ProfileCrop } from '#lib/api/types.ts';

/*
 * Crop semantics — the single definition shared by `ProfileEditor` (which
 * produces a crop) and `Avatar` (which renders it), so the editor preview and
 * the live avatar always agree.
 *
 *   x / y  — the image point to keep at the centre of the circular crop,
 *            as a % of the image's own width/height (CSS `background-position`).
 *   scale  — a zoom multiplier driving `background-size` (`scale * 100%`).
 *
 * At `scale = 1` a portrait card fills the circle's width, so `x` is moot.
 */

/** Parse a stored crop (object, or its JSON string form from the session). */
export function normalizeCrop(value: unknown): ProfileCrop | null {
	if (value == null) return null;
	let raw: unknown = value;
	if (typeof value === 'string') {
		try {
			raw = JSON.parse(value);
		} catch {
			return null;
		}
	}
	if (typeof raw !== 'object' || raw === null) return null;
	const { x, y, scale } = raw as Record<string, unknown>;
	if (typeof x !== 'number' || typeof y !== 'number' || typeof scale !== 'number') return null;
	if (!Number.isFinite(x) || !Number.isFinite(y) || !(scale > 0)) return null;
	return { x, y, scale };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const clampPct = (v: number) => Math.min(100, Math.max(0, v));

/*
 * Editor → store. svelte-easy-crop reports the crop window as `percent`
 * (top-left and size, in % of the image). This is the exact inverse of the
 * CSS `cropToStyle` renders:
 *
 *   scale = 100 / percent.width
 *   x     = (percent.x + percent.width  / 2 − 50·w) / (1 − w),  w = percent.width  / 100
 *   y     = (percent.y + percent.height / 2 − 50·h) / (1 − h),  h = percent.height / 100
 *
 * An axis whose window already spans the whole image (w or h = 1) has no
 * slack, so its position is pinned to 50%.
 */
export function percentToCrop({ x, y, width, height }: CropArea): ProfileCrop {
	const w = width / 100;
	const h = height / 100;
	const px = w >= 1 ? 50 : (x + width / 2 - 50 * w) / (1 - w);
	const py = h >= 1 ? 50 : (y + height / 2 - 50 * h) / (1 - h);
	return {
		x: round2(clampPct(px)),
		y: round2(clampPct(py)),
		scale: Math.min(10, round2(100 / width))
	};
}

/** Store → CSS: the `background-size` / `background-position` an `Avatar` renders. */
export function cropToStyle(crop: ProfileCrop): string {
	return [`background-size:${crop.scale * 100}%`, `background-position:${crop.x}% ${crop.y}%`].join(
		';'
	);
}
