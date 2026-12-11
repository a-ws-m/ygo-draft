import { describe, expect, it } from 'vitest';
import type { CropArea } from 'svelte-easy-crop';
import type { ProfileCrop } from '#lib/api/types.ts';
import { cropToStyle, normalizeCrop, percentToCrop } from './pfp-crop.ts';

/** Inverse of `percentToCrop` for a square window: the editor percent that yields `c`. */
function toPercent(c: ProfileCrop): CropArea {
	const width = 100 / c.scale;
	const w = width / 100;
	return {
		x: c.x * (1 - w) + 50 * w - width / 2,
		y: c.y * (1 - w) + 50 * w - width / 2,
		width,
		height: width
	};
}

describe('percentToCrop ↔ cropToStyle', () => {
	it('round-trips a crop through the editor percent and back', () => {
		for (const crop of [
			{ x: 30, y: 40, scale: 2 },
			{ x: 0, y: 100, scale: 4 },
			{ x: 62.5, y: 12.25, scale: 1.5 }
		]) {
			expect(percentToCrop(toPercent(crop))).toEqual(crop);
		}
	});

	it('renders the store crop as CSS background-size / background-position', () => {
		expect(cropToStyle({ x: 30, y: 40, scale: 2 })).toBe(
			'background-size:200%;background-position:30% 40%'
		);
		expect(cropToStyle({ x: 50, y: 50, scale: 1 })).toBe(
			'background-size:100%;background-position:50% 50%'
		);
	});

	it('caps scale at 10', () => {
		expect(percentToCrop({ x: 0, y: 0, width: 5, height: 5 }).scale).toBe(10);
	});

	it('clamps x / y to [0, 100]', () => {
		expect(percentToCrop({ x: -1000, y: 1000, width: 50, height: 50 })).toMatchObject({
			x: 0,
			y: 100
		});
	});

	it('pins an axis whose window spans the whole image to 50%', () => {
		expect(percentToCrop({ x: 0, y: 0, width: 100, height: 100 })).toEqual({
			x: 50,
			y: 50,
			scale: 1
		});
	});
});

describe('normalizeCrop', () => {
	it('accepts the object form', () => {
		expect(normalizeCrop({ x: 10, y: 20, scale: 3 })).toEqual({ x: 10, y: 20, scale: 3 });
	});

	it('accepts the JSON-string session form', () => {
		expect(normalizeCrop('{"x":10,"y":20,"scale":3}')).toEqual({ x: 10, y: 20, scale: 3 });
	});

	it('rejects null, malformed JSON and non-crops', () => {
		expect(normalizeCrop(null)).toBeNull();
		expect(normalizeCrop('not json')).toBeNull();
		expect(normalizeCrop('{"x":10}')).toBeNull();
		expect(normalizeCrop({ x: 10, y: 20, scale: 0 })).toBeNull();
		expect(normalizeCrop({ x: NaN, y: 20, scale: 1 })).toBeNull();
	});
});
