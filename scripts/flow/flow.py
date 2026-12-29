"""Flow data of a site: territories/<id>/flow/{row}-{col}.bin and meta.json.

Usage: flow.py <territory> <dem.tif> <BD TOPO data folder (the one holding ADMINISTRATIF/ and HYDROGRAPHIE/), or the one
written by osm.sh, gpkg.sh or border.py>

D8 directions on a 10 m grid (20 m in Guyane, 15 m in Mauritius; UTM, mean of the terrain model made by dem.sh): every land
cell drains to the sea. Priority-flood from the coast gives a flood tree, closed depressions are
breached by carving along that tree, then each cell points to its steepest lower neighbour, or to
its flood parent where none is lower. (carved z, flood order) decreases at each step: no loop.
With a noisy terrain model (`noisy`), the small hollows are filled first instead of carved.
Where the territory has a land border (`landBorder`), water only leaves by the shoreline of BD TOPO: a
border river is followed in its French half.
With a coarse terrain model (`bed`, in metres), the mapped watercourses are first lowered by that much: 15 m cells
blur the narrow ravines, and the water would leave them on flat ground.
Where `ponds` is set, a water surface of BD TOPO lying less than `ponds.below` metres above sea level (median of the terrain
model) is an end of its own, like the sea: the droplet stops in it. The others are crossed as before.
Where `underground` is set, the water follows the watercourses that BD TOPO maps below the ground (culverts under a town or a road): a trench is
dug along those that underground.py keeps and that the water does not follow already.
Where few watercourses have a name (`places`), the path is told with the names of the places written by gpkg.sh or border.py; with
`streams` too, a named watercourse comes before the district.
Each block of 256 x 256 cells (`block` in meta.json) is gzipped: one byte per cell for the direction, then
two planes (low byte, high byte) for the number of the named watercourse (BD TOPO) the cell belongs to, 0 = none.
  With `places`, that number is the pond on a cell of direction 9, the cove on a coast cell, the district (or the watercourse: numbers up to `streams` in
  meta.json) elsewhere.
  direction: 0..7 = E SE S SW W NW N NE, 8 = coast (next step is the sea), 9 = low pond (the end), 15 = sea or abroad,
  +16 where the path was cut more than CUT_M below the real ground (crater rim, embankment...),
  +32 where the terrain model is a coarser one (RELIEF/GROSSIER.shp of border.py).
"""
import gzip, json, os, shutil, sys, time
import numpy as np, numba as nb, rasterio, shapefile, shapely
from rasterio.features import rasterize
from shapely import STRtree
import underground

TERRITORY, DEM, TOPO = sys.argv[1:4]
HOME = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../territories', TERRITORY)
OUT = HOME + '/flow'
with open(HOME + '/site.json') as f: SITE = json.load(f)
CELL, CONF = SITE['cell'], SITE['flow']
BLOCK = CONF['block']
SMALL_KM2 = 0.1  # with a noisy terrain model: hollows up to this size are filled
WIDE_KM2 = 0.1  # a water surface this large is a wide river
SHORE_M = 150  # with a land border: how far from the BD TOPO shoreline a cell may still reach the sea
CUT_M = 5.0
NAME_MIN_UPSTREAM_KM2 = 0.05  # a cell takes a watercourse's name only if this much land drains through it
NAME_MAX_M = 30.0  # for 10 m cells
BAY_M = 40  # and in a cove drawn as a surface if it is this close to it
COVE_M = 600  # a coast cell is in a cove if its point is this close, with only water in between
T0 = time.time()
def log(*a): print(f"[{time.time()-T0:6.1f}s]", *a, flush=True)

DR=np.array([0,1,1,1,0,-1,-1,-1]); DC=np.array([1,1,0,-1,-1,-1,0,1])  # bits 1,2,4,8,16,32,64,128 = E SE S SW W NW N NE
DL=np.array([1,2**.5]*4,dtype=np.float32)

