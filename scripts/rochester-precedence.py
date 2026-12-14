#!/usr/bin/env python3
"""E7: enumerate every Latin-block (carryover/Williams-style) offset schedule.

A round of depth D is a list of per-pick offsets; picks are grouped into aligned
blocks of 4.  Every full block must be a permutation of 0..3 (each pack handed to
each seat once per block) and the trailing partial block has distinct offsets.
For D=14 that is (4!)^3 * 4*3 = 165888 schedules, for D=13 (4!)^3 * 4*3*2 = 55296.

Metrics per schedule (a round of one depth):
  linear gap   max-min over seats of sum(15-t) over that seat's picks
  squared gap  same with (15-t)^2
  l2           max over seat pairs of sum_pack (W[p][i]-W[p][j])^2, W[s][p] the
               seat's linear loading on pack p (the E1 diagnostic)
  full         lag-1 precedence imbalance: for every tick pair (t,t+1), including
               block boundaries, pack p goes from seat i to seat j with
               (j-i)%4 == (off[t+1]-off[t])%4.  Count those transitions per
               ordered seat pair, take max-min over the 12 off-diagonal cells.
  within       same count restricted to transitions inside a block,
               i.e. (t+1)%4 != 0.
  dips         lag-1 double-dips: ticks with off[t+1]==off[t].

Selection (lexicographic, tie-broken by the offset tuple itself):
  precGap  (lin, l2, full, within, sq, dips)  -- gap-optimal, then precedence
  prec     (full, within, lin, sq, l2, dips)  -- precedence-optimal
  precTier inside the shipped (lin, sq, l2) tier of `exact`: (full, within, dips)

Output: docs/galois/synergy/E7-schedules.json
Usage:  python3 scripts/rochester-precedence.py [out.json]
"""
from itertools import permutations, product
import json
import re
import sys
import time

DEPTHS = (14, 13, 13)
NAMES = ('prec', 'precGap', 'precTier', 'exact', 'default', 'reflected', 'cyclic')
# shipped table, hardcoded as in scripts/rochester-planted-quad.py
EXACT = {
	14: (0, 1, 2, 3, 3, 2, 1, 0, 3, 2, 1, 0, 0, 1),
	13: (0, 1, 2, 3, 3, 1, 2, 0, 2, 3, 1, 0, 0),
}
# E7 picks, asserted below against the enumeration
EXPECTED = {
	'precGap': {14: (0, 1, 2, 3, 3, 1, 0, 2, 3, 2, 1, 0, 2, 0),
	            13: (0, 1, 3, 2, 2, 0, 3, 1, 1, 2, 3, 0, 3)},
	'prec': {14: (0, 1, 2, 3, 3, 1, 0, 2, 3, 2, 1, 0, 2, 0),
	         13: (0, 1, 3, 2, 2, 3, 1, 0, 0, 1, 3, 2, 2)},
	'precTier': {14: (0, 1, 3, 2, 2, 3, 1, 0, 2, 3, 1, 0, 0, 1),
	             13: (0, 1, 3, 2, 3, 2, 1, 0, 2, 1, 3, 0, 0)},
}


def metrics(offs):
	"""The six schedule metrics for one round's offset list."""
	d = len(offs)
	w = [15 - t for t in range(d)]
	lin = [sum(w[t] for t in range(d) if offs[t] == s) for s in range(4)]
	sq = [sum(w[t] ** 2 for t in range(d) if offs[t] == s) for s in range(4)]
	load = [[sum(w[t] for t in range(d) if (s + offs[t]) % 4 == p) for p in range(4)]
	        for s in range(4)]
	l2 = max(sum((load[i][p] - load[j][p]) ** 2 for p in range(4))
	         for i in range(4) for j in range(i + 1, 4))
	full = [[0] * 4 for _ in range(4)]
	within = [[0] * 4 for _ in range(4)]
	for t in range(d - 1):
		shift = (offs[t + 1] - offs[t]) % 4
		for i in range(4):
			full[i][(i + shift) % 4] += 1
			if (t + 1) % 4:
				within[i][(i + shift) % 4] += 1

	def imbalance(cell):
		off = [cell[i][j] for i in range(4) for j in range(4) if i != j]
		return max(off) - min(off)

	return {
		'lin': max(lin) - min(lin),
		'sq': max(sq) - min(sq),
		'l2': l2,
		'full': imbalance(full),
		'within': imbalance(within),
		'dips': sum(1 for t in range(d - 1) if offs[t] == offs[t + 1]),
	}


def block_rule(offs):
	"""True when every aligned block of 4 is a permutation and the tail is distinct."""
	for b in range(0, len(offs), 4):
		block = offs[b:b + 4]
		if len(set(block)) != len(block):
			return False
	return True


def enumerate_schedules(d):
	"""Every Latin-block offset schedule of depth d: (metrics, offsets)."""
	full = d // 4
	perms = list(permutations(range(4)))
	out = []
	for blocks in product(perms, repeat=full):
		head = tuple(o for block in blocks for o in block)
		for tail in permutations(range(4), d - 4 * full):
			offs = head + tail
			out.append((metrics(offs), offs))
	return out


