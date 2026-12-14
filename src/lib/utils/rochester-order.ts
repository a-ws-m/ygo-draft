// Each block visits all packs. Reflecting alternate blocks pairs an early
// visit with a late visit. Shift opening packs each round to share first picks.
export function fairPackIndex(seat: number, players: number, round: number, pick: number): number {
	const position = pick % players;
	const offset = Math.floor(pick / players) % 2 === 0 ? position : players - 1 - position;
	return (seat + round + offset) % players;
}
