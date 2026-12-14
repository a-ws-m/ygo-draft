/**
 * Rochester pack order.
 *
 * A round's schedule is a list of offsets: at pick `t`, seat `s` holds pack
 * `(s + round + offset[t]) mod players`. The schedule depends on the seat count,
 * the physical pack size `K` and the round's pick depth `D`: offsets come from a
 * precomputed table keyed `"<players>:<K>:<D>"` (rochester-exact-table.ts) for the
 * shapes where the fairness MIP is tractable; every other shape falls back to the
 * reflected Latin square, which reverses direction every block of `players` picks.
 */
import { EXACT_ROCHESTER_OFFSETS } from './rochester-exact-table.ts';

/** The reflected Latin-square offsets for `depth` picks: one direction per block, reversed each block. */
function reflectedOffsets(players: number, depth: number): number[] {
	return Array.from({ length: depth }, (_, t) =>
		Math.floor(t / players) % 2 === 0 ? t % players : players - 1 - (t % players)
	);
}

/** A round's offsets: the exact table for this (players, packSize, depth), else reflection. */
export function fairOffsets(players: number, packSize: number, depth: number): readonly number[] {
	return (
		EXACT_ROCHESTER_OFFSETS[`${players}:${packSize}:${depth}`] ?? reflectedOffsets(players, depth)
	);
}

/**
 * The pack seat `seat` holds at pick `pick` of round `round`. `packSize` is the
 * physical pack size `K` and `depth` is the round's pick count `D` (a full round
 * uses `depth = packSize`; the final round uses `D < packSize`).
 */
export function fairPackIndex(
	seat: number,
	players: number,
	round: number,
	pick: number,
	packSize: number,
	depth: number
): number {
	const offsets = fairOffsets(players, packSize, depth);
	const offset = offsets[pick] ?? offsets[offsets.length - 1] ?? 0;
	return (seat + round + offset) % players;
}