def main():
	out_path = sys.argv[1] if len(sys.argv) > 1 else 'docs/galois/synergy/E7-schedules.json'
	start = time.perf_counter()
	table = {}
	tier_ref = {}
	for name in ('exact', 'default', 'reflected', 'cyclic'):
		rounds = []
		for r in range(len(DEPTHS)):
			d = DEPTHS[r]
			if name == 'exact':
				offs = EXACT[d]
			elif name == 'default':
				offs = tuple(((4 - t % 4) % 4) if r % 2 else (t % 4) for t in range(d))
			elif name == 'reflected':
				offs = tuple((t % 4) if (t // 4) % 2 == 0 else 3 - (t % 4) for t in range(d))
			else:
				offs = tuple(t % 4 for t in range(d))
			assert block_rule(offs), (name, r, offs)
			rounds.append(offs)
		table[name] = rounds
	tier_ref = metrics(EXACT[14])

	picked = {}
	for d in (14, 13):
		pool = enumerate_schedules(d)
		orders = {
			'precGap': (lambda m: (m['lin'], m['l2'], m['full'], m['within'], m['sq'])),
			'prec': (lambda m: (m['full'], m['within'], m['lin'], m['sq'], m['l2'])),
		}
		for name, key in orders.items():
			best = min(pool, key=lambda row: (key(row[0]), row[1]))
			tied = sum(1 for row in pool if key(row[0]) == key(best[0]))
			picked.setdefault(name, {})[d] = best
			print(f'D={d} {name}: ties on primary metrics = {tied}')
		ref = metrics(EXACT[d])
		tier = [row for row in pool if (row[0]['lin'], row[0]['sq'], row[0]['l2'])
		        == (ref['lin'], ref['sq'], ref['l2'])]
		best = min(tier, key=lambda row: (row[0]['full'], row[0]['within'], row[0]['dips'], row[1]))
		tied = sum(1 for row in tier if (row[0]['full'], row[0]['within'], row[0]['dips'])
		           == (best[0]['full'], best[0]['within'], best[0]['dips']))
		picked.setdefault('precTier', {})[d] = best
		print(f'D={d} precTier: tier size = {len(tier)}, ties = {tied}')
		print(f'D={d} schedules enumerated = {len(pool)}')
	assert tier_ref['l2'] == 2

	print()
	print(f"{'schedule':<10} {'D':>2} {'lin':>4} {'sq':>4} {'l2':>4} {'full':>4} {'within':>6} {'dips':>4}")
	for name in NAMES:
		if name in picked:
			rounds = [picked[name][DEPTHS[r]][1] for r in range(len(DEPTHS))]
		else:
			rounds = table[name]
		seen = set()
		for r, offs in enumerate(rounds):
			d = DEPTHS[r]
			if (d, offs) in seen:
				continue
			seen.add((d, offs))
			m = metrics(offs)
			print(f"{name:<10} {d:>2} {m['lin']:>4} {m['sq']:>4} {m['l2']:>4} "
			      f"{m['full']:>4} {m['within']:>6} {m['dips']:>4}")
		if name in picked:
			assert rounds[0] == EXPECTED[name][14], (name, 14, rounds[0])
			assert rounds[1] == EXPECTED[name][13], (name, 13, rounds[1])
			assert rounds[2] == rounds[1]
	for name in EXPECTED:
		for d in (14, 13):
			assert picked[name][d][1] == EXPECTED[name][d], (name, d, picked[name][d][1])

	schedules = {}
	for name in NAMES:
		rounds = ([picked[name][DEPTHS[r]][1] for r in range(len(DEPTHS))]
		          if name in picked else table[name])
		schedules[name] = {
			'rounds': [list(offs) for offs in rounds],
			'metrics': [metrics(offs) for offs in rounds],
		}
	doc = {
		'depths': list(DEPTHS),
		'rule': 'aligned blocks of 4 are permutations of 0..3; tail distinct; '
		        'pack = (seat + round + offset) % 4',
		'selection': {
			'precGap': 'min (lin, l2, full, within, sq), then offsets',
			'prec': 'min (full, within, lin, sq, l2), then offsets',
			'precTier': 'inside the exact tier (lin, sq, l2) == exact: '
			            'min (full, within, dips), then offsets',
		},
		'schedules': schedules,
	}
	with open(out_path, 'w') as f:
		# keep number arrays on one line: the offsets are the readable part
		text = json.dumps(doc, indent=1)
		text = re.sub(r'\[\s+((?:-?\d+,?\s+)*\d+)\s+\]',
		              lambda m: '[' + ', '.join(m.group(1).replace(',', ' ').split()) + ']', text)
		f.write(text + '\n')
	print(f'\nwall time: {time.perf_counter() - start:.1f}s -> {out_path}')


if __name__ == '__main__':
	main()
