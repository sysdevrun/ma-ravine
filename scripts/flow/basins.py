"""Drainage basins of a site: territories/<id>/basins/{bassins,sous-bassins}.pmtiles and table.json.

Usage: basins.py <territory> <work folder>   (after flow.py; needs tippecanoe, in $TIPPECANOE or in the PATH)

Everything comes from the published flow directions, so that a basin and the paths of its droplets always agree.
- A stream is a cell that at least `basins.minKm2` (site.json) drain through. A sub-basin is what drains to one reach of stream, between
  two confluences. A basin is what drains to one mouth of a stream, or to one low pond: all its sub-basins together.
- What is left drains to the coast through smaller mouths: contiguous slopes are put together (`cote`), and shown apart from the basins.
- Where the grid stops at a land border, a basin that touches it goes on abroad: only a part of it is known (`cut`).
- The outlines are simplified together (shared borders stay shared) and only drawn: areas are counted on the cells.
table.json: `bassins`: id -> [name, km2, kind (0 basin, 1 coastal slopes, 2 low pond), cut]; `sous`: id -> [basin, sub-basin it flows into (0: none), km2, km2
with all that is upstream, name, last cell (row * cols + col of the flow grid; -1: no reach), cut].
Large grids work on disk (work folder), to stay under 2 GB.
"""
import gzip, json, os, subprocess, sys, time
import numpy as np, numba as nb, rasterio, shapely
from pyproj import Transformer
from rasterio.features import shapes as trace
from scipy import ndimage

TERRITORY, WORK = sys.argv[1:3]
HOME = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../territories', TERRITORY); FLOW = HOME + '/flow'; OUT = HOME + '/basins'
with open(HOME + '/site.json') as f: SITE = json.load(f)
with open(FLOW + '/meta.json') as f: META = json.load(f)
CELL, COLS, B, NAMES = META['cell'], META['cols'], META['block'], META['names']
KM2 = (CELL / 1000) ** 2; LOW = round(SITE['basins']['minKm2'] / KM2)
MAX_DRAWN = 70_000_000  # cells: a larger grid is outlined from one cell in 2 x 2, or 3 x 3
TOUCH = 10  # cells along a land border from which a basin is said to go on abroad
SHORT = 10  # cells
COLORS = 6
SEA, POND, COAST = 15, 9, 8
DR = np.array([0,1,1,1,0,-1,-1,-1]); DC = np.array([1,1,0,-1,-1,-1,0,1])
T0 = time.time()
def log(*a): print(f'[{time.time()-T0:6.1f}s]', TERRITORY, *a, flush=True)
def disk(name, dtype, shape):
    os.makedirs(WORK, exist_ok=True); return np.memmap(f'{WORK}/{TERRITORY}-{name}.tmp', dtype, 'w+', shape=shape)

@nb.njit
def accumulate(d8, acc):
    R,C=d8.shape; ind=np.zeros((R,C),np.uint8); land=0
    for r in range(R):
        for c in range(C):
            d=d8[r,c]
            if d==15: continue
            acc[r,c]=1; land+=1
            if d<8: ind[r+DR[d],c+DC[d]]+=1
    for r0 in range(R):
        for c0 in range(C):
            if d8[r0,c0]==15 or ind[r0,c0]!=0: continue
            r=r0; c=c0
            while True:
                ind[r,c]=254; d=d8[r,c]
                if d>=8: break
                y=r+DR[d]; x=c+DC[d]; acc[y,x]+=acc[r,c]; ind[y,x]-=1
                if ind[y,x]!=0: break
                r=y; c=x
    return land

@nb.njit
def reaches(d8, acc, low, lab):
    """Numbers the stream cells (ponds left out) by reach. Returns the last cell of each."""
    R,C=d8.shape; n=0; ends=[0]
    def feeders(r,c):
        k=0
        for d in range(8):
            y=r-DR[d]; x=c-DC[d]
            if 0<=y<R and 0<=x<C and d8[y,x]==d and acc[y,x]>=low: k+=1
        return k
    for r0 in range(R):
        for c0 in range(C):
            if d8[r0,c0]>=9 or acc[r0,c0]<low or feeders(r0,c0)==1: continue
            n+=1; r=r0; c=c0; last=0
            while True:
                lab[r,c]=n; last=r*C+c; d=d8[r,c]
                if d>=8: break
                r+=DR[d]; c+=DC[d]
                if d8[r,c]>=9 or feeders(r,c)>1: break
            ends.append(last)
    return np.array(ends)

