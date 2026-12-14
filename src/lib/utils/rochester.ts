/**
 * Shared Rochester pack/pick sizing.
 *
 * A Rochester draft opens `rounds = ceil(deckSize / packSize)` rounds of
 * `players` full `packSize`-card packs. The `deckSize` picks per seat are spread
 * as evenly as possible over those rounds: with `q = floor(deckSize / rounds)` and
 * `m = deckSize mod rounds`, each seat picks `q + 1` cards in the first `m` rounds
 * and `q` cards in the rest. After a round's `D` picks, the `packSize - D` cards
 * left in every pack are discarded. The cube must supply
 * `players * packSize * rounds` cards; only `players * deckSize` are awarded.
 */
export interface RochesterPlan {
	/** Rounds to open: ceil(deckSize / packSize). */
	rounds: number;
	/** Base picks per seat in a round: floor(deckSize / rounds). */
	basePicks: number;
	/** Rounds that take one extra pick (the first `extraRounds`): deckSize mod rounds. */
	extraRounds: number;
	/** Cards the cube must supply: players * packSize * rounds. */
	poolRequired: number;
	/** Cards awarded per seat: deckSize. */
	picksPerSeat: number;
	/** Picks each seat makes in round r, for r = 0..rounds-1. */
	picksPerRound: number[];
}

/** The pack/pick sizing for a Rochester draft. `players`, `packSize` and `deckSize` must be >= 1. */
export function rochesterPlan(players: number, packSize: number, deckSize: number): RochesterPlan {
	const rounds = Math.ceil(deckSize / packSize);
	const basePicks = Math.floor(deckSize / rounds);
	const extraRounds = deckSize % rounds;
	const picksPerRound = Array.from({ length: rounds }, (_, r) =>
		r < extraRounds ? basePicks + 1 : basePicks
	);
	return {
		rounds,
		basePicks,
		extraRounds,
		poolRequired: players * packSize * rounds,
		picksPerSeat: deckSize,
		picksPerRound
	};
}

/** Completed picks per seat before round `r` starts: `r * basePicks + min(r, extraRounds)`. */
export function picksBeforeRound(plan: RochesterPlan, r: number): number {
	return r * plan.basePicks + Math.min(r, plan.extraRounds);
}