@nb.njit
def flood(z,sea,shore,pond):
    """z: raw elevation; sea, pond: masks; shore: where water may reach the sea. Returns parent dir (0..7, 255 sea, 8 outlet, 9 low pond) and flood order."""
    R,C=z.shape; par=np.full((R,C),255,np.uint8); n=0
    for i in range(R*C):
        if not sea.flat[i]: n+=1
    order=np.empty(n,np.int32); k=0
    cap=1<<22; hz=np.empty(cap,np.float32); hs=np.empty(cap,np.uint32); hi=np.empty(cap,np.int32); m=0; s=0
    def less(a,b,p,q): return a<b or (a==b and p<q)
    done=np.zeros((R,C),np.bool_)
    for r in range(R):
        for c in range(C):
            if sea[r,c] or not (shore[r,c] or pond[r,c]): continue
            coast=False
            for d in range(8):
                y=r+DR[d]; x=c+DC[d]
                if y<0 or x<0 or y>=R or x>=C or sea[y,x]: coast=True; break
            if coast or pond[r,c]:
                par[r,c]=9 if pond[r,c] else 8; done[r,c]=True
                if m==cap: cap*=2; hz=np.append(hz,np.empty_like(hz)); hs=np.append(hs,np.empty_like(hs)); hi=np.append(hi,np.empty_like(hi))
                j=m; m+=1; v=z[r,c]; q=s; s+=1
                while j>0:
                    p=(j-1)>>1
                    if less(v,hz[p],q,hs[p]): hz[j]=hz[p]; hs[j]=hs[p]; hi[j]=hi[p]; j=p
                    else: break
                hz[j]=v; hs[j]=q; hi[j]=r*C+c
    while m>0:
        i=hi[0]; m-=1
        if m>0:
            v=hz[m]; q=hs[m]; w=hi[m]; j=0
            while True:
                a=2*j+1
                if a>=m: break
                if a+1<m and less(hz[a+1],hz[a],hs[a+1],hs[a]): a+=1
                if less(hz[a],v,hs[a],q): hz[j]=hz[a]; hs[j]=hs[a]; hi[j]=hi[a]; j=a
                else: break
            hz[j]=v; hs[j]=q; hi[j]=w
        order[k]=i; k+=1; r=i//C; c=i%C
        for d in range(8):
            y=r+DR[d]; x=c+DC[d]
            if y<0 or x<0 or y>=R or x>=C or sea[y,x] or done[y,x]: continue
            done[y,x]=True; par[y,x]=(d+4)%8
            if m==cap: cap*=2; hz=np.append(hz,np.empty_like(hz)); hs=np.append(hs,np.empty_like(hs)); hi=np.append(hi,np.empty_like(hi))
            j=m; m+=1; v=z[y,x]; q=s; s+=1
            while j>0:
                p=(j-1)>>1
                if less(v,hz[p],q,hs[p]): hz[j]=hz[p]; hs[j]=hs[p]; hi[j]=hi[p]; j=p
                else: break
            hz[j]=v; hs[j]=q; hi[j]=y*C+x
    return par,order[:k]

@nb.njit
def raise_pits(z,par,order,small,share):
    """Lifts the bottom of the hollows, in place: one of at most `small` cells is filled to its rim, a larger
    one keeps its floor but its lowest `share` of cells. A few cells far too low (noise of the terrain model on
    a river) would otherwise have the whole river downstream carved to their level."""
    R,C=z.shape; level=np.full((R,C),-np.inf,np.float32); filled=0; lifted=0
    for i in order:
        r=i//C; c=i%C; d=par[r,c]; v=z[r,c]
        level[r,c]=v if d>=8 else max(v,level[r+DR[d],c+DC[d]])
    stack=np.empty(1<<20,np.int32)
    for start in order:
        if level.flat[start]<=z.flat[start]: continue
        n=1; k=0; stack[0]=start; rim=level.flat[start]; level.flat[start]=-np.inf
        while k<n:                       # breadth first: stack[:n] ends up holding the hollow
            r=stack[k]//C; c=stack[k]%C; k+=1
            for d in range(8):
                y=r+DR[d]; x=c+DC[d]
                if y<0 or x<0 or y>=R or x>=C or level[y,x]<=z[y,x]: continue
                rim=max(rim,level[y,x]) if n<small else rim
                if n==stack.size: stack=np.append(stack,np.empty_like(stack))
                stack[n]=y*C+x; n+=1; level[y,x]=-np.inf
        low=np.empty(n,np.float32)
        for k in range(n): low[k]=z.flat[stack[k]]
        if n<=small: floor=rim; filled+=1
        else: floor=np.sort(low)[int(n*share)]; lifted+=1
        for k in range(n):
            if low[k]<floor: z.flat[stack[k]]=floor
    return filled,lifted

