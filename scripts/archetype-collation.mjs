// node scripts/archetype-collation.mjs <local D1 sqlite> [seeds]
//
// Prototype harness for two archetype-aware pool collation algorithms:
//   1. weighted subset + tilted quota (sample-then-fill)
//   2. concave-utility greedy knapsack
//
// It expands each cube exactly as `buildDraftPayload` does, treats `None`/missing
// and single-distinct-card archetypes as filler, and reports coverage, distinct
// archetypes, small-archetype saturation, JS distance between drafts, and the
// largest archetype's pool share. No app code is imported or changed.

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import Papa from 'papaparse';

const CUBES = [
	['goat-cube', 'static/goat-cube.csv'],
	['edison-cube', 'static/edison-cube.csv'],
	['demigamers-gx-cube', 'static/demigamers-gx-cube.csv'],
	['dino-rabbit', 'static/dino-rabbit.csv'],
	['generic-cube-magnum-opus', 'static/generic-cube-magnum-opus.csv']
];

const LEVELS = {
	light: { f: 0.5, m: 3, sigma: 0.4 },
	standard: { f: 0.65, m: 4, sigma: 0.6 },
	heavy: { f: 0.8, m: 6, sigma: 0.9 }
};

const POOL_SIZES = [180, 360];
const DEFAULT_SEEDS = 100;
const HERO = 'Elemental HERO';

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : 0);

