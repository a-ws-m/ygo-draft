#!/usr/bin/env python3
"""E2: planted complementary pair in a 4-seat Rochester draft with equal fillers.

Two complementary cards p1,p2 sit in two of the 180 slots; every other card is a
value-0 filler.  An interested seat takes a planted card whenever one is in the
pack it is handed (completer first, else lower slot index), so a card's fate is
deterministic: it is taken at the first tick of its round at which an interested
seat holds its pack.  Fillers are equal-valued, so no pack value heterogeneity
(the E1 confound) can enter; completion needs one interested seat to be handed
the pack twice (or both cards' packs), which is the pure complementarity channel.

Output: docs/galois/synergy/E2-planted-quad.csv
Usage:  python3 scripts/rochester-planted-quad.py [out.csv]
"""
from collections import defaultdict
from functools import cache
from itertools import combinations
import csv
import os
import sys
import time

SEATS, PACKS, K = 4, 4, 15
DEPTHS = (14, 13, 13)
# fairOffsets(4, 15, D) from src/lib/utils/rochester-order.ts, verified against
# node -e "import('./src/lib/utils/rochester-order.ts').then(m=>console.log(
#   JSON.stringify(m.fairOffsets(4,15,14)),JSON.stringify(m.fairOffsets(4,15,13))))"
EXACT = {
	14: (0, 1, 2, 3, 3, 2, 1, 0, 3, 2, 1, 0, 0, 1),
	13: (0, 1, 2, 3, 3, 1, 2, 0, 2, 3, 1, 0, 0),
}
# E7 precedence selections from scripts/rochester-precedence.py
PREC = {
	14: (0, 1, 2, 3, 3, 1, 0, 2, 3, 2, 1, 0, 2, 0),
	13: (0, 1, 3, 2, 2, 3, 1, 0, 0, 1, 3, 2, 2),
}
PREC_GAP = {
	14: (0, 1, 2, 3, 3, 1, 0, 2, 3, 2, 1, 0, 2, 0),
	13: (0, 1, 3, 2, 2, 0, 3, 1, 1, 2, 3, 0, 3),
}
PREC_TIER = {
	14: (0, 1, 3, 2, 2, 3, 1, 0, 2, 3, 1, 0, 0, 1),
	13: (0, 1, 3, 2, 3, 2, 1, 0, 2, 1, 3, 0, 0),
}
SCHEDULES = ['default', 'reflected', 'exact', 'cyclic', 'double-dip']
if os.environ.get('E7') == '1':
	SCHEDULES += ['prec', 'precGap', 'precTier']
KINDS = ('same_pack_adjacent', 'same_pack_far', 'same_round_diff_pack', 'diff_round', 'all')
SUBSET_MASKS = {
	1: [1 << s for s in range(SEATS)],
	2: [m for m in range(1 << SEATS) if bin(m).count('1') == 2],
	4: [(1 << SEATS) - 1],
}