@nb.njit
def carve(z,par,order):
    R,C=z.shape
    for k in range(order.size-1,-1,-1):
        i=order[k]; r=i//C; c=i%C; d=par[r,c]
        if d<8:
            y=r+DR[d]; x=c+DC[d]
            if z[y,x]>z[r,c]: z[y,x]=z[r,c]

@nb.njit
def directions(z,par,sea):
    R,C=z.shape; out=np.full((R,C),255,np.uint8)
    for r in range(R):
        for c in range(C):
            if sea[r,c]: continue
            if par[r,c]>=8: out[r,c]=par[r,c]; continue   # coastal cell: next step is the sea; pond: the end
            b=0.0; bd=-1
            for d in range(8):
                y=r+DR[d]; x=c+DC[d]
                if sea[y,x]: continue
                g=(z[r,c]-z[y,x])/DL[d]
                if g>b: b=g; bd=d
            out[r,c]=par[r,c] if bd<0 else bd
    return out

@nb.njit
def accumulate(d8):
    R,C=d8.shape; ind=np.zeros((R,C),np.uint8); acc=np.zeros((R,C),np.int32)
    for r in range(R):
        for c in range(C):
            d=d8[r,c]
            if d==255: continue
            acc[r,c]=1
            if d<8: ind[r+DR[d],c+DC[d]]+=1
    seen=0
    for r0 in range(R):
        for c0 in range(C):
            if d8[r0,c0]==255 or ind[r0,c0]!=0: continue
            r=r0; c=c0
            while True:
                seen+=1; ind[r,c]=254; d=d8[r,c]
                if d>=8: break
                y=r+DR[d]; x=c+DC[d]; acc[y,x]+=acc[r,c]; ind[y,x]-=1
                if ind[y,x]!=0: break
                r=y; c=x
    return acc,seen      # seen < land cells would mean a cycle

def shapes(path, **kw):
    r = shapefile.Reader(path, encoding='utf-8', encodingErrors='replace')
    for q in r.iterShapeRecords():
        if q.shape.shapeType and q.shape.points:
            yield shapely.force_2d(shapely.geometry.shape(q.shape.__geo_interface__)), q.record.as_dict()

with rasterio.open(DEM) as ds:
    tr = ds.transform; R, C = ds.height // 2, ds.width // 2; assert tr.a == CELL / 2
    communes = [g for g, _ in shapes(TOPO + '/ADMINISTRATIF/COMMUNE.shp')]; land = shapely.union_all(communes)
    raw = np.zeros((R, C), np.float32); sea = np.ones((R, C), np.bool_); holes = 0
    for r0 in range(0, R, 1024):   # by strips: Guyane does not fit in memory at half the cell size
        n = min(1024, R - r0); win = rasterio.windows.Window(0, 2 * r0, 2 * C, 2 * n)
        z5 = ds.read(1, window=win)
        # The terrain model holds a strip of sea surface: whatever is outside the communes is sea.
        inside = rasterize([land], out_shape=z5.shape, transform=ds.window_transform(win), all_touched=True).astype(bool)
        void = inside & (z5 < -100); holes += int(void.sum()); inside &= ~void
        w = inside.astype(np.uint8).reshape(n, 2, C, 2).sum((1, 3))
        q = np.where(inside, z5, 0).astype(np.float32).reshape(n, 2, C, 2).sum((1, 3))
        sea[r0:r0 + n] = w < 2; raw[r0:r0 + n] = q / np.maximum(w, 1)
del w, q, z5, inside, void
KM2 = (CELL / 1000) ** 2
log(f'{CELL} m grid', raw.shape, 'land km2', round((~sea).sum() * KM2), 'land without elevation, taken as sea, km2:', round(holes * KM2 / 4, 3))
grid = tr * rasterio.Affine.scale(2)
shore = np.ones((R, C), np.bool_)
if CONF.get('landBorder'):
    line = shapely.union_all([g for g, _ in shapes(TOPO + '/HYDROGRAPHIE/LIMITE_TERRE_MER.shp')])
    shore = rasterize([shapely.buffer(line, SHORE_M)], out_shape=(R, C), transform=grid, all_touched=True).astype(bool)