function mulberry32(seed) {
	let a = seed >>> 0;
	return function () {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function seedFor(...parts) {
	let h = 2166136261;
	for (const part of parts) {
		for (const ch of String(part)) {
			h ^= ch.charCodeAt(0);
			h = Math.imul(h, 16777619);
		}
		h ^= 0x9e3779b9;
	}
	return h >>> 0;
}

function shuffle(xs, rng) {
	for (let i = xs.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[xs[i], xs[j]] = [xs[j], xs[i]];
	}
	return xs;
}

function take(xs, n, rng) {
	const copy = xs.slice();
	shuffle(copy, rng);
	return copy.slice(0, n);
}

function normalizeArchetype(raw) {
	if (raw == null) return null;
	const value = String(raw).trim();
	if (!value) return null;
	const lower = value.toLowerCase();
	return lower === 'none' || lower === 'null' ? null : value;
}

/** Expand a cube CSV exactly as `buildDraftPayload` does, using the local card DB. */
function loadCube(file, db) {
	const rows = Papa.parse(readFileSync(file, 'utf8'), { skipEmptyLines: true }).data;
	const query = db.prepare('SELECT api_data FROM cards WHERE id=?');
	const byArchetype = new Map();
	const filler = [];
	let total = 0;

	for (const row of rows) {
		if (!row || row.length < 4) continue;
		const id = Number(
			String(row[0])
				.replace(/^\uFEFF/, '')
				.trim()
		);
		const quantity = Math.max(1, Number(row[3]) || 1);
		const record = query.get(id);
		const data = record?.api_data ? JSON.parse(record.api_data) : {};
		const archetype = normalizeArchetype(data.archetype);
		for (let copy = 0; copy < quantity; copy++) {
			const entry = { id, archetype, copy };
			total++;
			if (!archetype) {
				filler.push(entry);
				continue;
			}
			let group = byArchetype.get(archetype);
			if (!group) {
				group = { archetype, copies: 0, ids: new Set(), entries: [] };
				byArchetype.set(archetype, group);
			}
			group.copies++;
			group.ids.add(id);
			group.entries.push(entry);
		}
	}

	const eligible = [];
	const fillerEntries = [...filler];
	for (const group of byArchetype.values()) {
		if (group.ids.size >= 2) {
			eligible.push({
				archetype: group.archetype,
				copies: group.copies,
				cards: group.ids.size,
				entries: group.entries
			});
		} else {
			// A single distinct card is not a draftable theme; treat it as filler.
			fillerEntries.push(...group.entries);
		}
	}
	eligible.sort((a, b) => b.copies - a.copies || a.archetype.localeCompare(b.archetype));

	const tagged = sum(eligible.map((a) => a.copies));
	const effective = tagged > 0 ? 1 / sum(eligible.map((a) => (a.copies / tagged) ** 2)) : 0;
	const alpha = effective > 0 ? 0.5 * (1 - 1 / effective) : 0;
	return { file, total, eligible, filler: fillerEntries, tagged, effective, alpha };
}

/** Fill the pool from filler first, then unselected/overflow, and shuffle. */
function finish(pool, P, prep, rng, nByArchetype, budget, selected) {
	const used = new Set(pool);
	const fill = prep.filler.filter((entry) => !used.has(entry));
	if (fill.length < P - pool.length) {
		for (const group of prep.eligible) {
			for (const entry of group.entries) {
				if (!used.has(entry)) fill.push(entry);
			}
		}
	}
	shuffle(fill, rng);
	const remaining = P - pool.length;
	if (fill.length < remaining) {
		throw new Error(`cube has ${pool.length + fill.length} cards, need ${P}`);
	}
	pool.push(...fill.slice(0, remaining));
	shuffle(pool, rng);
	if (pool.length !== P) throw new Error(`pool length ${pool.length}, expected ${P}`);
	return { pool, nByArchetype, budget, selected };
}

/** Option 1: weighted subset, tilted quota, spill, universal fill. */
function option1(prep, P, level, rng) {
	const { eligible } = prep;
	if (eligible.length === 0) return finish([], P, prep, rng, new Map(), 0, []);
	const budget = Math.min(Math.floor(level.f * P), prep.tagged);
	const cap = Math.floor(P / 4);
	const K =
		budget <= 0
			? 0
			: prep.effective < 6
				? Math.min(eligible.length, Math.max(6, Math.floor(budget / 2)))
				: Math.min(
						eligible.length,
						Math.max(6, Math.floor(budget / level.m)),
						Math.max(1, Math.floor(budget / 2))
					);
	if (K === 0) return finish([], P, prep, rng, new Map(), 0, []);

	const weights = eligible.map(
		(a) => a.copies ** prep.alpha * Math.exp(level.sigma * (rng() - rng()))
	);
	const keyed = eligible.map((_, i) => ({ i, key: rng() ** (1 / weights[i]) }));
	keyed.sort((a, b) => b.key - a.key);
	const selected = keyed.slice(0, K).map((x) => x.i);
	const selectedSet = new Set(selected);
	const capacity = () => sum(selected.map((i) => Math.min(eligible[i].copies, cap)));

	// A selected subset that cannot hold the budget would silently undershoot it;
	// add the next-highest-weight archetypes until the capacity covers B.
	if (capacity() < budget) {
		const rest = eligible
			.map((_, i) => i)
			.filter((i) => !selectedSet.has(i))
			.sort((a, b) => weights[b] - weights[a]);
		for (const i of rest) {
			selected.push(i);
			selectedSet.add(i);
			if (capacity() >= budget) break;
		}
	}

	const small = new Set(selected.filter((i) => eligible[i].cards <= 5));
	const large = selected.filter((i) => !small.has(i));
	const smallCost = sum([...small].map((i) => Math.min(eligible[i].copies, cap)));
	const largeBudget = Math.max(0, budget - smallCost);
	const largeWeight = sum(large.map((i) => weights[i]));
	const counts = new Array(eligible.length).fill(0);
	let allocated = 0;
	for (const i of selected) {
		if (small.has(i)) {
			counts[i] = Math.min(eligible[i].copies, cap);
		} else if (largeWeight > 0) {
			const share = weights[i] / largeWeight;
			counts[i] = Math.min(eligible[i].copies, cap, Math.max(2, Math.floor(share * largeBudget)));
		}
		allocated += counts[i];
	}
	while (allocated > budget) {
		let victim = -1;
		for (const i of large) {
			if (counts[i] > 2 && (victim < 0 || counts[i] > counts[victim])) victim = i;
		}
		if (victim < 0) break;
		counts[victim]--;
		allocated--;
	}
	if (allocated < budget) {
		const order = [...large].sort((a, b) => weights[b] - weights[a]);
		while (allocated < budget) {
			let progressed = false;
			for (const i of order) {
				const room = Math.min(eligible[i].copies, cap) - counts[i];
				if (room > 0) {
					counts[i]++;
					allocated++;
					progressed = true;
					if (allocated === budget) break;
				}
			}
			if (!progressed) break;
		}
	}

	const pool = [];
	const nByArchetype = new Map();
	for (const i of selected) {
		if (counts[i] <= 0) continue;
		const group = eligible[i];
		pool.push(...take(group.entries, counts[i], rng));
		nByArchetype.set(group.archetype, counts[i]);
	}
	return finish(
		pool,
		P,
		prep,
		rng,
		nByArchetype,
		budget,
		selected.map((i) => eligible[i])
	);
}

/** Option 2: concave-utility greedy knapsack; the subset emerges from jitter. */
function option2(prep, P, level, rng) {
	const { eligible } = prep;
	if (eligible.length === 0) return finish([], P, prep, rng, new Map(), 0, []);
	const budget = Math.min(Math.floor(level.f * P), prep.tagged);
	const cap = Math.floor(P / 4);
	const jitter = eligible.map(() => Math.exp(level.sigma * (rng() - rng())));
	const counts = new Array(eligible.length).fill(0);
	let allocated = 0;
	while (allocated < budget) {
		let best = -1;
		let bestValue = -Infinity;
		for (let i = 0; i < eligible.length; i++) {
			if (counts[i] >= Math.min(eligible[i].copies, cap)) continue;
			const marginal = jitter[i] * (Math.log1p(counts[i] + 1) - Math.log1p(counts[i]));
			if (marginal > bestValue) {
				bestValue = marginal;
				best = i;
			}
		}
		if (best < 0) break;
		counts[best]++;
		allocated++;
	}

	const pool = [];
	const nByArchetype = new Map();
	const selected = [];
	for (let i = 0; i < eligible.length; i++) {
		if (counts[i] <= 0) continue;
		const group = eligible[i];
		pool.push(...take(group.entries, counts[i], rng));
		nByArchetype.set(group.archetype, counts[i]);
		selected.push(group);
	}
	return finish(pool, P, prep, rng, nByArchetype, budget, selected);
}

function poolMetrics(pool, prep, P) {
	const eligibleSet = new Set(prep.eligible.map((a) => a.archetype));
	const counts = new Map();
	for (const entry of pool) {
		if (!entry.archetype || !eligibleSet.has(entry.archetype)) continue;
		counts.set(entry.archetype, (counts.get(entry.archetype) ?? 0) + 1);
	}
	const tagged = sum([...counts.values()]);
	const distinct = [...counts.values()].filter((n) => n >= 2).length;
	const coverage = counts.size;
	const small = prep.eligible.filter((a) => a.cards <= 5);
	const selectedSmall = small.filter((a) => (counts.get(a.archetype) ?? 0) > 0);
	const fullSmall = selectedSmall.filter((a) => (counts.get(a.archetype) ?? 0) === a.copies).length;
	const maxShare = Math.max(0, ...counts.values()) / P;
	const distribution = prep.eligible.map((a) => counts.get(a.archetype) ?? 0);
	return {
		taggedPct: tagged / P,
		distinct,
		coverage,
		fullSmall: selectedSmall.length ? fullSmall / selectedSmall.length : 1,
		maxShare,
		distribution
	};
}

function jsDistance(p, q) {
	const eps = 1e-9;
	const sp = sum(p) + eps * p.length;
	const sq = sum(q) + eps * q.length;
	let distance = 0;
	for (let i = 0; i < p.length; i++) {
		const a = (p[i] + eps) / sp;
		const b = (q[i] + eps) / sq;
		const m = (a + b) / 2;
		distance += 0.5 * a * Math.log2(a / m) + 0.5 * b * Math.log2(b / m);
	}
	return distance;
}

function runOption(prep, P, option, level, seeds) {
	const drafts = [];
	for (let i = 0; i < seeds; i++) {
		const rng = mulberry32(seedFor(prep.file, P, option, i));
		const result =
			option === 'option1' ? option1(prep, P, level, rng) : option2(prep, P, level, rng);
		drafts.push(poolMetrics(result.pool, prep, P));
	}
	let js = 0;
	let pairs = 0;
	for (let i = 0; i < drafts.length; i++) {
		for (let j = i + 1; j < drafts.length; j++) {
			js += jsDistance(drafts[i].distribution, drafts[j].distribution);
			pairs++;
		}
	}
	const heroIndex = prep.eligible.findIndex((a) => a.archetype === HERO);
	const hero = heroIndex >= 0 ? drafts.map((d) => d.distribution[heroIndex] / P) : [];
	return {
		taggedPct: mean(drafts.map((d) => d.taggedPct)),
		coverage: mean(drafts.map((d) => d.coverage)),
		distinct: mean(drafts.map((d) => d.distinct)),
		fullSmall: mean(drafts.map((d) => d.fullSmall)),
		maxShare: mean(drafts.map((d) => d.maxShare)),
		js: pairs ? js / pairs : 0,
		heroMean: hero.length ? mean(hero) : null,
		heroMax: hero.length ? Math.max(...hero) : null,
		heroCapRate: hero.length
			? hero.filter((x) => x <= Math.min(Math.floor(P / 4), 0.08 * P) / P).length / hero.length
			: null
	};
}

function pct(x) {
	return `${(100 * x).toFixed(1)}%`;
}

function main() {
	const dbPath = process.argv[2];
	const seeds = Number(process.argv[3] ?? DEFAULT_SEEDS);
	if (!dbPath) {
		console.error('usage: node scripts/archetype-collation.mjs <local D1 sqlite> [seeds]');
		process.exit(1);
	}
	const levelName = process.env.LEVEL ?? 'standard';
	const level = LEVELS[levelName];
	if (!level) {
		console.error(`LEVEL must be one of ${Object.keys(LEVELS).join(', ')}`);
		process.exit(1);
	}
	const db = new DatabaseSync(dbPath, { readOnly: true });

	console.log(`# Archetype collation prototype (${levelName}, ${seeds} seeds)`);
	console.log('');
	console.log(
		`Level: f=${level.f}, m=${level.m}, sigma=${level.sigma}. ` +
			'`tagged` is the achieved tagged share; `K1`/`K2` are archetypes with >=1/>=2 cards; ' +
			'`small full` is the share of selected small (<=5 distinct) archetypes receiving all copies.'
	);
	console.log('');
	console.log(
		'| cube | P | option | tagged | K1 | K2 | small full | JS | max share | HERO mean | HERO cap |'
	);
	console.log('|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|');

	for (const [name, file] of CUBES) {
		const prep = loadCube(file, db);
		console.log(
			`\n<!-- ${name}: ${prep.eligible.length} eligible, ${prep.tagged} tagged copies, ` +
				`S=${prep.tagged}, A_eff=${prep.effective.toFixed(1)}, alpha=${prep.alpha.toFixed(3)} -->`
		);
		for (const P of POOL_SIZES) {
			for (const option of ['option1', 'option2']) {
				const result = runOption(prep, P, option, level, seeds);
				const hero =
					result.heroMean == null ? ['-', '-'] : [pct(result.heroMean), pct(result.heroCapRate)];
				console.log(
					`| ${name} | ${P} | ${option} | ${pct(result.taggedPct)} | ` +
						`${result.coverage.toFixed(1)} | ${result.distinct.toFixed(1)} | ` +
						`${pct(result.fullSmall)} | ${result.js.toFixed(3)} | ` +
						`${pct(result.maxShare)} | ${hero[0]} | ${hero[1]} |`
				);
			}
		}
	}
	db.close();
}

main();
