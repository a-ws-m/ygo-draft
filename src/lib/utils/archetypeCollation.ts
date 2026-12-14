/**
 * Archetype-aware pool collation (Option 1 of the archetype collation prototype).
 *
 * Feature a supported subset of archetypes: every featured archetype gets at
 * least `min(copies, m)` copies and `min(distinct, 3)` distinct cards, sampled
 * distinct-first; above those floors the pool follows the cube's own archetype
 * shares. Filler (no archetype, or an archetype with a single card) fills the
 * remainder. Pure module: no Svelte, no DB, injectable RNG.
 */

export type ArchetypeCollationLevel = 'light' | 'standard' | 'heavy';

export interface ArchetypeCollationPreset {
	/** Budget share of the pool size. */
	f: number;
	/** Support floor: minimum copies per featured archetype. */
	m: number;
	/** Depth: `K = floor(B / (m * kFactor))`. */
	kFactor: number;
	/** Jitter on the featured-set weights. */
	sigma: number;
}

export const ARCHETYPE_COLLATION_LEVELS: Record<ArchetypeCollationLevel, ArchetypeCollationPreset> =
	{
		light: { f: 0.5, m: 3, kFactor: 2, sigma: 0.4 },
		standard: { f: 0.65, m: 5, kFactor: 2.25, sigma: 0.6 },
		heavy: { f: 0.8, m: 6, kFactor: 2.25, sigma: 0.9 }
	};

export const DEFAULT_ARCHETYPE_COLLATION_LEVEL: ArchetypeCollationLevel = 'standard';

/** `None`/`null`/empty archetype means the card is filler. */
function normalizeArchetype(raw: unknown): string | null {
	if (raw == null) return null;
	const value = String(raw).trim();
	if (!value) return null;
	const lower = value.toLowerCase();
	return lower === 'none' || lower === 'null' ? null : value;
}

/** One expanded cube copy; `index` refers back to the caller's input array. */
interface CopyRef {
	id: number | undefined;
	archetype: string | null;
}

interface ArchetypeGroup {
	archetype: string;
	copies: number;
	ids: Set<number | undefined>;
	entries: number[];
	byCard: Map<number | undefined, number[]>;
}

interface CollationPrep {
	eligible: ArchetypeGroup[];
	filler: number[];
	tagged: number;
	effective: number;
}

/** Group expanded copies; archetypes with fewer than 2 distinct cards are filler. */
function prepare(copies: CopyRef[]): CollationPrep {
	const byArchetype = new Map<string, ArchetypeGroup>();
	const filler: number[] = [];

	copies.forEach((copy, index) => {
		if (!copy.archetype) {
			filler.push(index);
			return;
		}
		let group = byArchetype.get(copy.archetype);
		if (!group) {
			group = {
				archetype: copy.archetype,
				copies: 0,
				ids: new Set(),
				entries: [],
				byCard: new Map()
			};
			byArchetype.set(copy.archetype, group);
		}
		group.copies++;
		group.ids.add(copy.id);
		group.entries.push(index);
		const perCard = group.byCard.get(copy.id);
		if (perCard) perCard.push(index);
		else group.byCard.set(copy.id, [index]);
	});

	const eligible: ArchetypeGroup[] = [];
	for (const group of byArchetype.values()) {
		if (group.ids.size >= 2) eligible.push(group);
		else filler.push(...group.entries);
	}
	eligible.sort((a, b) => b.copies - a.copies || a.archetype.localeCompare(b.archetype));

	const tagged = eligible.reduce((sum, group) => sum + group.copies, 0);
	const effective =
		tagged > 0 ? 1 / eligible.reduce((sum, group) => sum + (group.copies / tagged) ** 2, 0) : 0;

	return { eligible, filler, tagged, effective };
}

function budgetFor(
	prep: CollationPrep,
	poolSize: number,
	preset: ArchetypeCollationPreset
): number {
	return Math.min(Math.floor(preset.f * poolSize), prep.tagged);
}

/**
 * Featured archetype count: the depth formula, unless the budget covers the
 * whole cube or a sparse cube's floors already fit.
 */
function featuredCount(
	prep: CollationPrep,
	poolSize: number,
	preset: ArchetypeCollationPreset
): number {
	const budget = budgetFor(prep, poolSize, preset);
	if (budget < preset.m) return 0;
	const floorsFit =
		prep.eligible.reduce((sum, group) => sum + Math.min(group.copies, preset.m), 0) <= budget;
	if (budget >= prep.tagged || (prep.effective < 6 && floorsFit)) return prep.eligible.length;
	return Math.min(prep.eligible.length, Math.floor(budget / (preset.m * preset.kFactor)));
}

function shuffle<T>(items: T[], rng: () => number): T[] {
	for (let i = items.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[items[i], items[j]] = [items[j], items[i]];
	}
	return items;
}

/** Distinct-first: round-robin over the archetype's distinct cards in random order. */
function takeDistinctFirst(group: ArchetypeGroup, n: number, rng: () => number): number[] {
	const ids = shuffle([...group.byCard.keys()], rng);
	const out: number[] = [];
	let round = 0;
	while (out.length < n) {
		let added = false;
		for (const id of ids) {
			const perCard = group.byCard.get(id) as number[];
			if (round < perCard.length) {
				out.push(perCard[round]);
				added = true;
				if (out.length === n) break;
			}
		}
		if (!added) break;
		round++;
	}
	return out;
}

