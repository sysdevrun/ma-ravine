"""Watercourses that go on underground: which sections of BD TOPO flow.py follows below the ground (`underground` in site.json).

The terrain model only knows the surface. Where a ravine goes under a town, a road or a runway, the computed path leaves it
there and runs through the streets. BD TOPO (SHP edition) maps these passages: POS_SOL is negative, and the points of the line
go in the direction of the flow (SENS_ECOUL). Not all of them are natural drainage. Left out:
- anything but NATURES: penstocks, canals, aqueducts;
- a section joined to one of these, or longer than LONG_M: tunnels that carry water to another valley;
- an outlet more than RISE_M above the inlet on the ground: a mistake, or water under pressure;
- an inlet that no other section reaches;
- a section less than FORK_M below a fork with a branch at ground level: BD TOPO does not tell which branch takes the water, and the
  terrain does. (In La Réunion one of these took 4 km2 away from the Ravine des Cabris.)
flow.py then drops the sections that the water follows anyway.
"""
from collections import defaultdict
import numpy as np, shapefile

NATURES = ('Ecoulement naturel', 'Ravine', 'Conduit buse')
PRESSURE = ('Conduit forcé', 'Canal', 'Aqueduc')
LONG_M, RISE_M, FORK_M = 1000, 2, 400

def sections(topo, height):
    """(lines to follow, how many sections are left out for each reason). height(x, y): lowest ground around a point."""
    lines, records = [], []
    for q in shapefile.Reader(topo + '/HYDROGRAPHIE/TRONCON_HYDROGRAPHIQUE.shp', encoding='utf-8', encodingErrors='replace').iterShapeRecords():
        if q.shape.points: lines.append(np.array(q.shape.points)); records.append(q.record.as_dict())
    node = lambda p: (round(p[0]), round(p[1])); length = lambda i: float(np.hypot(*np.diff(lines[i], axis=0).T).sum())
    leaving, reaching = defaultdict(list), defaultdict(list)
    for i, c in enumerate(lines): leaving[node(c[0])].append(i); reaching[node(c[-1])].append(i)
    below = lambda i: int(records[i]['POS_SOL'] or 0) < 0
    def forked(i):
        todo = [(i, 0.0)]; seen = set()
        while todo:
            j, far = todo.pop()
            if far > FORK_M or j in seen: continue
            seen.add(j); n = node(lines[j][0])
            if any(k != j and not below(k) and records[k]['NATURE'] not in PRESSURE for k in leaving[n]): return True
            todo += [(k, far + length(k)) for k in reaching[n] if records[k]['NATURE'] not in PRESSURE]
        return False
    def refused(i):
        a, b = lines[i][0], lines[i][-1]; around = [k for n in (node(a), node(b)) for k in leaving[n] + reaching[n] if k != i]
        if records[i]['NATURE'] not in NATURES: return records[i]['NATURE']
        if records[i]['SENS_ECOUL'] != 'Sens direct': return 'direction not known'
        if length(i) > LONG_M: return 'long tunnel'
        if any(records[k]['NATURE'] in PRESSURE for k in around): return 'joined to a canal, an aqueduct or a penstock'
        if not any(k != i for k in leaving[node(a)] + reaching[node(a)]): return 'nothing flows in'
        if height(*b) > height(*a) + RISE_M: return 'goes up'
        return 'below a fork' if forked(i) else None
    kept, out = [], defaultdict(int)
    for i in range(len(lines)):
        if not below(i): continue
        why = refused(i)
        if why: out[why] += 1
        else: kept.append(lines[i])
    return kept, dict(out)
