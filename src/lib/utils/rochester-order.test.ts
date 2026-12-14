import { describe, expect, it } from 'vitest';
import { EXACT_ROCHESTER_OFFSETS } from './rochester-exact-table.ts';
import { fairOffsets, fairPackIndex } from './rochester-order.ts';

/** The fallback: one direction per block, reversed each block. */
const reflected = (players: number, depth: number) =>
	Array.from({ length: depth }, (_, t) =>
		Math.floor(t / players) % 2 === 0 ? t % players : players - 1 - (t % players)
	);

/** The (linear, squared) fairness gaps for a depth-D order with pack size K. */
function gaps(order: readonly number[], players: number, packSize: number): [number, number] {
	const curves = [
		Array.from({ length: order.length }, (_, t) => packSize - t),
		Array.from({ length: order.length }, (_, t) => (packSize - t) ** 2)
	];
	const out = curves.map((curve) => {
		const totals = Array.from({ length: players }, () => 0);
		curve.forEach((weight, t) => (totals[order[t]] += weight));
		return Math.max(...totals) - Math.min(...totals);
	});
	return [out[0], out[1]];
}

const SEATS = [2, 3, 4, 5, 6, 8, 10];

describe('fairOffsets', () => {
	it('falls back to reflection for a shape with no exact table entry', () => {
		// 999 is far outside any generated shape, so the table cannot have it.
		expect(EXACT_ROCHESTER_OFFSETS['4:999:999']).toBeUndefined();
		expect([...fairOffsets(4, 999, 999)]).toEqual(reflected(4, 999));
	});

	it('is full depth and visits each pack once per full block', () => {
		for (const players of SEATS) {
			for (const depth of [players, players * 2, players * 2 + 1]) {
				const packSize = depth + players; // any K >= depth
				const offsets = fairOffsets(players, packSize, depth);
				expect(offsets).toHaveLength(depth);
				for (let start = 0; start < depth; start += players) {
					const block = offsets.slice(start, start + players);
					expect(new Set(block).size).toBe(block.length);
				}
			}
		}
	});

	it('assigns every pack to exactly one seat at every pick', () => {
		for (const players of SEATS) {
			const packSize = players * 3;
			for (let pick = 0; pick < packSize; pick++) {
				const packs = Array.from({ length: players }, (_, seat) =>
					fairPackIndex(seat, players, 0, pick, packSize, packSize)
				);
				expect(new Set(packs).size).toBe(players);
			}
		}
	});

	it('hits the certified fairness gaps for the admitted shapes', () => {
		// docs/galois/PLAN.md §6.1: the worked example's (4,15,14)/(4,15,13) and the
		// full-round cases, all lexicographic (linear, squared) optima.
		expect(gaps(fairOffsets(4, 15, 15), 4, 15)).toEqual([0, 8]);
		expect(gaps(fairOffsets(4, 15, 14), 4, 15)).toEqual([1, 9]);
		expect(gaps(fairOffsets(4, 15, 13), 4, 15)).toEqual([1, 22]);
		expect(gaps(fairOffsets(4, 10, 10), 4, 10)).toEqual([1, 25]);
		expect(gaps(fairOffsets(2, 8, 8), 2, 8)).toEqual([0, 0]);
	});

	it('uses the first-D identity offsets when D <= N', () => {
		for (const [players, packSize, depth] of [
			[4, 15, 3],
			[4, 15, 4],
			[6, 15, 6]
		]) {
			expect([...fairOffsets(players, packSize, depth)]).toEqual(
				Array.from({ length: depth }, (_, t) => t)
			);
		}
	});
});

describe('EXACT_ROCHESTER_OFFSETS', () => {
	it('every entry is a full-depth order with distinct picks per block', () => {
		for (const [key, offsets] of Object.entries(EXACT_ROCHESTER_OFFSETS)) {
			const [players, packSize, depth] = key.split(':').map(Number);
			expect(offsets).toHaveLength(depth);
			for (let start = 0; start < depth; start += players) {
				const block = offsets.slice(start, start + players);
				expect(new Set(block).size).toBe(block.length);
			}
			// A table entry must beat (or at least match) the fallback it replaces.
			const fallback = gaps(reflected(players, depth), players, packSize);
			const exact = gaps(offsets, players, packSize);
			expect(exact[0] <= fallback[0]).toBe(true);
		}
	});
});
