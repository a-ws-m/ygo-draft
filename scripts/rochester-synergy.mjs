// node scripts/rochester-synergy.mjs <cube.csv> <local D1 sqlite> [deal count]
// env: SYNERGY_FN=pair|quad|threshold, BALANCED_PACKS=1, SEED_BASE=<int>
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import Papa from 'papaparse';
import { fairOffsets } from '../src/lib/utils/rochester-order.ts';

const [file, database, count = '2000'] = process.argv.slice(2);
const synergyFn = process.env.SYNERGY_FN ?? 'pair';
if (!['pair', 'quad', 'threshold'].includes(synergyFn))
	throw Error(`SYNERGY_FN must be pair|quad|threshold, got ${synergyFn}`);
const balancedPacks = process.env.BALANCED_PACKS === '1';
const seedBase = Number(process.env.SEED_BASE ?? 0);
const db = new DatabaseSync(database, { readOnly: true });
const query = db.prepare('SELECT api_data FROM cards WHERE id=?');
const groups = new Map();
let missing = 0,
	rarities = 0;
function hash(x) {
	x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
	x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
	return (x ^ (x >>> 16)) >>> 0;
}
const cards = Papa.parse(readFileSync(file, 'utf8'), { skipEmptyLines: true }).data.flatMap(
	([id, , , qty]) => {
		const row = query.get(Number(id));
		if (!row) missing++;
		const data = JSON.parse(row?.api_data ?? '{}');
		if (data.rarity) rarities++;
		const tag = data.archetype;
		if (tag && !groups.has(tag)) groups.set(tag, groups.size + 1);
		return Array.from({ length: Number(qty) }, () => ({
			id: Number(id),
			g: groups.get(tag) ?? 0,
			v: hash(Number(id)) / 2 ** 32
		}));
	}
);
db.close();
const tagged = cards.filter((c) => c.g).length;
const groupCount = new Set(cards.filter((c) => c.g).map((c) => c.g)).size;
const sigma = Math.sqrt(
	cards.reduce((s, c) => s + c.v ** 2, 0) / cards.length -
		(cards.reduce((s, c) => s + c.v, 0) / cards.length) ** 2
);
const depths = [14, 13, 13];
// E7 precedence selections from scripts/rochester-precedence.py
const e7Offsets = {
	prec: {
		14: [0, 1, 2, 3, 3, 1, 0, 2, 3, 2, 1, 0, 2, 0],
		13: [0, 1, 3, 2, 2, 3, 1, 0, 0, 1, 3, 2, 2]
	},
	precGap: {
		14: [0, 1, 2, 3, 3, 1, 0, 2, 3, 2, 1, 0, 2, 0],
		13: [0, 1, 3, 2, 2, 0, 3, 1, 1, 2, 3, 0, 3]
	},
	precTier: {
		14: [0, 1, 3, 2, 2, 3, 1, 0, 2, 3, 1, 0, 0, 1],
		13: [0, 1, 3, 2, 3, 2, 1, 0, 2, 1, 3, 0, 0]
	}
};
const scheduleNames = [
	'default',
	'exact',
	'exact-remapped',
	'reflected',
	'cyclic-reflected',
	'xor'
];
if (process.env.E7 === '1') scheduleNames.push('prec', 'precGap', 'precTier');
const schedules = {};
for (const name of scheduleNames) {
	schedules[name] = depths.map((d, r) =>
		Array.from({ length: d }, (_, t) => {
			if (e7Offsets[name]) return (r + e7Offsets[name][d][t]) % 4;
			const b = Math.floor(t / 4),
				pos = t % 4,
				ref = b % 2 ? 3 - pos : pos;
			if (name === 'exact-remapped') return (r + [0, 2, 1, 3][fairOffsets(4, 15, d)[t]]) % 4;
			if (name === 'exact') return (r + fairOffsets(4, 15, d)[t]) % 4;
			if (name === 'default') return (r % 2 ? 4 - pos : pos) % 4;
			if (name === 'xor')
				return (r + (pos ^ (((b & 1) ^ ((b >> 1) & 1)) + 2 * ((b & 1) ^ ((b >> 2) & 1))))) % 4;
			return (r + ref + (name === 'cyclic-reflected' ? Math.floor(t / 8) : 0)) % 4;
		})
	);
}
// bonus for a same-group pick: n = distinct ids of the group already held,
// held = whether this exact card id is already held.
function matchBonus(n, held, bonus) {
	if (synergyFn === 'quad') return bonus * n; // C(n,2) marginal
	if (synergyFn === 'threshold') return n === 1 ? bonus : 0; // completes the second card only
	return n === 1 && !held ? bonus : 0; // pair: first distinct match only
}
function play(piles, rounds, bonus, look, rotation) {
	const seen = Array.from({ length: 4 }, () => new Map()),
		held = Array.from({ length: 4 }, () => new Map()),
		scores = [0, 0, 0, 0];
	let pairs = 0,
		discardedTagged = 0;
	for (const [r, order] of rounds.entries()) {
		const packs = piles.slice(4 * r, 4 * r + 4).map((p) => p.slice());
		for (const [t, offset] of order.entries())
			for (let s = 0; s < 4; s++) {
				const pack = packs[(s + offset + rotation) % 4],
					tags = seen[s],
					own = held[s];
				const gain = (c) => {
					const set = c.g ? own.get(c.g) : undefined;
					return c.v + (c.g ? matchBonus(set?.size ?? 0, set?.has(c.id) ?? false, bonus) : 0);
				};
				let best = -Infinity,
					index = 0;
				for (let i = 0; i < pack.length; i++) {
					const c = pack[i];
					let value = gain(c);
					if (look && order[t + 1] === offset) {
						let next = -Infinity;
						for (const other of pack)
							if (other !== c) {
								let extra = gain(other);
								if (c.g && c.g === other.g) {
									const set = own.get(c.g);
									const n = (set?.size ?? 0) + (set?.has(c.id) ? 0 : 1);
									const holdsOther = (set?.has(other.id) ?? false) || other.id === c.id;
									extra = other.v + matchBonus(n, holdsOther, bonus);
								}
								next = Math.max(next, extra);
							}
						value += next;
					}
					if (value > best) {
						best = value;
						index = i;
					}
				}
				const c = pack.splice(index, 1)[0];
				scores[s] += gain(c);
				if (c.g) {
					const first = tags.get(c.g);
					if (first === undefined) tags.set(c.g, c.id);
					else if (first > 0 && first !== c.id) {
						pairs++;
						tags.set(c.g, -1);
					}
					let set = own.get(c.g);
					if (!set) own.set(c.g, (set = new Set()));
					set.add(c.id);
				}
			}
		discardedTagged += packs.flat().filter((c) => c.g).length;
	}
	const split = [...new Set(seen.flatMap((tags) => [...tags.keys()]))].filter(
		(g) => seen.filter((tags) => tags.has(g)).length > 1 && !seen.some((tags) => tags.get(g) === -1)
	).length;
	const weak = Math.min(...scores);
	return [
		weak,
		Math.max(...scores) - weak,
		scores.reduce((a, b) => a + b),
		pairs,
		split,
		discardedTagged,
		...scores
	];
}
// static diagnostics are rotation-invariant: rotation only relabels seats/packs
const curves = {
	linear: (m) => m,
	squared: (m) => m * m,
	concave: (m) => m / (m + 1),
	top1: (m) => (m === 15 ? 1 : 0)
};
const diagnostics = Object.fromEntries(
	Object.entries(schedules).map(([name, rounds]) => [
		name,
		rounds.map((order) => {
			const totals = (f) =>
				[0, 1, 2, 3].map((seat) =>
					order.reduce((sum, offset, t) => sum + (offset === seat ? f(15 - t) : 0), 0)
				);
			const gap = (f) => {
				const v = totals(f);
				return Math.max(...v) - Math.min(...v);
			};
			const weights = [0, 1, 2, 3].map((seat) =>
				[0, 1, 2, 3].map((b) =>
					order.reduce((sum, offset, t) => sum + ((seat + offset) % 4 === b ? 15 - t : 0), 0)
				)
			);
			let l2 = 0;
			for (let i = 0; i < 4; i++)
				for (let j = i + 1; j < 4; j++)
					l2 = Math.max(
						l2,
						weights[i].reduce((s, w, b) => s + (w - weights[j][b]) ** 2, 0)
					);
			const prec = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
			for (let b = 0; b < order.length; b += 4) {
				const block = order.slice(b, b + 4);
				for (let k = 0; k + 1 < block.length; k++)
					for (let p = 0; p < 4; p++) prec[(p - block[k] + 8) % 4][(p - block[k + 1] + 8) % 4]++;
			}
			const off = prec.flatMap((row, i) => row.filter((_, j) => i !== j));
			for (let i = 0; i < order.length; i += 4)
				if (new Set(order.slice(i, i + 4)).size !== order.slice(i, i + 4).length)
					throw Error('Invalid Latin block');
			return {
				gaps: [gap(curves.linear), gap(curves.squared)],
				gapsConcave: gap(curves.concave),
				gapsTop1: gap(curves.top1),
				l2,
				precedenceImbalance: Math.max(...off) - Math.min(...off),
				repeats: order.filter((v, i) => i > 0 && v === order[i - 1]).length
			};
		})
	])
);
const trials = new Map();
for (let i = 1; i <= Number(count); i++) {
	const seed = seedBase * 1_000_000 + i;
	let state = seed;
	const random = () => hash(++state + Math.imul(seed, 1000003)) / 2 ** 32;
	function shuffle(a) {
		for (let i = a.length - 1; i > 0; i--) {
			const j = Math.floor(random() * (i + 1));
			[a[i], a[j]] = [a[j], a[i]];
		}
		return a;
	}
	const draw = shuffle(cards.slice()).slice(0, 180);
	const shuffled = draw.map((c) => ({ ...c }));
	for (let band = 0; band < 4; band++) {
		const members = shuffled.filter((c) => Math.floor(c.v * 4) === band);
		const tags = shuffle(members.map((c) => c.g));
		members.forEach((c, i) => (c.g = tags[i]));
	}
	const clustered = draw.slice().sort((a, b) => a.g - b.g);
	const packOrder = shuffle(Array.from({ length: 12 }, (_, i) => i));
	// one seat<->pack rotation per deal, from the deal RNG rather than the seed integer
	const rotation = Math.floor(random() * 4);
	const scenarios = {
		ordinary: draw,
		permuted: shuffled,
		clustered,
		dispersed: Array.from({ length: 180 }, (_, i) => clustered[(i % 15) * 12 + Math.floor(i / 15)])
	};
	for (const [mode, scenario] of Object.entries(scenarios)) {
		// balanced pack values: copy first, the scenarios share card objects
		const source = balancedPacks ? scenario.map((c) => ({ ...c })) : scenario;
		const packs = Array.from({ length: 12 }, (_, p) =>
			source.slice(packOrder[p] * 15, packOrder[p] * 15 + 15)
		);
		if (balancedPacks)
			for (const pack of packs) {
				const values = shuffle(Array.from({ length: 15 }, (_, i) => (i + 1) / 15));
				pack.forEach((c, i) => (c.v = values[i]));
			}
		for (const strength of mode === 'ordinary' ? [0, 0.5, 1, 2] : [1])
			for (const look of [false, true])
				for (const [name, rounds] of Object.entries(schedules)) {
					const key = [mode, strength, Number(look), name].join(',');
					if (!trials.has(key)) trials.set(key, []);
					trials.get(key).push(play(packs, rounds, strength * sigma, look, rotation));
				}
	}
}
function quantile(xs, p) {
	return xs.slice().sort((a, b) => a - b)[Math.floor((xs.length - 1) * p)];
}
function mean(xs) {
	return xs.reduce((a, b) => a + b, 0) / xs.length;
}
console.error(
	JSON.stringify({
		file,
		cards: cards.length,
		tagged,
		taggedFraction: tagged / cards.length,
		sEff: groupCount,
		groups: groupCount,
		missing,
		rarities,
		depths,
		schedules: Object.keys(schedules),
		deals: Number(count),
		seedBase,
		synergyFn,
		balancedPacks,
		diagnostics
	})
);
console.log(
	'mode,strength,lookahead,schedule,meanWeak,p05Weak,meanGap,p95Gap,meanTotal,meanPairs,meanSplitUncompleted,meanDiscardedTagged,seatMeanRange,pairedWeakVsExact,lo95,hi95,splitHalfWeakDelta'
);
for (const [key, rows] of trials) {
	const baseline = trials.get(key.replace(/[^,]+$/, 'exact'));
	const delta = rows.map((r, i) => r[0] - baseline[i][0]);
	const boot = Array.from({ length: 200 }, (_, b) =>
		mean(delta.map((_, i) => delta[hash(b * delta.length + i) % delta.length]))
	);
	const cols = Array.from({ length: 10 }, (_, i) => i).map((j) => rows.map((r) => r[j]));
	console.log(
		[
			key,
			...[
				mean(cols[0]),
				quantile(cols[0], 0.05),
				mean(cols[1]),
				quantile(cols[1], 0.95),
				mean(cols[2]),
				mean(cols[3]),
				mean(cols[4]),
				mean(cols[5]),
				Math.max(...cols.slice(6).map(mean)) - Math.min(...cols.slice(6).map(mean)),
				mean(delta),
				quantile(boot, 0.025),
				quantile(boot, 0.975),
				mean(delta.slice(Math.floor(delta.length / 2)))
			].map((x) => x.toFixed(4))
		].join(',')
	);
}
