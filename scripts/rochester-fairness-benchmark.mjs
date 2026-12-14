#!/usr/bin/env node

// Compare default snake rotation with fairPackIndex using common decreasing
// card values. Run with: node --experimental-strip-types scripts/rochester-fairness-benchmark.mjs
import { fairPackIndex } from '../src/lib/utils/rochester-order.ts';

const ROUND_SIZES = [15, 15, 10];

function packIndex(seat, players, round, pick, size, fair) {
	if (fair) return fairPackIndex(seat, players, round, pick, size);
	const direction = round % 2 === 0 ? 1 : -1;
	return (((seat + direction * pick) % players) + players) % players;
}

function valueAt(pick, packSize, squared) {
	const value = packSize - pick;
	return squared ? value ** 2 : value;
}

function range(values) {
	return Math.max(...values) - Math.min(...values);
}

function maxPackRange(scores) {
	return Math.max(...scores.map(range));
}

function simulate(players, roundSizes, fair) {
	const roundScores = roundSizes.map((size, round) => {
		const linear = Array.from({ length: players }, () => Array(players).fill(0));
		const squared = Array.from({ length: players }, () => Array(players).fill(0));
		for (let pick = 0; pick < size; pick++) {
			for (let seat = 0; seat < players; seat++) {
				const pack = packIndex(seat, players, round, pick, size, fair);
				linear[pack][seat] += valueAt(pick, size, false);
				squared[pack][seat] += valueAt(pick, size, true);
			}
		}
		return { size, linear, squared };
	});

	// Pack index remains the identity used across rounds. Fair scheduling rotates
	// which seat opens each index, so this deliberately does not relabel by seat.
	const cumulativeByOriginalPackIndex = {
		linear: Array.from({ length: players }, () => Array(players).fill(0)),
		squared: Array.from({ length: players }, () => Array(players).fill(0))
	};
	for (const result of roundScores) {
		for (let pack = 0; pack < players; pack++) {
			for (let seat = 0; seat < players; seat++) {
				cumulativeByOriginalPackIndex.linear[pack][seat] += result.linear[pack][seat];
				cumulativeByOriginalPackIndex.squared[pack][seat] += result.squared[pack][seat];
			}
		}
	}

	return {
		perRound: roundScores.map(({ size, linear, squared }, round) => ({
			round: round + 1,
			packSize: size,
			withinPhysicalPack: { linear: maxPackRange(linear), squared: maxPackRange(squared) }
		})),
		worstWithinPhysicalPack: {
			linear: Math.max(...roundScores.map(({ linear }) => maxPackRange(linear))),
			squared: Math.max(...roundScores.map(({ squared }) => maxPackRange(squared)))
		},
		cumulativeByOriginalPackIndex: {
			linear: maxPackRange(cumulativeByOriginalPackIndex.linear),
			squared: maxPackRange(cumulativeByOriginalPackIndex.squared)
		}
	};
}

function permutations(players) {
	const result = [];
	function visit(prefix, remaining) {
		if (remaining.length === 0) {
			result.push(prefix);
			return;
		}
		for (let index = 0; index < remaining.length; index++) {
			visit(
				[...prefix, remaining[index]],
				[...remaining.slice(0, index), ...remaining.slice(index + 1)]
			);
		}
	}
	visit(
		[],
		Array.from({ length: players }, (_, index) => index)
	);
	return result;
}

// Each aligned N-pick block must be Latin: every seat-pack pair occurs once.
// A partial final block may contain no repeated seat-pack pair either.
function exhaustiveLatinBaseline(players, length) {
	const allPermutations = permutations(players);
	const visitsByBlock = Array.from({ length: Math.ceil(length / players) }, () =>
		Array.from({ length: players }, () => Array(players).fill(0))
	);
	const linear = Array.from({ length: players }, () => Array(players).fill(0));
	const squared = Array.from({ length: players }, () => Array(players).fill(0));
	let schedules = 0;
	let best = [Infinity, Infinity];

	function visit(pick) {
		if (pick === length) {
			schedules++;
			const candidate = [maxPackRange(linear), maxPackRange(squared)];
			if (candidate[0] < best[0] || (candidate[0] === best[0] && candidate[1] < best[1])) {
				best = candidate;
			}
			return;
		}

		const blockVisits = visitsByBlock[Math.floor(pick / players)];
		for (const assignment of allPermutations) {
			let valid = true;
			for (let seat = 0; seat < players; seat++) {
				if (blockVisits[assignment[seat]][seat] === 1) {
					valid = false;
					break;
				}
			}
			if (!valid) continue;

			for (let seat = 0; seat < players; seat++) {
				const pack = assignment[seat];
				blockVisits[pack][seat]++;
				linear[pack][seat] += valueAt(pick, length, false);
				squared[pack][seat] += valueAt(pick, length, true);
			}
			visit(pick + 1);
			for (let seat = 0; seat < players; seat++) {
				const pack = assignment[seat];
				blockVisits[pack][seat]--;
				linear[pack][seat] -= valueAt(pick, length, false);
				squared[pack][seat] -= valueAt(pick, length, true);
			}
		}
	}

	visit(0);
	const fair = simulate(players, [length], true);
	const defaultOrder = simulate(players, [length], false);
	return {
		players,
		length,
		validAlignedLatinSchedules: schedules,
		optimum: { linear: best[0], squared: best[1] },
		fairSchedule: fair.worstWithinPhysicalPack,
		defaultSchedule: defaultOrder.worstWithinPhysicalPack
	};
}

const scenarios = [2, 3, 4, 6, 8].map((players) => ({
	players,
	roundSizes: ROUND_SIZES,
	default: simulate(players, ROUND_SIZES, false),
	fair: simulate(players, ROUND_SIZES, true)
}));
const exhaustive = [
	[2, 4],
	[3, 6],
	[2, 3],
	[3, 4]
].map(([players, length]) => exhaustiveLatinBaseline(players, length));

console.log('Rochester fairness benchmark');
console.log(
	`Scenario: ${ROUND_SIZES.join('+')} cards per pack; each round uses v(pick) = K - pick and v(pick)^2, where K is that round's pack size and pick is zero-based.`
);
console.log('Ranges are maximum across-pack spreads among seats; lower is better.');
console.log(
	'Within-pack = worst range for one physical pack in any round. Cumulative = range by original pack index; fair rotation shifts which seat opens each index.'
);
console.log('');
console.log('seats method within(linear,squared) cumulative-by-original-pack(linear,squared)');
for (const scenario of scenarios) {
	for (const method of ['default', 'fair']) {
		const result = scenario[method];
		console.log(
			`${scenario.players} ${method} (${result.worstWithinPhysicalPack.linear},${result.worstWithinPhysicalPack.squared}) (${result.cumulativeByOriginalPackIndex.linear},${result.cumulativeByOriginalPackIndex.squared})`
		);
	}
}
console.log('');
console.log(
	'Exhaustive aligned Latin-block baselines (each full N-pick block visits every seat-pack pair once; partial blocks have no repeats):'
);
for (const result of exhaustive) {
	console.log(
		`${result.players} seats / ${result.length} picks: optimum (${result.optimum.linear},${result.optimum.squared}), fair (${result.fairSchedule.linear},${result.fairSchedule.squared}), default (${result.defaultSchedule.linear},${result.defaultSchedule.squared}); ${result.validAlignedLatinSchedules} schedules checked`
	);
}
console.log('');
console.log(
	JSON.stringify(
		{ scenario: ROUND_SIZES, scenarios, exhaustiveAlignedLatinBaselines: exhaustive },
		null,
		2
	)
);
