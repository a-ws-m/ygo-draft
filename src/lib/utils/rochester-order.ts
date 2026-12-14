/**
 * Rochester pack order.
 *
 * A round's schedule is a list of offsets: at pick `t`, seat `s` holds pack
 * `(s + round + offset[t]) mod players`. Offsets come from a precomputed table
 * for the (seats, pack length) shapes where the fairness MIP is tractable
 * (`rochester-exact-table.ts`); every other shape falls back to the reflected
 * Latin square this module shipped before the table, which reverses direction
 * every block of `players` picks.
 */
import { EXACT_ROCHESTER_OFFSETS } from './rochester-exact-table.ts';

/** The reflected Latin-square offsets: one direction per block, reversed each block. */
function reflectedOffsets(players: number, roundLength: number): number[] {
	return Array.from({ length: roundLength }, (_, t) =>
		Math.floor(t / players) % 2 === 0 ? t % players : players - 1 - (t % players)
	);
}

/** A round's offsets: the exact table when one exists for this shape, else reflection. */
export function fairOffsets(players: number, roundLength: number): readonly number[] {
	return (
		EXACT_ROCHESTER_OFFSETS[`${players}:${roundLength}`] ?? reflectedOffsets(players, roundLength)
	);
}

/**
 * The pack seat `seat` holds at pick `pick` of round `round`. `roundLength` is the
 * round's pack size (a full round uses `packSize`; a short final round uses its
 * own length) and selects the schedule.
 */
export function fairPackIndex(
	seat: number,
	players: number,
	round: number,
	pick: number,
	roundLength: number
): number {
	const offsets = fairOffsets(players, roundLength);
	const offset = offsets[pick] ?? offsets[offsets.length - 1] ?? 0;
	return (seat + round + offset) % players;
}
