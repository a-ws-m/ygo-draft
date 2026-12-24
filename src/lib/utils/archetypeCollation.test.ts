import { describe, expect, it } from 'vitest';
import {
	ARCHETYPE_COLLATION_LEVELS,
	archetypeCollationStatus,
	DEFAULT_ARCHETYPE_COLLATION_LEVEL,
	selectArchetypePool,
	type ArchetypeCollationLevel
} from './archetypeCollation.ts';

/** Deterministic seeded RNG for the collation tests. */
function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

type CollationCard = { card_id: number; apiData: { archetype?: string; type?: string } };

let nextId = 1;

/** `copies` expanded copies of `name`, spread over `distinct` different card ids. */
function arch(name: string, copies: number, distinct: number): CollationCard[] {
	const out: CollationCard[] = [];
	for (let i = 0; i < distinct; i++) {
		const id = nextId++;
		const perCard = Math.floor(copies / distinct) + (i < copies % distinct ? 1 : 0);
		for (let copy = 0; copy < perCard; copy++) {
			out.push({ card_id: id, apiData: { archetype: name } });
		}
	}
	return out;
}

/** `n` distinct cards with no archetype. */
function filler(n: number): CollationCard[] {
	return Array.from({ length: n }, () => ({ card_id: nextId++, apiData: {} }));
}

/** Cube rows for `archetypeCollationStatus` (unexpanded, one row per card). */
function rows(cube: CollationCard[]) {
	return cube.map((c) => ({ id: c.card_id, quantity: 1, apiData: c.apiData }));
}

/** 31 eligible archetypes over 117 tagged copies: the GOAT saturation shape. */
function goatCube(fillerCount = 400): CollationCard[] {
	return [
		...Array.from({ length: 24 }, (_, i) => arch(`goat-${i}`, 4, 2)).flat(),
		...Array.from({ length: 7 }, (_, i) => arch(`sparse-${i}`, 3, 2)).flat(),
		...filler(fillerCount)
	];
}

/** Twelve archetypes of 12 copies over 4 distinct cards, plus plenty of filler. */
function broadCube(): CollationCard[] {
	return [...Array.from({ length: 12 }, (_, i) => arch(`a${i}`, 12, 4)).flat(), ...filler(600)];
}

/**
 * Support floors for every eligible archetype present in the pool: at least
 * `min(cube copies, m)` copies and `min(cube distinct, 3)` distinct cards, and
 * never a singleton. This is the starvation-0 check for a featured subset.
 */
function expectSupport(
	cube: CollationCard[],
	pool: CollationCard[],
	level: ArchetypeCollationLevel
) {
	const m = ARCHETYPE_COLLATION_LEVELS[level].m;
	const groupBy = (cards: CollationCard[]) => {
		const map = new Map<string, CollationCard[]>();
		for (const card of cards) {
			const name = card.apiData.archetype;
			if (!name) continue;
			map.set(name, [...(map.get(name) ?? []), card]);
		}
		return map;
	};
	const inCube = groupBy(cube);
	const inPool = groupBy(pool);

	for (const [name, cubeCards] of inCube) {
		const cubeDistinct = new Set(cubeCards.map((c) => c.card_id)).size;
		if (cubeDistinct < 2) continue; // one-card archetypes are filler
		const poolCards = inPool.get(name) ?? [];
		if (poolCards.length === 0) continue;
		expect(poolCards.length, `${name} copies`).toBeGreaterThanOrEqual(
			Math.min(cubeCards.length, m)
		);
		expect(
			new Set(poolCards.map((c) => c.card_id)).size,
			`${name} distinct cards`
		).toBeGreaterThanOrEqual(Math.min(cubeDistinct, 3));
		expect(poolCards.length, `${name} is not a singleton`).not.toBe(1);
	}
}

