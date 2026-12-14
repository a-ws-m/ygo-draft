// node scripts/archetype-collation.mjs <local D1 sqlite> [seeds]
//
// Revised prototype (support floors + cube fidelity). Two options:
//   1. weighted featured set + floor + proportional-to-cube-share allocation
//   2. floor-cost greedy featured set + the same allocation
//
// The objective is NOT flat representation. Any featured archetype gets at least
// min(copies, m) cards (m = 3/4/6 for Light/Standard/Heavy), with distinct-first
// sampling; above that floor, shares follow the cube's own sizes. Dominant
// archetypes are allowed to be large. Variability lives in the featured set
// (many-archetype cubes) and in the jittered shares (dominated cubes).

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
	light: { f: 0.5, m: 3, sigma: 0.4, kFactor: 2 },
	standard: { f: 0.65, m: 5, sigma: 0.6, kFactor: 2.25 },
	heavy: { f: 0.8, m: 6, sigma: 0.9, kFactor: 2.25 }
};

const POOL_SIZES = (process.env.POOLS ?? '180,360')
	.split(',')
	.map(Number)
	.filter((p) => Number.isInteger(p) && p > 0);
const DEFAULT_SEEDS = 100;
const COMMIT_MIN = 6;
const DISTINCT_MIN = 3;
const K_FACTOR = process.env.K_FACTOR ? Number(process.env.K_FACTOR) : null;
const M_OVERRIDE = process.env.M ? Number(process.env.M) : null;

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : 0);
const pct = (x) => `${(100 * x).toFixed(1)}%`;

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
				group = { archetype, copies: 0, ids: new Set(), entries: [], byCard: new Map() };
				byArchetype.set(archetype, group);
			}
			group.copies++;
			group.ids.add(id);
			group.entries.push(entry);
			const copies = group.byCard.get(id) ?? [];
			copies.push(entry);
			group.byCard.set(id, copies);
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
				entries: group.entries,
				byCard: group.byCard
			});
		} else {
			fillerEntries.push(...group.entries);
		}
	}
	eligible.sort((a, b) => b.copies - a.copies || a.archetype.localeCompare(b.archetype));

	const tagged = sum(eligible.map((a) => a.copies));
	const effective = tagged > 0 ? 1 / sum(eligible.map((a) => (a.copies / tagged) ** 2)) : 0;
	const copyByArchetype = new Map(eligible.map((a) => [a.archetype, a.copies]));
	return { file, total, eligible, filler: fillerEntries, tagged, effective, copyByArchetype };
}

/** Fill from filler only; adding unselected archetypes one-by-one would create traps. */
function finish(pool, P, prep, rng, nByArchetype, budget, selected) {
	const used = new Set(pool);
	const fill = prep.filler.filter((entry) => !used.has(entry));
	shuffle(fill, rng);
	const remaining = P - pool.length;
	if (fill.length < remaining) {
		throw new Error(`not enough filler to fill ${P} without a singleton trap`);
	}
	pool.push(...fill.slice(0, remaining));
	shuffle(pool, rng);
	if (pool.length !== P) throw new Error(`pool length ${pool.length}, expected ${P}`);
	return { pool, nByArchetype, budget, selected };
}

/** Distinct-first sampling: round-robin over the archetype's distinct cards. */
function takeDistinctFirst(group, n, rng) {
	const ids = shuffle([...group.byCard.keys()], rng);
	const out = [];
	let round = 0;
	while (out.length < n) {
		let added = false;
		for (const id of ids) {
			const copies = group.byCard.get(id);
			if (round < copies.length) {
				out.push(copies[round]);
				added = true;
				if (out.length === n) break;
			}
		}
		if (!added) break;
		round++;
	}
	if (out.length < n)
		throw new Error(`cannot take ${n} distinct-first cards from ${group.archetype}`);
	return out;
}

function floorOf(group, m) {
	return Math.min(group.copies, m);
}

