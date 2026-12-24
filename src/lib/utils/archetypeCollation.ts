/**
 * Archetype-aware pool collation (Option 1 of the archetype collation prototype).
 *
 * Feature a supported subset of archetypes: every featured archetype gets at
 * least `min(copies, m)` copies and `min(distinct, 3)` distinct cards, sampled
 * distinct-first; above those floors the pool follows the cube's own archetype
 * shares. The total eligible share follows the original cube; filler (no
 * archetype, or an archetype with a single distinct card) fills the remainder. Pure module: no Svelte, no DB, injectable RNG.
 */

export type ArchetypeCollationLevel = 'light' | 'standard' | 'heavy';

export interface ArchetypeCollationPreset {
	/** Support floor: minimum copies per featured archetype. */
	m: number;
	/** Depth: `K = floor(B / (m * kFactor))`. */
	kFactor: number;
	/** Jitter on the featured-set weights. */
	sigma: number;
}

export const ARCHETYPE_COLLATION_LEVELS: Record<ArchetypeCollationLevel, ArchetypeCollationPreset> =
	{
		light: { m: 3, kFactor: 2, sigma: 0.4 },
		standard: { m: 5, kFactor: 2.25, sigma: 0.6 },
		heavy: { m: 6, kFactor: 2.25, sigma: 0.9 }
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

function budgetFor(prep: CollationPrep, poolSize: number): number {
	const total = prep.tagged + prep.filler.length;
	return total ? Math.round((Math.min(poolSize, total) * prep.tagged) / total) : 0;
}

/** Reachable totals using zero or a supported interval per group. */
function feasibleAllocation(
	prep: CollationPrep,
	poolSize: number,
	target: number,
	order: number[],
	m: number
) {
	const max = Math.min(poolSize, prep.tagged);
	const min = Math.max(0, poolSize - prep.filler.length);
	for (let floor = m; floor >= 1; floor--) {
		// Bits 0, 1 and 2 represent totals using zero, one or at least two groups.
		const reachable = [new Uint8Array(max + 1)];
		reachable[0][0] = 1;
		for (const i of order) {
			const previous = reachable[reachable.length - 1];
			const next = previous.slice();
			const capacity = prep.eligible[i].copies;
			const low = Math.min(capacity, floor);
			let zero = 0;
			let positive = 0;
			for (let n = 0; n <= max; n++) {
				if (n >= low) {
					zero += Number(Boolean(previous[n - low] & 1));
					positive += Number(Boolean(previous[n - low] & 6));
				}
				if (n > capacity) {
					zero -= Number(Boolean(previous[n - capacity - 1] & 1));
					positive -= Number(Boolean(previous[n - capacity - 1] & 6));
				}
				if (zero > 0) next[n] |= 2;
				if (positive > 0) next[n] |= 4;
			}
			reachable.push(next);
		}
		const last = reachable[order.length];
		let budget = -1;
		for (let n = min; n <= max; n++) {
			if (last[n] && (budget < 0 || Math.abs(n - target) < Math.abs(budget - target))) budget = n;
		}
		if (budget < 0) continue;
		const selected: number[] = [];
		let remaining = budget;
		let state = last[budget] & 4 ? 4 : last[budget] & 2 ? 2 : 1;
		for (let j = order.length - 1; j >= 0; j--) {
			const i = order[j];
			const previous = reachable[j];
			if (previous[remaining] & state) continue;
			const capacity = prep.eligible[i].copies;
			for (let n = Math.min(capacity, remaining); n >= Math.min(capacity, floor); n--) {
				const possible = previous[remaining - n] & (state === 4 ? 6 : 1);
				if (!possible) continue;
				selected.push(i);
				remaining -= n;
				state = possible & 4 ? 4 : possible & 2 ? 2 : 1;
				break;
			}
		}

		return { budget, selected, floor };
	}
	throw new Error('Cannot allocate available pool cards');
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
	const budget = budgetFor(prep, poolSize);
	if (budget === 0) return 0;
	const floorsFit =
		prep.eligible.reduce((sum, group) => sum + Math.min(group.copies, preset.m), 0) <= budget;
	if (budget >= prep.tagged || (prep.effective < 6 && floorsFit)) return prep.eligible.length;
	const smallestFloors = prep.eligible
		.map((group) => Math.min(group.copies, preset.m))
		.sort((a, b) => a - b);
	const minimum =
		smallestFloors.length >= 2 && smallestFloors[0] + smallestFloors[1] <= budget ? 2 : 1;
	return Math.min(
		prep.eligible.length,
		Math.max(minimum, Math.floor(budget / (preset.m * preset.kFactor)))
	);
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
	poolSize = Math.min(poolSize, cards.length);
	const budget = budgetFor(prep, poolSize);
	const K = featuredCount(prep, poolSize, preset);

	const pool: number[] = [];
	const selected: number[] = [];

	if (K > 0) {
		const weights = prep.eligible.map(
			(group) => group.copies * Math.exp(preset.sigma * (rng() - rng()))
		);
		const order = prep.eligible
			.map((_, i) => ({ i, key: rng() ** (1 / weights[i]) }))
			.sort((a, b) => b.key - a.key)
			.map(({ i }) => i);
		selected.push(...order.slice(0, K));
		const capacity = () => selected.reduce((sum, i) => sum + prep.eligible[i].copies, 0);
		for (const i of order.slice(K)) {
			if (capacity() >= budget) break;
			selected.push(i);
		}

		const floors = selected.reduce(
			(sum, i) => sum + Math.min(prep.eligible[i].copies, preset.m),
			0
		);
		const allocation =
			floors <= budget && capacity() >= budget
				? { budget, selected, floor: preset.m }
				: feasibleAllocation(prep, poolSize, budget, order, preset.m);
		const counts = allocate(
			prep.eligible,
			allocation.selected,
			weights,
			allocation.budget,
			allocation.floor
		);
		if (level === 'standard' && allocation.floor === preset.m) {
			// Complete another six-copy, three-distinct group before retaining surplus.
			for (const i of order) {
				if (counts[i] !== 5 || prep.eligible[i].copies < 6 || prep.eligible[i].ids.size < 3)
					continue;
				let donor = -1;
				for (const j of order) {
					const minimum = prep.eligible[j].ids.size >= 3 ? 6 : 5;
					if (counts[j] <= minimum) continue;
					if (donor < 0 || counts[j] > counts[donor]) donor = j;
				}
				if (donor < 0) break;
				counts[donor]--;
				counts[i]++;
			}
		}

		for (const i of allocation.selected) {
			pool.push(...takeDistinctFirst(prep.eligible[i], counts[i], rng));
		}
	}
	pool.push(...shuffle(prep.filler, rng).slice(0, poolSize - pool.length));

	shuffle(pool, rng);
	return pool.slice(0, poolSize).map((i) => cards[i]);
}

/**
 * Advisory status for the setup form's sparse-archetype warning: `saturated`
 * when the target includes every eligible copy, `allFeatured` when the initial
 * featured count covers every eligible archetype. `rows` are unexpanded cube rows with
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
		budget: budgetFor(prep, poolSize),
		K,
		saturated: budgetFor(prep, poolSize) >= prep.tagged,
		allFeatured: K >= prep.eligible.length
	};
}