describe('archetype collation presets', () => {
	it('exposes the tuned light/standard/heavy presets, Standard by default', () => {
		expect(ARCHETYPE_COLLATION_LEVELS.light).toMatchObject({ m: 3, kFactor: 2 });
		expect(ARCHETYPE_COLLATION_LEVELS.standard).toMatchObject({ m: 5, kFactor: 2.25 });
		expect(ARCHETYPE_COLLATION_LEVELS.heavy).toMatchObject({ m: 6, kFactor: 2.25 });
		expect(DEFAULT_ARCHETYPE_COLLATION_LEVEL).toBe('standard');
	});

	it('scales the budget with cube composition at the 2-player P=120/140 sizes', () => {
		const cube = goatCube();
		const status120 = archetypeCollationStatus(rows(cube), 120, 'standard');
		const status140 = archetypeCollationStatus(rows(cube), 140, 'standard');
		expect(status120.eligibleArchetypes).toBe(31);
		expect(status120.eligibleCopies).toBe(117);
		expect(status120.budget).toBe(27);
		expect(status120.K).toBe(2);
		expect(status140.budget).toBe(32);
		expect(status140.K).toBe(2);
		expect(status120.allFeatured).toBe(false);
		expect(status140.allFeatured).toBe(false);
		expect(status120.saturated).toBe(false);
		expect(status140.saturated).toBe(false);
	});

	it('flags saturation when the entire cube is drafted', () => {
		const cube = goatCube();
		for (const poolSize of [517]) {
			const status = archetypeCollationStatus(rows(cube), poolSize, 'standard');
			expect(status.saturated, `saturated at ${poolSize}`).toBe(true);
			expect(status.allFeatured, `allFeatured at ${poolSize}`).toBe(true);
			expect(status.K).toBe(31);
			expect(status.eligibleArchetypes).toBe(31);
		}
	});
});

describe('selectArchetypePool', () => {
	it('returns exactly poolSize cards with support floors at every size', () => {
		const cube = broadCube();
		for (const poolSize of [24, 60, 120, 140, 180, 240, 360, 480]) {
			for (const level of ['light', 'standard', 'heavy'] as const) {
				const pool = selectArchetypePool(cube, poolSize, level, mulberry32(poolSize));
				expect(pool, `${level} P=${poolSize}`).toHaveLength(poolSize);
				expectSupport(cube, pool, level);
			}
		}
	});

	it('is deterministic for a seeded RNG', () => {
		const cube = broadCube();
		const run = () =>
			selectArchetypePool(cube, 40, 'standard', mulberry32(42)).map((c) => c.card_id);
		expect(run()).toEqual(run());
	});

	it('excludes one-card archetypes from eligibility (they are filler)', () => {
		const cube = [...arch('solo', 1, 1), ...arch('pair', 6, 2), ...filler(20)];
		const status = archetypeCollationStatus(rows(cube), 10, 'standard');
		expect(status.eligibleArchetypes).toBe(1);
		expect(status.eligibleCopies).toBe(6);
	});

	it('handles an all-one-archetype cube without throwing', () => {
		const cube = arch('only', 30, 5);
		const pool = selectArchetypePool(cube, 10, 'standard', mulberry32(7));
		expect(pool).toHaveLength(10);
		expect(pool.every((c) => c.apiData.archetype === 'only')).toBe(true);
		expect(new Set(pool.map((c) => c.card_id)).size).toBeGreaterThanOrEqual(3);
	});

	it('handles an all-filler cube without throwing', () => {
		const cube = filler(20);
		const pool = selectArchetypePool(cube, 10, 'heavy', mulberry32(1));
		expect(pool).toHaveLength(10);
		expect(new Set(pool.map((c) => c.card_id)).size).toBe(10);
	});

	it('samples distinct cards before repeats', () => {
		const cube = [...arch('cluster', 9, 3), ...filler(7)];
		const pool = selectArchetypePool(cube, 8, 'standard', mulberry32(3));
		const cluster = pool.filter((c) => c.apiData.archetype === 'cluster');
		expect(cluster).toHaveLength(5);
		expect(new Set(cluster.map((c) => c.card_id)).size).toBe(3);
	});

	it('features fewer archetypes at Standard than Light on a deep cube', () => {
		const cube = broadCube();
		const light = archetypeCollationStatus(rows(cube), 180, 'light');
		const standard = archetypeCollationStatus(rows(cube), 180, 'standard');
		expect(light.K).toBe(5);
		expect(standard.K).toBe(3);
		expect(standard.K).toBeLessThan(light.K);
	});
});