/** Common floor + proportional-share allocation; returns n per eligible index. */
function allocate(eligible, selected, weights, budget, m) {
	const selectedWeight = sum(selected.map((i) => weights[i]));
	const counts = new Array(eligible.length).fill(0);
	if (selected.length === 0 || selectedWeight === 0) return counts;
	for (const i of selected) {
		const share = weights[i] / selectedWeight;
		const floor = floorOf(eligible[i], m);
		counts[i] = Math.min(eligible[i].copies, Math.max(floor, Math.floor(share * budget)));
	}
	let allocated = sum(counts);
	while (allocated > budget) {
		let victim = -1;
		for (const i of selected) {
			const floor = floorOf(eligible[i], m);
			if (counts[i] > floor && (victim < 0 || counts[i] > counts[victim])) victim = i;
		}
		if (victim < 0) break;
		counts[victim]--;
		allocated--;
	}
	if (allocated < budget) {
		const order = [...selected].sort((a, b) => weights[b] - weights[a]);
		while (allocated < budget) {
			let progressed = false;
			for (const i of order) {
				if (counts[i] < eligible[i].copies) {
					counts[i]++;
					allocated++;
					progressed = true;
					if (allocated === budget) break;
				}
			}
			if (!progressed) break;
		}
	}
	return counts;
}