def cell(x, y): return int((tr.f - y) / CELL), int((x - tr.c) / CELL)
def around(a, r, c, n): return a[max(r - n, 0):r + n + 1, max(c - n, 0):c + n + 1]

if CONF.get('bed'):
    lines = [g for g, _ in shapes(TOPO + '/HYDROGRAPHIE/TRONCON_HYDROGRAPHIQUE.shp')]
    bed = rasterize(lines, out_shape=(R, C), transform=grid).astype(bool) & ~sea
    raw[bed] -= CONF['bed']; log('cells lowered along the watercourses', int(bed.sum())); del bed
pond = np.zeros((R, C), np.bool_); ponds = []
if CONF.get('ponds'):
    for g, a in shapes(TOPO + '/HYDROGRAPHIE/SURFACE_HYDROGRAPHIQUE.shp'):
        k = rasterize([g], out_shape=(R, C), transform=grid).astype(bool) & ~sea
        if not k.any(): log('water surface without a cell, left out, m2:', round(g.area)); continue
        level = float(np.median(raw[k])); low = level < CONF['ponds']['below']
        log('water surface', a['NATURE'], round(g.area), 'm2 at', round(level, 2), 'm:', 'the droplet stops' if low else 'crossed')
        if low: ponds.append(g); pond |= k
    log('low ponds', len(ponds), 'km2', round(pond.sum() * KM2, 3))
z = raw.copy()
par, order = flood(z, sea, shore, pond)
lost = (par == 255) & ~sea
if lost.any():   # only behind a land border: scraps cut off by the border line
    log('land with no way to the sea, left out, km2:', round(lost.sum() * KM2, 2)); assert CONF.get('landBorder') and lost.mean() < 1e-3; sea |= lost
if CONF.get('noisy'):   # RGE ALTI under the forest: remove the false pits, then start again
    log('hollows filled, large ones kept', raise_pits(raw, par, order, round(SMALL_KM2 / KM2), 0.1))
    del z, par, order; z = raw.copy(); par, order = flood(z, sea, shore, pond)
def follow_underground():
    """Digs in z the underground watercourses that the water would leave. Returns how many."""
    lines, out = underground.sections(TOPO, lambda x, y: around(raw, *cell(x, y), 1).min()); log('underground sections kept', len(lines), 'left out', out)
    y = z.copy(); carve(y, par, order); d = directions(y, par, sea); del y; acc, _ = accumulate(d); dug = 0
    def wettest(p):
        r, c = cell(*p); w = around(acc, r, c, 2); i, j = np.unravel_index(w.argmax(), w.shape); return max(r - 2, 0) + i, max(c - 2, 0) + j
    for line in lines:
        (r, c), end = wettest(line[0]), wettest(line[-1]); near = np.hypot(r - end[0], c - end[1]) <= 3
        while not near and d[r, c] < 8: k = d[r, c]; r += DR[k]; c += DC[k]; near = np.hypot(r - end[0], c - end[1]) <= 3
        if near: continue
        dug += 1; far = np.r_[0, np.hypot(*np.diff(line, axis=0).T).cumsum()]; t = np.arange(0, far[-1] + 2, 2.0).clip(0, far[-1]); low = np.inf; last = None
        for r, c in map(cell, np.interp(t, far, line[:, 0]), np.interp(t, far, line[:, 1])):
            if (r, c) == last: continue
            if sea[r, c]: break
            last = r, c; low = min(low, np.where(around(sea, r, c, 1), np.inf, around(raw, r, c, 1)).min()) - 0.01; z[r, c] = min(z[r, c], low)   # always down
    return dug
if CONF.get('underground'):
    log('followed below the ground', follow_underground()); par, order = flood(z, sea, shore, pond)
del shore
carve(z, par, order); del order
cut = np.zeros((R, C), np.bool_)   # by strips, and each array freed as soon as possible: Guyane has 337 million cells
for r0 in range(0, R, 1024): k = slice(r0, r0 + 1024); cut[k] = (raw[k] - z[k] > CUT_M) & ~sea[k]
del raw; d8 = directions(z, par, sea); del z, par
acc, seen = accumulate(d8)
assert seen == (~sea).sum(), 'loops in the directions'
log('directions done, cells cut by more than', CUT_M, 'm:', int(cut.sum()))