describe('composition-preserving budgets', () => {
	it('preserves the eligible share across levels and two-player pool sizes', () => {
		for (const share of [20, 50, 70]) {
			const cube = [
				...Array.from({ length: share / 10 }, (_, i) => arch(`group-${i}`, 100, 20)).flat(),
				...filler(1000 - share * 10)
			];
			for (const size of [140, 150]) {
				for (const level of ['light', 'standard', 'heavy'] as const) {
					const pool = selectArchetypePool(cube, size, level, mulberry32(42));
					expect(pool).toHaveLength(size);
					expect(pool.filter((c) => c.apiData.archetype)).toHaveLength(
						Math.round((size * share) / 100)
					);
					expectSupport(cube, pool, level);
				}
			}
		}
	});
	it('chooses the nearest feasible supported allocation, with lower ties', () => {
		const cube = [...arch('a', 5, 3), ...arch('b', 5, 3), ...filler(10)];
		for (const [size, count] of [
			[4, 0],
			[6, 5],
			[14, 5],
			[16, 10]
		]) {
			const pool = selectArchetypePool(cube, size, 'standard', mulberry32(9));
			expect(pool).toHaveLength(size);
			expect(pool.filter((c) => c.apiData.archetype)).toHaveLength(count);
			expectSupport(cube, pool, 'standard');
		}
	});
	it('relaxes support only when a full pool is otherwise impossible', () => {
		const cube = arch('only', 10, 5);
		expect(selectArchetypePool(cube, 2, 'heavy', mulberry32(9))).toHaveLength(2);
	});
});

describe('featured archetype variety and depth', () => {
	it('features at least two groups without requiring the largest group in every pool', () => {
		const cube = [
			...arch('largest', 40, 20),
			...Array.from({ length: 10 }, (_, i) => arch(`other-${i}`, 20, 10)).flat(),
			...filler(660)
		];
		for (const level of ['light', 'standard', 'heavy'] as const) {
			let withoutLargest = 0;
			for (let seed = 0; seed < 100; seed++) {
				const pool = selectArchetypePool(cube, 75, level, mulberry32(seed));
				const tagged = pool.filter((c) => c.apiData.archetype);
				const groups = new Set(tagged.map((c) => c.apiData.archetype));
				expect(tagged).toHaveLength(20);
				expect(groups.size).toBeGreaterThanOrEqual(2);
				expectSupport(cube, pool, level);
				if (!groups.has('largest')) withoutLargest++;
			}
			expect(withoutLargest).toBeGreaterThan(0);
		}
	});
	it('prioritises sixth copies of supported groups over another group’s surplus', () => {
		const cube = [...arch('large', 100, 20), ...arch('small', 10, 5), ...filler(110)];
		for (let seed = 0; seed < 20; seed++) {
			const pool = selectArchetypePool(cube, 40, 'standard', mulberry32(seed));
			expect(pool.filter((c) => c.apiData.archetype === 'small').length).toBeGreaterThanOrEqual(6);
			expect(pool.filter((c) => c.apiData.archetype === 'large').length).toBeGreaterThanOrEqual(6);
			expect(pool.filter((c) => c.apiData.archetype)).toHaveLength(20);
		}
	});
	it('retains two groups at the nearest feasible budget when initial floors do not fit', () => {
		const cube = [
			...arch('large', 15, 10),
			...arch('pair-a', 3, 3),
			...arch('pair-b', 3, 3),
			...filler(21)
		];
		for (let seed = 0; seed < 100; seed++) {
			const pool = selectArchetypePool(cube, 12, 'heavy', mulberry32(seed));
			expect(pool.filter((c) => c.apiData.archetype)).toHaveLength(6);
			expect(
				new Set(pool.filter((c) => c.apiData.archetype).map((c) => c.apiData.archetype)).size
			).toBe(2);
		}
	});
});
