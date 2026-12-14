"""Enumerate all placements of two distinct complementary cards among 24 slots.

Two seats, two rounds of two six-card packs, five picks per seat per round.
Fillers and components have equal standalone value. Seat A values the pair;
B either values it too or is indifferent. Break ties by original slot index.
"""
from collections import defaultdict
from itertools import combinations


def simulate(pair, orders, interested, look):
    held = [0, 0]
    for r, offsets in enumerate(orders):
        packs = [list(range(12*r+6*b, 12*r+6*b+6)) for b in range(2)]
        for t, offset in enumerate(offsets):
            for seat in range(2):
                pack = packs[(seat+offset) % 2]
                repeat = t+1 < len(offsets) and offsets[t+1] == offset
                def marginal(card):
                    if card not in pair or seat >= interested:
                        return 0
                    return int(held[seat] == 1 or
                               (look and repeat and all(c in pack for c in pair)))
                card = max(pack, key=marginal)
                pack.remove(card)
                held[seat] += card in pair
    return held


if __name__ == '__main__':
    print('schedule,interested,look,placement,cases,A_completed,B_completed,split,any_component_discarded')
    for name, order in [('default',[0,1,0,1,0]),('reflected',[0,1,1,0,0]),('exact',[0,1,0,1,1])]:
        orders = [order, order if name == 'default' else [1-x for x in order]]
        for interested in [1,2]:
            for look in [False,True]:
                totals = defaultdict(lambda: [0]*5)
                for a,b in combinations(range(24),2):
                    kind = 'same pack' if a//6==b//6 else 'same round' if a//12==b//12 else 'different rounds'
                    x,y = simulate((a,b), orders, interested, look)
                    for i,v in enumerate([1,x==2,y==2,x==y==1,x+y<2]):
                        totals[kind][i] += v
                for kind,counts in totals.items():
                    print(name,interested,int(look),kind,*counts,sep=',')