function samplePool(eligible, selected, counts, P, prep, rng, budget) {
	const pool = [];
	const nByArchetype = new Map();
	for (const i of selected) {
		if (counts[i] <= 0) continue;
		const group = eligible[i];
		pool.push(...takeDistinctFirst(group, counts[i], rng));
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

/** Option 1: weighted featured set, then floor + proportional shares. */
function option1(prep, P, level, rng) {
	const { eligible } = prep;
	if (eligible.length === 0) return finish([], P, prep, rng, new Map(), 0, []);
	const budget = Math.min(Math.floor(level.f * P), prep.tagged);
	const m = level.m;
	const floorsFit = sum(eligible.map((a) => floorOf(a, m))) <= budget;
	const K =
		budget < m
			? 0
			: budget >= prep.tagged || (prep.effective < 6 && floorsFit)
				? eligible.length
				: Math.min(eligible.length, Math.floor(budget / (m * level.kFactor)));
	if (K === 0) return finish([], P, prep, rng, new Map(), 0, []);
	const weights = eligible.map((a) => a.copies * Math.exp(level.sigma * (rng() - rng())));
	const coreSize = Math.max(1, Math.floor(K / 3));
	const core = eligible.slice(0, coreSize).map((_, i) => i);
	const coreSet = new Set(core);
	const rest = eligible
		.map((_, i) => i)
		.filter((i) => !coreSet.has(i))
		.map((i) => ({ i, key: rng() ** (1 / weights[i]) }))
		.sort((a, b) => b.key - a.key);
	const selected = [...core, ...rest.slice(0, Math.max(0, K - coreSize)).map((x) => x.i)];
	const selectedSet = new Set(selected);
	const capacity = () => sum(selected.map((i) => eligible[i].copies));
	if (capacity() < budget) {
		const extra = eligible
			.map((_, i) => i)
			.filter((i) => !selectedSet.has(i))
			.sort((a, b) => weights[b] - weights[a]);
		for (const i of extra) {
			selected.push(i);
			selectedSet.add(i);
			if (capacity() >= budget) break;
		}
	}
	const counts = allocate(eligible, selected, weights, budget, m);
	return samplePool(eligible, selected, counts, P, prep, rng, budget);
}

/** Option 2: floor-cost greedy featured set, then the same allocation. */
function option2(prep, P, level, rng) {
	const { eligible } = prep;
	if (eligible.length === 0) return finish([], P, prep, rng, new Map(), 0, []);
	const budget = Math.min(Math.floor(level.f * P), prep.tagged);
	const m = level.m;
	if (budget < m) return finish([], P, prep, rng, new Map(), 0, []);
	const weights = eligible.map((a) => a.copies * Math.exp(level.sigma * (rng() - rng())));
	const order = eligible.map((_, i) => i).sort((a, b) => weights[b] - weights[a]);
	const floorsFit = sum(eligible.map((a) => floorOf(a, m))) <= budget;
	const maxK =
		budget >= prep.tagged || (prep.effective < 6 && floorsFit)
			? eligible.length
			: Math.min(eligible.length, Math.floor(budget / (m * level.kFactor)));
	const selected = [];
	let remaining = budget;
	for (const i of order) {
		if (selected.length >= maxK) break;
		const cost = floorOf(eligible[i], m);
		if (cost <= remaining) {
			selected.push(i);
			remaining -= cost;
		}
	}
	const counts = allocate(eligible, selected, weights, budget, m);
	return samplePool(eligible, selected, counts, P, prep, rng, budget);
}

function poolMetrics(pool, prep, result, P, m) {
	const eligibleSet = new Set(prep.eligible.map((a) => a.archetype));
	const counts = new Map();
	for (const entry of pool) {
		if (!entry.archetype || !eligibleSet.has(entry.archetype)) continue;
		counts.set(entry.archetype, (counts.get(entry.archetype) ?? 0) + 1);
	}
	const featured = result.selected.map((a) => a.archetype);
	const featuredSet = new Set(featured);
	const nBy = result.nByArchetype;
	const copyBy = prep.copyByArchetype;
	const cardsBy = new Map(prep.eligible.map((a) => [a.archetype, a.cards]));
	const distinctFor = (a) => new Set(pool.filter((e) => e.archetype === a).map((e) => e.id)).size;

	const supportOk = featured.every((a) => (nBy.get(a) ?? 0) >= Math.min(copyBy.get(a) ?? 0, m));
	const distinctSupportOk = featured.every(
		(a) => distinctFor(a) >= Math.min(cardsBy.get(a) ?? 0, DISTINCT_MIN)
	);
	const poolEligible = prep.eligible.filter((a) => (counts.get(a.archetype) ?? 0) > 0);
	const starved = poolEligible.filter(
		(a) => (counts.get(a.archetype) ?? 0) < Math.min(a.copies, m)
	);
	const distinctStarved = poolEligible.filter(
		(a) => distinctFor(a.archetype) < Math.min(a.cards, DISTINCT_MIN)
	);
	const starvation = poolEligible.length ? starved.length / poolEligible.length : 0;
	const distinctStarvation = poolEligible.length ? distinctStarved.length / poolEligible.length : 0;

	const featuredCounts = featured.map((a) => counts.get(a) ?? 0);
	const featuredCube = featured.map((a) => copyBy.get(a) ?? 0);
	const poolTotal = sum(featuredCounts);
	const cubeTotal = sum(featuredCube);
	const tv =
		poolTotal > 0 && cubeTotal > 0
			? 0.5 *
				featured.reduce((acc, a) => {
					const p = (counts.get(a) ?? 0) / poolTotal;
					const q = (copyBy.get(a) ?? 0) / cubeTotal;
					return acc + Math.abs(p - q);
				}, 0)
			: 0;
	const topArchetype = prep.eligible[0]?.archetype;
	const topPool = poolTotal && topArchetype ? (counts.get(topArchetype) ?? 0) / poolTotal : 0;
	const topCube = cubeTotal && topArchetype ? (copyBy.get(topArchetype) ?? 0) / cubeTotal : 0;
	const topRatio = topCube ? topPool / topCube : 0;

	const commitment = featured.filter(
		(a) =>
			(nBy.get(a) ?? 0) >= Math.min(copyBy.get(a) ?? 0, COMMIT_MIN) &&
			distinctFor(a) >= Math.min(cardsBy.get(a) ?? 0, DISTINCT_MIN)
	).length;
	const dominant = prep.eligible.slice(0, 2).map((a) => a.archetype);
	const dominantRel = dominant.every((a) => featuredSet.has(a)) ? 1 : 0;
	const distribution = prep.eligible.map((a) => counts.get(a.archetype) ?? 0);

	return {
		taggedPct: sum(counts.values()) / P,
		K: featured.length,
		support: supportOk ? 1 : 0,
		distinctSupport: distinctSupportOk ? 1 : 0,
		starvation,
		distinctStarvation,
		tv,
		topRatio,
		commit: featured.length ? commitment / featured.length : 1,
		dominantRel,
		featuredSet,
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
		const midpoint = (a + b) / 2;
		distance += 0.5 * a * Math.log2(a / midpoint) + 0.5 * b * Math.log2(b / midpoint);
	}
	return distance;
}

function jaccard(a, b) {
	let intersection = 0;
	for (const x of a) if (b.has(x)) intersection++;
	const union = a.size + b.size - intersection;
	return union ? intersection / union : 1;
}

function runOption(prep, P, option, level, seeds) {
	const drafts = [];
	for (let i = 0; i < seeds; i++) {
		const rng = mulberry32(seedFor(prep.file, P, option, i));
		const result =
			option === 'option1' ? option1(prep, P, level, rng) : option2(prep, P, level, rng);
		drafts.push(poolMetrics(result.pool, prep, result, P, level.m));
	}
	if (drafts.some((d) => d.support !== 1)) throw new Error(`${option} violated the support floor`);
	if (drafts.some((d) => d.distinctSupport !== 1))
		throw new Error(`${option} violated the distinct-card floor`);
	if (drafts.some((d) => d.starvation !== 0)) throw new Error(`${option} left a starved archetype`);
	if (drafts.some((d) => d.distinctStarvation !== 0))
		throw new Error(`${option} left a distinct-starved archetype`);

	let js = 0;
	let churn = 0;
	let pairs = 0;
	for (let i = 0; i < drafts.length; i++) {
		for (let j = i + 1; j < drafts.length; j++) {
			js += jsDistance(drafts[i].distribution, drafts[j].distribution);
			churn += 1 - jaccard(drafts[i].featuredSet, drafts[j].featuredSet);
			pairs++;
		}
	}
	return {
		taggedPct: mean(drafts.map((d) => d.taggedPct)),
		K: mean(drafts.map((d) => d.K)),
		support: mean(drafts.map((d) => d.support)),
		distinctSupport: mean(drafts.map((d) => d.distinctSupport)),
		starvation: mean(drafts.map((d) => d.starvation)),
		distinctStarvation: mean(drafts.map((d) => d.distinctStarvation)),
		tv: mean(drafts.map((d) => d.tv)),
		topRatio: mean(drafts.map((d) => d.topRatio)),
		commit: mean(drafts.map((d) => d.commit)),
		dominantRel: mean(drafts.map((d) => d.dominantRel)),
		churn: pairs ? churn / pairs : 0,
		js: pairs ? js / pairs : 0
	};
}

function main() {
	const dbPath = process.argv[2];
	const seeds = Number(process.argv[3] ?? DEFAULT_SEEDS);
	if (!dbPath) {
		console.error('usage: node scripts/archetype-collation.mjs <local D1 sqlite> [seeds]');
		process.exit(1);
	}
	const levelName = process.env.LEVEL ?? 'standard';
	const level = LEVELS[levelName] ? { ...LEVELS[levelName] } : null;
	if (!level) {
		console.error(`LEVEL must be one of ${Object.keys(LEVELS).join(', ')}`);
		process.exit(1);
	}
	if (M_OVERRIDE != null) {
		if (!Number.isFinite(M_OVERRIDE) || M_OVERRIDE <= 0) {
			console.error('M must be a positive number');
			process.exit(1);
		}
		level.m = M_OVERRIDE;
	}
	if (K_FACTOR != null) {
		if (!Number.isFinite(K_FACTOR) || K_FACTOR <= 0) {
			console.error('K_FACTOR must be a positive number');
			process.exit(1);
		}
		level.kFactor = K_FACTOR;
	}
	const db = new DatabaseSync(dbPath, { readOnly: true });

	console.log(`# Archetype collation prototype (${levelName}, ${seeds} seeds)`);
	console.log('');
	console.log(
		`Level: f=${level.f}, m=${level.m}, sigma=${level.sigma}, kFactor=${level.kFactor}. ` +
			'`support`/`distinct support` are asserted guarantees; `starvation`/`distinct starvation` are realized under-support rates relative to the cube (0% here); `TV`/`top ratio` are ' +
			'cube fidelity; `commit` is the share of featured archetypes with at least ' +
			`min(copies, ${COMMIT_MIN}) cards; \`churn\` is 1 - mean Jaccard of featured sets; \`JS\` is mixture distance.`
	);
	console.log('');
	console.log(
		'| cube | P | option | tagged | K | support | distinct support | starvation | distinct starve | TV | top ratio | commit | churn | dom rel | JS |'
	);
	console.log('|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');

	for (const [name, file] of CUBES) {
		const prep = loadCube(file, db);
		console.log(
			`\n<!-- ${name}: ${prep.eligible.length} eligible, ${prep.tagged} tagged copies, ` +
				`A_eff=${prep.effective.toFixed(1)} -->`
		);
		for (const P of POOL_SIZES) {
			if (prep.total < P) {
				console.log(`<!-- ${name}: only ${prep.total} cards, skipping P=${P} -->`);
				continue;
			}
			for (const option of ['option1', 'option2']) {
				const r = runOption(prep, P, option, level, seeds);
				console.log(
					`| ${name} | ${P} | ${option} | ${pct(r.taggedPct)} | ${r.K.toFixed(1)} | ` +
						`${pct(r.support)} | ${pct(r.distinctSupport)} | ${pct(r.starvation)} | ` +
						`${pct(r.distinctStarvation)} | ${r.tv.toFixed(3)} | ${r.topRatio.toFixed(3)} | ` +
						`${pct(r.commit)} | ${r.churn.toFixed(3)} | ${pct(r.dominantRel)} | ${r.js.toFixed(3)} |`
				);
			}
		}
	}
	db.close();
}

main();
