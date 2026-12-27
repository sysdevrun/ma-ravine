"""Flow data of the site: public/flow/{row}-{col}.bin, public/flow/meta.json.

Usage: flow.py <dem5.tif> <BD TOPO data folder (the one holding ADMINISTRATIF/ and HYDROGRAPHIE/)>

D8 directions on a 10 m grid (EPSG:2975, mean of the 5 m DEM made by dem.sh): every land cell
drains to the sea. Priority-flood from the coast gives a flood tree, closed depressions are
breached by carving along that tree, then each cell points to its steepest lower neighbour, or to
its flood parent where none is lower. (carved z, flood order) decreases at each step: no loop.
Each 256 x 256 block is gzipped: one byte per cell for the direction, then two planes (low byte,
high byte) for the number of the named watercourse (BD TOPO) the cell belongs to, 0 = none.
  direction: 0..7 = E SE S SW W NW N NE, 8 = coast (next step is the sea), 15 = sea,
  +16 where the path was cut more than CUT_M below the real ground (crater rim, embankment...).
"""
import gzip, json, os, shutil, sys, time
import numpy as np, numba as nb, rasterio, shapefile, shapely
from rasterio.features import rasterize
from shapely import STRtree

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/flow')
BLOCK = 256
CUT_M = 5.0
NAME_MIN_UPSTREAM_KM2 = 0.05  # a cell takes a watercourse's name only if this much land drains through it
NAME_MAX_M = 30.0
T0 = time.time()
def log(*a): print(f"[{time.time()-T0:6.1f}s]", *a, flush=True)

DR=np.array([0,1,1,1,0,-1,-1,-1]); DC=np.array([1,1,0,-1,-1,-1,0,1])  # bits 1,2,4,8,16,32,64,128 = E SE S SW W NW N NE
DL=np.array([1,2**.5]*4,dtype=np.float32)

@nb.njit
def flood(z,sea):
    """z: raw elevation; sea: mask. Returns parent dir (0..7, 255 sea, 8 outlet) and flood order."""
    R,C=z.shape; par=np.full((R,C),255,np.uint8); n=0
    for i in range(R*C):
        if not sea.flat[i]: n+=1
    order=np.empty(n,np.int32); k=0
    cap=1<<22; hz=np.empty(cap,np.float32); hs=np.empty(cap,np.uint32); hi=np.empty(cap,np.int32); m=0; s=0
    def less(a,b,p,q): return a<b or (a==b and p<q)
    done=np.zeros((R,C),np.bool_)
    for r in range(R):
        for c in range(C):
            if sea[r,c]: continue
            coast=False
            for d in range(8):
                y=r+DR[d]; x=c+DC[d]
                if y<0 or x<0 or y>=R or x>=C or sea[y,x]: coast=True; break
            if coast:
                par[r,c]=8; done[r,c]=True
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
            if par[r,c]==8: out[r,c]=8; continue   # coastal cell: next step is the sea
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
                if d==8: break
                y=r+DR[d]; x=c+DC[d]; acc[y,x]+=acc[r,c]; ind[y,x]-=1
                if ind[y,x]!=0: break
                r=y; c=x
    return acc,seen      # seen < land cells would mean a cycle

def shapes(path, **kw):
    r = shapefile.Reader(path, encoding='utf-8', encodingErrors='replace')
    for q in r.iterShapeRecords():
        if q.shape.shapeType and q.shape.points:
            yield shapely.force_2d(shapely.geometry.shape(q.shape.__geo_interface__)), q.record.as_dict()

dem, topo = sys.argv[1:3]
with rasterio.open(dem) as ds:
    z5 = ds.read(1); tr = ds.transform
    island = shapely.union_all([g for g, _ in shapes(topo + '/ADMINISTRATIF/COMMUNE.shp')])
    # The LiDAR mosaic holds a strip of sea surface: whatever is outside the communes is sea.
    inside = rasterize([island], out_shape=z5.shape, transform=tr, all_touched=True).astype(bool)
s5 = ~inside
assert not (inside & (z5 < -9000)).any(), 'holes in the DEM'
R, C = z5.shape[0] // 2, z5.shape[1] // 2
w = inside.astype(np.uint8).reshape(R, 2, C, 2).sum((1, 3))
q = np.where(s5, 0, z5).astype(np.float32).reshape(R, 2, C, 2).sum((1, 3))
sea = w < 2
raw = (q / np.maximum(w, 1)).astype(np.float32); del w, q, z5, s5, inside
log('10 m grid', raw.shape, 'land km2', (~sea).sum() / 1e4)

z = raw.copy()
par, order = flood(z, sea); assert order.size == (~sea).sum(), 'cells not reached by the flood'
carve(z, par, order); d8 = directions(z, par, sea); acc, seen = accumulate(d8)
assert seen == (~sea).sum(), 'loops in the directions'
cut = (raw - z > CUT_M) & ~sea
log('directions done, cells cut by more than', CUT_M, 'm:', int(cut.sum()))

geoms, names = [], []
for g, a in shapes(topo + '/HYDROGRAPHIE/TRONCON_HYDROGRAPHIQUE.shp'):
    if a['NOM_C_EAU']: geoms.append(g); names.append(a['NOM_C_EAU'])
table = [''] + sorted(set(names)); num = {n: i for i, n in enumerate(table)}
cells = np.flatnonzero(acc.ravel() >= NAME_MIN_UPSTREAM_KM2 * 1e4)
x = tr.c + (cells % C + .5) * 10; y = tr.f - (cells // C + .5) * 10
i, d = STRtree(geoms).query_nearest(shapely.points(x, y), max_distance=NAME_MAX_M, return_distance=True, all_matches=False)
name = np.zeros(R * C, np.uint16); name[cells[i[0]]] = [num[names[k]] for k in i[1]]; name = name.reshape(R, C)
log('named cells', int((name > 0).sum()), 'names', len(table) - 1)

code = np.where(sea, 15, d8).astype(np.uint8) | (cut.astype(np.uint8) << 4)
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
    json.dump(dict(x0=tr.c, y0=tr.f, cell=10, rows=R, cols=C, block=BLOCK, cutM=CUT_M, blocks=blocks, names=table), f, ensure_ascii=False, separators=(',', ':'))
log(len(blocks), 'blocks', round(total / 1e6, 2), 'MB')
