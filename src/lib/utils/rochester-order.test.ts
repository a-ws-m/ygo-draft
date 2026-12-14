import { describe, expect, it } from 'vitest';
import { EXACT_ROCHESTER_OFFSETS } from './rochester-exact-table.ts';
import { fairOffsets, fairPackIndex } from './rochester-order.ts';

/** The pre-table fallback: one direction per block, reversed each block. */
const reflected = (players: number, roundLength: number) =>
	Array.from({ length: roundLength }, (_, t) =>
		Math.floor(t / players) % 2 === 0 ? t % players : players - 1 - (t % players)
	);

/** The (linear, squared) fairness gaps for one pack, matching the benchmark. */
function gaps(order: readonly number[], players: number): [number, number] {
	const k = order.length;
	const curves = [
		Array.from({ length: k }, (_, t) => k - t),
		Array.from({ length: k }, (_, t) => (k - t) ** 2)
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
		// 999 is far outside any generated length, so the table cannot have it.
		expect(EXACT_ROCHESTER_OFFSETS['4:999']).toBeUndefined();
		expect([...fairOffsets(4, 999)]).toEqual(reflected(4, 999));
	});

	it('is full length and visits each pack once per full block', () => {
		for (const players of SEATS) {
			for (const roundLength of [players, players * 2, players * 2 + 1]) {
				const offsets = fairOffsets(players, roundLength);
				expect(offsets).toHaveLength(roundLength);
				for (let start = 0; start < roundLength; start += players) {
					const block = offsets.slice(start, start + players);
					expect(new Set(block).size).toBe(block.length);
				}
			}
		}
	});

	it('assigns every pack to exactly one seat at every pick', () => {
		for (const players of SEATS) {
			const roundLength = players * 3;
			for (let pick = 0; pick < roundLength; pick++) {
				const packs = Array.from({ length: players }, (_, seat) =>
					fairPackIndex(seat, players, 0, pick, roundLength)
				);
				expect(new Set(packs).size).toBe(players);
			}
		}
	});

	it('hits the certified fairness gaps for the admitted shapes', () => {
		// Targets from docs/galois/PLAN.md (linear, squared); reflection gives
		// (0,8), (2,28) and (0,48) for these shapes, so the table must beat it.
		expect(gaps(fairOffsets(2, 8), 2)).toEqual([0, 0]);
		expect(gaps(fairOffsets(4, 10), 4)).toEqual([1, 25]);
		expect(gaps(fairOffsets(4, 15), 4)).toEqual([0, 8]);
	});
});