def watercourses():
    """Names of the watercourses along the network: (table, number per cell)."""
    geoms, names = [], []
    for g, a in shapes(TOPO + '/HYDROGRAPHIE/TRONCON_HYDROGRAPHIQUE.shp'):
        # "Bras Rouge/Rivière Saint-Étienne": the section's own name, then the river it is counted in.
        if a['NOM_C_EAU']: geoms.append(g); names.append(a['NOM_C_EAU'].split('/')[0].strip())
    table = [''] + sorted(set(names)); num = {n: i for i, n in enumerate(table)}
    cells = np.flatnonzero(acc.ravel() >= NAME_MIN_UPSTREAM_KM2 / KM2)
    number = np.array([num[n] for n in names], np.uint16); tree = STRtree(geoms); name = np.zeros(R * C, np.uint16)
    for part in np.array_split(cells, cells.size // 1_000_000 + 1):
        x = tr.c + (part % C + .5) * CELL; y = tr.f - (part // C + .5) * CELL
        i = tree.query_nearest(shapely.points(x, y), max_distance=CONF.get('nameWithin', NAME_MAX_M * CELL / 10), all_matches=False)
        name[part[i[0]]] = number[i[1]]
    name = name.reshape(R, C)
    if CONF.get('wideRivers'):   # hundreds of metres across: near a mouth, the closest line is often the tributary's
        # The surfaces carry no name: each takes the one of the longest named line inside it.
        wide = [g for g, a in shapes(TOPO + '/HYDROGRAPHIE/SURFACE_HYDROGRAPHIQUE.shp') if a['NATURE'] == 'Ecoulement naturel' and g.area > WIDE_KM2 * 1e6]; inside = {}
        for k, j in zip(*STRtree(wide).query(geoms, predicate='intersects')):
            by = inside.setdefault(j, {}); by[number[k]] = by.get(number[k], 0) + shapely.intersection(geoms[k], wide[j]).length
        log('named wide surfaces', len(inside), 'of', len(wide))
        over = rasterize([(wide[j], int(max(by, key=by.get))) for j, by in inside.items()], out_shape=(R, C), transform=grid, dtype=np.uint16)
        over[acc < NAME_MIN_UPSTREAM_KM2 / KM2] = 0; name = np.where(over > 0, over, name); del over
    return table, name

def places():
    """Districts, islets, coves and ponds: (table, number per cell)."""
    def read(layer): return [(g, a['NOM'][0].upper() + a['NOM'][1:]) for g, a in shapes(f'{TOPO}/LIEUX/{layer}.shp')]
    districts, isles, coves, names = map(read, ('QUARTIER', 'ILE', 'ANSE', 'ETANG'))
    bays = read('BAIE') if os.path.exists(f'{TOPO}/LIEUX/BAIE.shp') else []   # coves drawn as surfaces
    table = [''] + sorted({n for q in (districts, isles, coves, bays, names) for _, n in q}); num = {n: i for i, n in enumerate(table)}
    name = np.zeros((R, C), np.uint16); parts = sorted(shapely.get_parts(land), key=lambda g: -g.area)
    centre = lambda r, c: (tr.c + (c + .5) * CELL, tr.f - (r + .5) * CELL)
    # The main island: the closest district on the same side of the border, if any (it is a point, not limits). The others: their own name, if any.
    which = rasterize([(g, i + 1) for i, g in enumerate(parts)], out_shape=(R, C), transform=grid, all_touched=True, dtype=np.uint16)
    r, c = np.nonzero((which == 1) & ~sea); x, y = centre(r, c); best = np.full(r.size, np.inf); n = np.zeros(r.size, np.uint16)
    sides = rasterize([(g, i + 1) for i, g in enumerate(communes)], out_shape=(R, C), transform=grid, all_touched=True, dtype=np.uint8)[r, c]
    for g, q in districts:
        side = min(range(len(communes)), key=lambda i: communes[i].distance(g)) + 1
        d = np.hypot(x - g.x, y - g.y); k = (d < best) & ((sides == side) | (sides == 0)); best[k] = d[k]; n[k] = num[q]
    name[r, c] = n; log('farthest from the point of its district, m:', round(best.max()))
    for g, q in isles:
        i = min(range(len(parts)), key=lambda i: parts[i].distance(g))
        if i and parts[i].distance(g) < 100: name[(which == i + 1) & ~sea] = num[q]
    r, c = np.nonzero(d8 == 8); x, y = centre(r, c); best = np.full(r.size, float(COVE_M)); n = np.zeros(r.size, np.uint16)
    for g, q in coves:
        d = np.hypot(x - g.x, y - g.y); k = np.flatnonzero(d < best)
        if not k.size: log('no coast near', q); continue
        rays = shapely.linestrings(np.stack([np.column_stack([x[k], y[k]]), np.broadcast_to([g.x, g.y], (k.size, 2))], 1))
        k = k[shapely.length(shapely.intersection(rays, land)) <= 10 + CELL]; best[k] = d[k]; n[k] = num[q]
    for g, q in sorted(bays, key=lambda b: -b[0].area):   # the smallest one wins
        shapely.prepare(g); k = shapely.dwithin(shapely.points(x, y), g, BAY_M); n[k] = num[q]
        if not k.any(): log('no coast near', q)
    name[r, c] = n; log('coast cells in a named cove', round((n > 0).mean(), 2))
    name[pond] = 0
    # Basins less than 6 m apart (the dykes of a salt pond) are one pond; a name goes to the largest pond it meets.
    whole = shapely.get_parts(shapely.union_all([shapely.buffer(g, 3) for g in ponds]))
    for g, q in names:
        met = [w for w in whole if w.intersects(g)]
        if met: name[rasterize([max(met, key=lambda w: w.area)], out_shape=(R, C), transform=grid, all_touched=True).astype(bool) & pond] = num[q]
        log('pond', q, 'found' if met else 'NOT FOUND')
    if CONF.get('border'):   # ponds that touch, each with its own outline and name
        for g, q in names: name[rasterize([g], out_shape=(R, C), transform=grid).astype(bool) & pond] = num[q]
    return table, name

table, name = places() if CONF.get('places') else watercourses(); streams = 0
if CONF.get('streams'):
    rivers, bed = watercourses(); streams = len(rivers) - 1; bed[d8 >= 8] = 0
    name = np.where(bed > 0, bed, np.where(name > 0, name + streams, 0)).astype(np.uint16); table = rivers + table[1:]; del bed
log('named cells', int((name > 0).sum()), 'names', len(table) - 1)

code = np.where(sea, 15, d8).astype(np.uint8) | (cut.astype(np.uint8) << 4)
if os.path.exists(TOPO + '/RELIEF/GROSSIER.shp'):
    rough = rasterize([g for g, _ in shapes(TOPO + '/RELIEF/GROSSIER.shp')], out_shape=(R, C), transform=grid).astype(bool) & ~sea
    code[rough] |= 32; log('land with a coarser terrain model, km2', round(rough.sum() * KM2, 2)); del rough
shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT); blocks = []; total = 0
def block(a, r, c, fill):
    b = np.full((BLOCK, BLOCK), fill, a.dtype); p = a[r * BLOCK:(r + 1) * BLOCK, c * BLOCK:(c + 1) * BLOCK]; b[:p.shape[0], :p.shape[1]] = p; return b
for r in range(-(-R // BLOCK)):
    for c in range(-(-C // BLOCK)):
        b = block(code, r, c, 15)
        if (b == 15).all(): continue
        n = block(name, r, c, 0)
        gz = gzip.compress(b.tobytes() + (n & 255).astype(np.uint8).tobytes() + (n >> 8).astype(np.uint8).tobytes(), 9, mtime=0)
        with open(f'{OUT}/{r}-{c}.bin', 'wb') as f: f.write(gz)
        blocks.append(f'{r}-{c}'); total += len(gz)
with open(f'{OUT}/meta.json', 'w') as f:
    json.dump(dict(utm=CONF['utm'], south=CONF['south'], x0=tr.c, y0=tr.f, cell=CELL, rows=R, cols=C, block=BLOCK, cutM=CUT_M, blocks=blocks, names=table, **({'places': True} if CONF.get('places') else {}), **({'streams': streams} if streams else {})), f, ensure_ascii=False, separators=(',', ':'))
if len(sys.argv) > 4:   # for check.py
    np.savez(sys.argv[4], acc=acc, sea=sea, cut=cut)
log(len(blocks), 'blocks', round(total / 1e6, 2), 'MB')