def offsets(name, r):
	"""A round's per-pick offsets; pack = (seat + round + offset) % SEATS."""
	depth = DEPTHS[r]
	if name == 'default':
		return tuple(((4 - t % 4) % 4) if r % 2 else (t % 4) for t in range(depth))
	if name == 'reflected':
		return tuple((t % 4) if (t // 4) % 2 == 0 else 3 - (t % 4) for t in range(depth))
	if name == 'exact':
		return EXACT[depth]
	if name == 'cyclic':
		return tuple(t % 4 for t in range(depth))
	if name == 'double-dip':
		return tuple((t // 2) % 4 for t in range(depth))
	if name == 'prec':
		return PREC[depth]
	if name == 'precGap':
		return PREC_GAP[depth]
	if name == 'precTier':
		return PREC_TIER[depth]
	raise ValueError(name)


SCHED = {name: [offsets(name, r) for r in range(len(DEPTHS))] for name in SCHEDULES}


@cache
def access(name, r, p, mask):
	"""(tick, seat) for every tick where a seat in `mask` is handed pack p of round r."""
	return tuple(
		(t, s) for t, off in enumerate(SCHED[name][r])
		if mask >> (s := (p - r - off) % SEATS) & 1
	)


def outcome(name, cards, mask):
	"""One of completed|split|wasted for one placement and one interested-seat set."""
	(r0, p0, _), (r1, p1, _) = cards
	if (r0, p0) == (r1, p1):
		hits = access(name, r0, p0, mask)
		# first interested tick takes the lower slot, the second the remaining card
		if len(hits) < 2:
			return 'wasted'
		return 'completed' if hits[0][1] == hits[1][1] else 'split'
	takers = []
	for r, p, _ in cards:
		hits = access(name, r, p, mask)
		takers.append(hits[0][1] if hits else None)
	if None in takers:
		return 'wasted'
	return 'completed' if takers[0] == takers[1] else 'split'


def build_pairs():
	pairs = []
	for a, b in combinations(range(180), 2):
		ra, pa, posa = a // 60, a % 60 // 15, a % 15
		rb, pb, posb = b // 60, b % 60 // 15, b % 15
		if ra != rb:
			kind = 'diff_round'
		elif pa != pb:
			kind = 'same_round_diff_pack'
		else:
			kind = 'same_pack_adjacent' if posb - posa == 1 else 'same_pack_far'
		pairs.append((((ra, pa, posa), (rb, pb, posb)), kind))
	return pairs


def main():
	out_path = sys.argv[1] if len(sys.argv) > 1 else 'docs/galois/synergy/E2-planted-quad.csv'
	start = time.perf_counter()
	pairs = build_pairs()
	# row = cases, completed, split, wasted, none, min_completion_sum, max_completion_sum
	acc = defaultdict(lambda: [0, 0, 0, 0, 0, 0.0, 0.0])
	column = {'completed': 1, 'split': 2, 'wasted': 3}
	for name in SCHEDULES:
		for cards, kind in pairs:
			for k, masks in SUBSET_MASKS.items():
				for mask in masks:
					o = outcome(name, cards, mask)
					done = o == 'completed'
					# min_completion = every interested seat holds both; only possible at k=1
					min_done = 1.0 if done and k == 1 else 0.0
					for key in ((name, k, kind), (name, k, 'all')):
						row = acc[key]
						row[0] += 1
						row[column[o]] += 1
						row[5] += min_done
						row[6] += 1.0 if done else 0.0

	with open(out_path, 'w', newline='') as f:
		w = csv.writer(f)
		w.writerow(['schedule', 'interested', 'kinds', 'cases', 'completed', 'split', 'wasted', 'none',
		            'min_completion_mean', 'max_completion'])
		for name in SCHEDULES:
			for k in (1, 2, 4):
				for kind in KINDS:
					cases, comp, split, wasted, none, mins, maxs = acc[(name, k, kind)]
					w.writerow([name, k, kind, cases, comp, split, wasted, none,
					            f'{mins / cases:.4f}', f'{maxs / cases:.4f}'])
	elapsed = time.perf_counter() - start

	kind_cases = defaultdict(int)
	for _, kind in pairs:
		kind_cases[kind] += 1
	print(f'placements: {len(pairs)} pairs {dict(kind_cases)}')
	print(f'wall time: {elapsed:.1f}s -> {out_path}')

	# sanity 1: no interested seat -> nothing can complete or split
	counts = defaultdict(int)
	for name in SCHEDULES:
		for cards, _ in pairs:
			counts[outcome(name, cards, 0)] += 1
	bad = counts['completed'] + counts['split'] + counts['none']
	print(f"k=0 sanity: {dict(counts)}; non-wasted={bad} -> {'PASS' if bad == 0 else 'FAIL'}")

	# sanity 2: same-pack completion by schedule (double-dip should lead)
	print('same-pack completion rate:')
	for k in (1, 2, 4):
		rates = {name: acc[(name, k, 'same_pack_adjacent')][1] / acc[(name, k, 'same_pack_adjacent')][0]
		         for name in SCHEDULES}
		others = max(v for n, v in rates.items() if n != 'double-dip')
		print(f'  k={k}: ' + '  '.join(f'{n}={v:.4f}' for n, v in rates.items())
		      + f"  double-dip highest={'yes' if rates['double-dip'] > others else 'NO'}")

	# same_pack_adjacent vs same_pack_far: position inside a pack has no behavioural channel
	same = all(
		acc[(name, k, 'same_pack_adjacent')][i] * acc[(name, k, 'same_pack_far')][0]
		== acc[(name, k, 'same_pack_far')][i] * acc[(name, k, 'same_pack_adjacent')][0]
		for name in SCHEDULES for k in (1, 2, 4) for i in range(1, 4)
	)
	print(f'adjacent == far rates (position within pack is inert): {"PASS" if same else "FAIL"}')

	# headline: interested=all, all placements
	print('all placements:')
	for name in SCHEDULES:
		for k in (1, 2, 4):
			cases, comp, split, wasted, _, mins, maxs = acc[(name, k, 'all')]
			print(f'  {name:<11} k={k}: completed={comp / cases:.4f} split={split / cases:.4f}'
			      f' wasted={wasted / cases:.4f} min_completion={mins / cases:.4f}')


if __name__ == '__main__':
	main()