@nb.njit
def spread(d8, lab, other):
    """Each land cell takes the number of the first numbered cell downstream, `other` if there is none."""
    R,C=d8.shape; st=np.empty(1<<16,np.int64)
    for i0 in range(R*C):
        if d8[i0//C,i0%C]==15 or lab[i0//C,i0%C]: continue
        i=i0; n=0; l=other
        while True:
            if n==st.size: st=np.append(st,np.empty_like(st))
            st[n]=i; n+=1; r=i//C; c=i%C; d=d8[r,c]
            if d>=8: break
            r+=DR[d]; c+=DC[d]; i=r*C+c
            if lab[r,c]: l=lab[r,c]; break
        for k in range(n): lab[st[k]//C,st[k]%C]=l

@nb.njit
def slopes(lab, other, first):
    """Contiguous cells numbered `other` get a number of their own, from `first` on. Returns the next free number."""
    R,C=lab.shape; st=[0]
    for r0 in range(R):
        for c0 in range(C):
            if lab[r0,c0]!=other: continue
            st.append(r0*C+c0); lab[r0,c0]=first
            while len(st)>1:
                i=st.pop(); r=i//C; c=i%C
                for d in range(8):
                    y=r+DR[d]; x=c+DC[d]
                    if 0<=y<R and 0<=x<C and lab[y,x]==other: lab[y,x]=first; st.append(y*C+x)
            first+=1
    return first

@nb.njit
def count(d8, lab, n):
    """Cells of each number, and how many of them touch the edge of the grid's land without being on the coast."""
    R,C=lab.shape; cells=np.zeros(n,np.int64); edge=np.zeros(n,np.int64)
    for r in range(R):
        for c in range(C):
            l=lab[r,c]
            if not l: continue
            cells[l]+=1
            if d8[r,c]>=8: continue
            for d in range(8):
                y=r+DR[d]; x=c+DC[d]
                if y<0 or x<0 or y>=R or x>=C or d8[y,x]==15: edge[l]+=1; break
    return cells,edge

@nb.njit
def arrival(d8, lab, r, c):
    """Last cell of a droplet, and the first and last numbers it meets."""
    first=lab[r,c]
    while d8[r,c]<8: d=d8[r,c]; r+=DR[d]; c+=DC[d]
    return r,c,first,lab[r,c]

# ---- directions, streams, sub-basins
keys = [tuple(map(int, k.split('-'))) for k in META['blocks']]; a = np.array(keys); R0, C0 = a.min(0) * B; shape = tuple((a.max(0) - a.min(0) + 1) * B)
def blocks(planes):
    for (r, c), key in zip(keys, META['blocks']):
        with gzip.open(f'{FLOW}/{key}.bin') as f: b = np.frombuffer(f.read(planes * B * B), np.uint8).reshape(planes, B, B)
        yield np.s_[r * B - R0:(r + 1) * B - R0, c * B - C0:(c + 1) * B - C0], b
d8 = np.full(shape, SEA, np.uint8)
for s, b in blocks(1): d8[s] = b[0] & 15
acc = disk('acc', np.int32, shape); land = accumulate(d8, acc); lab = disk('lab', np.int32, shape); ends = reaches(d8, acc, LOW, lab); k = len(ends) - 1
R, C = shape; er, ec = np.divmod(ends, C); up = np.array([int(acc[r, c]) for r, c in zip(er, ec)]); up[0] = 0
pond = d8 == POND; ponds = 0
if pond.any():   # basins less than about 8 m apart (the dykes of a salt pond) are one pond
    comp, ponds = ndimage.label(ndimage.binary_dilation(pond, np.ones((3, 3)), iterations=2), np.ones((3, 3))); lab[pond] = comp[pond] + k; del comp
log('grid', shape, 'land km2', round(land * KM2, 2), 'reaches', k, 'ponds', ponds)
other = k + ponds + 1; spread(d8, lab, other); total = slopes(lab, other, other + 1); cells, edge = count(d8, lab, total); assert cells.sum() == land
into = np.zeros(total, np.int64)   # the reach or the pond that each reach flows into
for i in range(1, k + 1):
    d = d8[er[i], ec[i]]
    if d < 8: into[i] = lab[er[i] + DR[d], ec[i] + DC[d]]
root = np.arange(total)
while True:
    nxt = np.where(into[root] > 0, into[root], root)
    if (nxt == root).all(): break
    root = nxt
order = np.argsort(up[:k + 1], kind='stable'); whole = cells.copy(); cut = edge >= TOUCH if SITE['flow'].get('landBorder') else np.zeros(total, bool); cutup = cut.copy()
for i in order:   # a reach drains less than the one it flows into
    if i and 0 < into[i]: whole[into[i]] += whole[i]; cutup[into[i]] |= cutup[i]
assert (whole[1:k + 1] == up[1:]).all(), 'a sub-basin and all those upstream are not the basin of its last cell'
kind = np.zeros(total, int); kind[k + 1:k + ponds + 1] = 2; kind[other:] = 1; units = [int(u) for u in np.unique(root[cells > 0]) if u]
size = np.bincount(root, cells, total).astype(np.int64); cutb = np.bincount(root, cut, total) > 0
units.sort(key=lambda u: (kind[u] == 1, -size[u])); number = {u: i + 1 for i, u in enumerate(units)}; basin = np.array([number.get(int(u), 0) for u in root])
assert size[units].sum() == land; log('basins', sum(kind[u] == 0 for u in units), 'low ponds', sum(kind[u] == 2 for u in units), 'coastal slopes', sum(kind[u] == 1 for u in units), 'cut by a border', int(cutb[units].sum()))

# ---- names: the watercourse carried by the cell with most water. With places (coves, districts), the name of the mouth.
found = []
for s, b in blocks(3):
    w = (acc[s] >= LOW) | (b[0] & 15 == POND) | ((b[0] & 15 == COAST) & (acc[s] >= LOW)); w &= lab[s] <= k + ponds; w &= d8[s] != SEA; n = b[1].astype(np.uint16) | (b[2].astype(np.uint16) << 8); w &= n > 0
    if w.any(): found.append(np.stack([lab[s][w], acc[s][w], n[w], (d8[s][w] >= 8)], 1).astype(np.int64))
found = np.concatenate(found) if found else np.zeros((0, 4), np.int64); found = found[np.lexsort((found[:, 1], found[:, 0]))]
text = lambda n: NAMES[n].split('/')[0].strip(); own, main = {}, {}; places = META.get('places')
for l, w, n, end in found:
    if places and end: continue
    own[int(l)] = text(n) + (' (quartier)' if places and n > META.get('streams', 0) else '')
for l, w, n, end in found[np.argsort(found[:, 1], kind='stable')]:
    u = int(root[l])
    if places: main.update({u: text(n)} if end and (l == u) else {})
    elif w >= .5 * whole[u]: main.setdefault(u, {}).setdefault(text(n), []).append(int(w))
if not places:   # a name on a few cells is another watercourse met at the mouth: the droplets do not tell it either (src/flow.ts)
    for u, names in main.items():
        long = {n: w for n, w in names.items() if len(w) >= SHORT} or names; best = max(long, key=lambda n: max(long[n]))
        if best != max(names, key=lambda n: max(names[n])): log('name', best, 'rather than', max(names, key=lambda n: max(names[n])), {n: len(w) for n, w in names.items()})
        main[u] = best
assert not ponds or places

# ---- outlines
step = 1
while R * C / step ** 2 > MAX_DRAWN: step += 1
small = np.array(lab[step // 2::step, step // 2::step]); ground = small > 0; wide = CELL * step
tr = rasterio.Affine(wide, 0, META['x0'] + (C0 + step // 2 + .5) * CELL - wide / 2, 0, -wide, META['y0'] - (R0 + step // 2 + .5) * CELL + wide / 2)
rng = np.random.default_rng(5); probes = []   # droplets for the last check
while len(probes) < 20:
    r, c = int(rng.integers(R)), int(rng.integers(C))
    if d8[r, c] != SEA: probes.append((r, c, *arrival(d8, lab, r, c)))
del lab, acc
ids, geo = [], []
for s, v in trace(small, mask=ground, transform=tr, connectivity=4): ids.append(int(v)); geo.append(shapely.geometry.shape(s))
del small, ground; ids = np.array(ids); geo = np.array(geo, object); o = np.argsort(ids, kind='stable'); ids = ids[o]
# A vertex on every side of a cell, so that neighbours share them all.
geo = shapely.transform(shapely.segmentize(geo[o], wide * 1.0001), lambda c: np.round(c, 3)); ids, first = np.unique(ids, return_index=True)
geo = np.array([p[0] if len(p) == 1 else shapely.multipolygons(p) for p in np.split(geo, first[1:])], object)
geo = shapely.coverage_simplify(geo, wide * (2.5 if step == 1 else 1.5)); assert shapely.coverage_is_valid(geo)
# Left out of the drawing: slopes of a few cells, that the simplification empties.
some = ~shapely.is_empty(geo); lost = int((~some).sum()) + len(set(np.flatnonzero(cells)) - set(ids.tolist()) - {0}); ids, geo = ids[some], geo[some]; log('outlines', len(ids), 'too small to draw', lost, 'drawn 1 cell in', step, 'vertices', int(shapely.get_num_coordinates(geo).sum()))
T = Transformer.from_crs(SITE['flow']['epsg'], 4326, always_xy=True); grain = 1e-6 if CELL < 5 else 1e-5
lonlat = lambda g: shapely.set_precision(shapely.transform(g, lambda c: np.column_stack(T.transform(c[:, 0], c[:, 1]))), grain, mode='pointwise')

def sides(polygons, owners):
    """Sides shared by two polygons, with both owners."""
    L, O = [], []
    for p, o in zip(polygons, owners):
        for ring in shapely.get_rings(shapely.get_parts(p)): c = shapely.get_coordinates(ring); L.append(np.hstack([c[:-1], c[1:]])); O.append(np.full(len(c) - 1, o))
    L = np.vstack(L); O = np.concatenate(O); f = (L[:, 0] > L[:, 2]) | ((L[:, 0] == L[:, 2]) & (L[:, 1] > L[:, 3])); L[f] = L[f][:, [2, 3, 0, 1]]
    o = np.lexsort(L.T); L, O = L[o], O[o]; same = (L[1:] == L[:-1]).all(1); return L[:-1][same], O[:-1][same], O[1:][same]
def colours(pairs, nodes):
    """Neighbours apart: the node with fewest neighbours is taken off first and coloured last."""
    near = {int(n): set() for n in nodes}
    for x, y in pairs:
        if x != y: near[int(x)].add(int(y)); near[int(y)].add(int(x))
    left = {n: set(v) for n, v in near.items()}; order = []; col = {}; used = [0] * COLORS
    levels = {}
    for n, v in left.items(): levels.setdefault(len(v), set()).add(n)
    while left:
        m = min(q for q in levels if levels[q]); n = levels[m].pop(); order.append(n)
        for y in left.pop(n): levels[len(left[y])].discard(y); left[y].discard(n); levels.setdefault(len(left[y]), set()).add(y)
    for n in order[::-1]:
        free = [c for c in range(COLORS) if c not in {col.get(y) for y in near[n]}] or [0]; col[n] = min(free, key=lambda c: used[c]); used[col[n]] += 1
    return col
line, p, q = sides(geo, ids); bp, bq = basin[p], basin[q]; coastal = np.array([False] + [kind[u] == 1 for u in units]); slope = kind[:total] == 1
c1 = colours(zip(bp[~coastal[bp] & ~coastal[bq]], bq[~coastal[bp] & ~coastal[bq]]), [i for i in range(1, len(units) + 1) if not coastal[i]])
c3 = colours(zip(p[~slope[p] & ~slope[q]], q[~slope[p] & ~slope[q]]), [int(i) for i in ids if not slope[i]])
feature = lambda i, props, g: dict(type='Feature', id=int(i), properties=props, geometry=shapely.geometry.mapping(g))
look = lambda i, coast, c: {'cote': 1} if coast else {'c': c[i]}
sub = [feature(i, look(int(i), slope[i], c3), g) for i, g in zip(ids, lonlat(geo))]
big, label, areas = [], [], {}; own_b = basin[ids]; middle = {}
for i in range(1, len(units) + 1):
    if not (own_b == i).any(): continue
    g = shapely.coverage_union_all(geo[own_b == i]); u = units[i - 1]; areas[i] = g; big.append(feature(i, look(i, coastal[i], c1), lonlat(g)))
    if main.get(u) and not coastal[i]:
        at = shapely.get_point(shapely.maximum_inscribed_circle(max(shapely.get_parts(g), key=lambda t: t.area), wide * 3), 0); km2 = size[u] * KM2
        # Zoom from which the basin is large enough on the screen for its name.
        label.append(feature(i, dict(nom=main[u], km2=round(float(km2), 3), z=round(max(0, 9 + .5 * np.log2(40 / km2)), 1)), lonlat(at)))
ridges = []
for r, w in ((1, (bp != bq) & ~coastal[bp] & ~coastal[bq]), (3, (bp != bq) & (coastal[bp] | coastal[bq]))):
    if w.any(): ridges.append(feature(r, dict(r=r), lonlat(shapely.line_merge(shapely.multilinestrings([t.reshape(2, 2) for t in line[w]])))))

# ---- files
os.makedirs(OUT, exist_ok=True); top = {2: 15, 10: 13, 15: 13, 20: 12}[CELL] - (step == 2)
def tiles(name, layers):
    args = []
    for layer, fs in layers.items():
        path = f'{WORK}/{TERRITORY}-{layer}.geojson'; args += ['-L', f'{layer}:{path}']
        with open(path, 'w') as f: json.dump(dict(type='FeatureCollection', features=fs), f, ensure_ascii=False)
    subprocess.run([os.environ.get('TIPPECANOE', 'tippecanoe'), '-q', '-f', '-o', f'{OUT}/{name}.pmtiles', '-Z5', f'-z{top}', '-r1', '--detect-shared-borders', '--no-tiny-polygon-reduction', '--no-feature-limit', '--no-tile-size-limit', *args], check=True)
tiles('bassins', dict(bassins=big, cretes=ridges, noms=label)); tiles('sous-bassins', dict(sous=sub))
digits = max(2, 1 - int(np.floor(np.log10(SITE['basins']['minKm2'])))); km2 = lambda n: round(float(n) * KM2, digits)
last = [-1 if not 0 < i <= k else int((er[i] + R0) * COLS + ec[i] + C0) for i in range(total)]
table = dict(bassins={i + 1: [main.get(u, '') if kind[u] != 1 else '', km2(size[u]), int(kind[u]), int(cutb[u])] for i, u in enumerate(units)},
             sous={i: [int(basin[i]), int(into[i]), km2(cells[i]), km2(whole[i]), own.get(i, ''), last[i], int(cutup[i])] for i in range(1, total) if cells[i]})
with open(f'{OUT}/table.json', 'w') as f: json.dump(table, f, ensure_ascii=False, separators=(',', ':'))

# ---- checks
inside = 0
for r, c, er_, ec_, first, end in probes:
    assert basin[first] == basin[end], 'a droplet leaves its basin'
    at = shapely.Point(META['x0'] + (c + C0 + .5) * CELL, META['y0'] - (r + R0 + .5) * CELL); i = int(basin[first]); inside += i in areas and areas[i].distance(at) <= wide * 3
drawn = sum(g.area for g in areas.values()) / 1e6; assert inside == 20, f'only {inside} of 20 droplets fall in the outline of their basin'
assert abs(sum(v[1] for v in table['bassins'].values()) / (land * KM2) - 1) < .002
log('drawn km2', round(drawn, 2), 'of', round(land * KM2, 2), 'names', len(label), 'without a name', sum(1 for i, u in enumerate(units) if kind[u] != 1 and not main.get(u)), {n: os.path.getsize(f'{OUT}/{n}') // 1000 for n in sorted(os.listdir(OUT))}, 'kB')
log('largest', [(main.get(u, '-'), km2(size[u]), 'cut' if cutb[u] else '') for u in units[:8]])
for n in ('acc', 'lab'): os.remove(f'{WORK}/{TERRITORY}-{n}.tmp')
