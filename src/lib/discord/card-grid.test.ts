import { describe, expect, it } from 'vitest';
import { CARD_H, CARD_W, gridLayout } from './card-grid.ts';

// Composition itself needs the wasm runtime and real card images, so it is
// exercised by scripts/card-grid-bench.mjs instead. These cover the pure math.
const PITCH_X = CARD_W + 12;
const PITCH_Y = CARD_H + 12;

describe('gridLayout', () => {
	it('lays a full 5×5 grid with one pitch per cell and one pad on each edge', () => {
		const g = gridLayout(25, 5);
		expect(g.columns).toBe(5);
		expect(g.rows).toBe(5);
		expect(g.width).toBe(2 * 16 + 5 * CARD_W + 4 * 12);
		expect(g.height).toBe(2 * 16 + 5 * CARD_H + 4 * 12);
		expect(g.x(0)).toBe(16);
		expect(g.x(4)).toBe(16 + 4 * PITCH_X);
		expect(g.y(4)).toBe(16 + 4 * PITCH_Y);
	});

	it('gives adjacent cells exactly one gap between them, inside the right/bottom pad', () => {
		const g = gridLayout(25, 5);
		expect(g.x(1) - (g.x(0) + CARD_W)).toBe(12);
		expect(g.y(1) - (g.y(0) + CARD_H)).toBe(12);
		expect(g.x(4) + CARD_W + 16).toBe(g.width);
		expect(g.y(4) + CARD_H + 16).toBe(g.height);
	});

	it('allows a partial last row without shrinking the grid', () => {
		const g = gridLayout(7, 3);
		expect(g.columns).toBe(3);
		expect(g.rows).toBe(3); // 7 cards → 2 full rows + 1
		expect(g.width).toBe(2 * 16 + 3 * CARD_W + 2 * 12);
		expect(g.height).toBe(2 * 16 + 3 * CARD_H + 2 * 12);
		// 7th card (index 6) is the first cell of row 3.
		expect([g.x(6 % g.columns), g.y(Math.floor(6 / g.columns))]).toEqual([g.x(0), g.y(2)]);
	});

	it('sizes a single partial row as one card tall', () => {
		const g = gridLayout(3, 5);
		expect(g.rows).toBe(1);
		expect(g.height).toBe(2 * 16 + CARD_H);
		expect(g.width).toBe(2 * 16 + 5 * CARD_W + 4 * 12);
	});

	it('coerces a non-positive or fractional column count to at least one column', () => {
		expect(gridLayout(4, 0).columns).toBe(1);
		expect(gridLayout(4, 0).rows).toBe(4);
		expect(gridLayout(4, 2.9).columns).toBe(2);
	});
});