/** Per-featured-archetype copy counts: floors, then shares proportional to copies. */
function allocate(
	eligible: ArchetypeGroup[],
	selected: number[],
	weights: number[],
	budget: number,
	m: number
): number[] {
	const counts = new Array<number>(eligible.length).fill(0);
	if (selected.length === 0) return counts;
	const selectedWeight = selected.reduce((sum, i) => sum + weights[i], 0);
	if (selectedWeight === 0) return counts;

	for (const i of selected) {
		const floor = Math.min(eligible[i].copies, m);
		const share = weights[i] / selectedWeight;
		counts[i] = Math.min(eligible[i].copies, Math.max(floor, Math.floor(share * budget)));
	}

	let allocated = counts.reduce((sum, n) => sum + n, 0);
	while (allocated > budget) {
		let victim = -1;
		for (const i of selected) {
			const floor = Math.min(eligible[i].copies, m);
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

/**
 * Selects an archetype-aware pool of `poolSize` copies from the expanded cube.
 * Uses only `poolSize`/`level`/`rng`, so a seeded `rng` is reproducible.
 */
export function selectArchetypePool<T extends { card_id: number; apiData?: any }>(
	cards: T[],
	poolSize: number,
	level: ArchetypeCollationLevel,
	rng: () => number = Math.random
): T[] {
	if (poolSize <= 0) return [];
	const preset =
		ARCHETYPE_COLLATION_LEVELS[level] ??
		ARCHETYPE_COLLATION_LEVELS[DEFAULT_ARCHETYPE_COLLATION_LEVEL];
	const prep = prepare(
		cards.map((card) => ({
			id: card.card_id,
			archetype: normalizeArchetype(card.apiData?.archetype)
		}))
	);
	const budget = budgetFor(prep, poolSize, preset);
	const K = featuredCount(prep, poolSize, preset);

	const pool: number[] = [];
	const selected: number[] = [];

	if (K > 0) {
		const weights = prep.eligible.map(
			(group) => group.copies * Math.exp(preset.sigma * (rng() - rng()))
		);
		const coreSize = Math.max(1, Math.floor(K / 3));
		const core = prep.eligible.slice(0, coreSize).map((_, i) => i);
		const coreSet = new Set(core);
		const rest = prep.eligible
			.map((_, i) => i)
			.filter((i) => !coreSet.has(i))
			.map((i) => ({ i, key: rng() ** (1 / weights[i]) }))
			.sort((a, b) => b.key - a.key);
		selected.push(...core, ...rest.slice(0, Math.max(0, K - coreSize)).map((x) => x.i));

		// Capacity top-up: a small selected set may not absorb the budget.
		const selectedSet = new Set(selected);
		const capacity = () => selected.reduce((sum, i) => sum + prep.eligible[i].copies, 0);
		if (capacity() < budget) {
			const extra = prep.eligible
				.map((_, i) => i)
				.filter((i) => !selectedSet.has(i))
				.sort((a, b) => weights[b] - weights[a]);
			for (const i of extra) {
				selected.push(i);
				selectedSet.add(i);
				if (capacity() >= budget) break;
			}
		}

		const counts = allocate(prep.eligible, selected, weights, budget, preset.m);
		for (const i of selected) {
			if (counts[i] <= 0) continue;
			pool.push(...takeDistinctFirst(prep.eligible[i], counts[i], rng));
		}
	}

	// Fill: filler first, then copies of featured archetypes beyond their quota,
	// then entries of unselected eligible archetypes. Never throws.
	const used = new Set(pool);
	const fillFrom = (candidates: number[]) => {
		if (pool.length >= poolSize) return;
		for (const candidate of shuffle(
			candidates.filter((entry) => !used.has(entry)),
			rng
		)) {
			if (pool.length >= poolSize) break;
			pool.push(candidate);
			used.add(candidate);
		}
	};
	fillFrom(prep.filler);
	const selectedSet = new Set(selected);
	fillFrom(selected.flatMap((i) => prep.eligible[i].entries));
	fillFrom(prep.eligible.filter((_, i) => !selectedSet.has(i)).flatMap((group) => group.entries));

	shuffle(pool, rng);
	return pool.slice(0, poolSize).map((i) => cards[i]);
}

/**
 * Advisory status for the setup form's sparse-archetype warning: `saturated`
 * when the cube cannot fill the level's budget, `allFeatured` when the level
 * features every eligible archetype. `rows` are unexpanded cube rows with
 * `quantity`; distinct cards use `id ?? card_id`.
 */
export function archetypeCollationStatus(
	rows: { id?: number; card_id?: number; quantity?: number; apiData?: any }[],
	poolSize: number,
	level: ArchetypeCollationLevel
): {
	eligibleCopies: number;
	eligibleArchetypes: number;
	budget: number;
	K: number;
	saturated: boolean;
	allFeatured: boolean;
} {
	const preset =
		ARCHETYPE_COLLATION_LEVELS[level] ??
		ARCHETYPE_COLLATION_LEVELS[DEFAULT_ARCHETYPE_COLLATION_LEVEL];
	const copies: CopyRef[] = [];
	for (const row of rows) {
		const quantity = Math.max(0, Math.floor(row.quantity ?? 1));
		for (let copy = 0; copy < quantity; copy++) {
			copies.push({
				id: row.id ?? row.card_id,
				archetype: normalizeArchetype(row.apiData?.archetype)
			});
		}
	}
	const prep = prepare(copies);
	const K = featuredCount(prep, poolSize, preset);
	return {
		eligibleCopies: prep.tagged,
		eligibleArchetypes: prep.eligible.length,
		budget: budgetFor(prep, poolSize, preset),
		K,
		saturated: Math.floor(preset.f * poolSize) >= prep.tagged,
		allFeatured: K >= prep.eligible.length
	};
}
