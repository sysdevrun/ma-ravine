"""Blocks a droplet is likely to cross, for each starting block: the "next" lists of flow/meta.json.

Usage: predict.py <territory>   (after flow.py; reads and updates territories/<id>/flow/, no other input)

Every land cell is followed to its end. For each block, "next" (same order as "blocks") lists
the indices of the other blocks crossed by at least MIN_SHARE of the droplets that start in it, the
most likely first. The site loads them together instead of discovering them one by one; a block
missing from the list is still loaded when the path reaches it, so the lists never change a path.
"""
import gzip, json, os, sys
import numpy as np, numba as nb
from numba.typed import Dict

DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../territories', sys.argv[1], 'flow')
MIN_SHARE = 0.05
COAST, POND, SEA = 8, 9, 15
DR = np.array([0, 1, 1, 1, 0, -1, -1, -1]); DC = np.array([1, 1, 0, -1, -1, -1, 0, 1])

@nb.njit
def follow(code, B):
    """Per cell, a trail number (0 = sea). A trail is a block and the trail after it: (head, tail)."""
    R, C = code.shape; trail = np.zeros((R, C), np.int64); head = [-1]; tail = [-1]
    seen = Dict.empty(nb.types.int64, nb.types.int64); stack = np.empty(R * C, np.int64)
    for start in range(R * C):
        if code.flat[start] == SEA or trail.flat[start]: continue
        n = 0; i = start; t = 0
        while True:
            stack[n] = i; n += 1; r = i // C; c = i % C; d = code[r, c]
            if d == COAST or d == POND: break
            r += DR[d]; c += DC[d]
            if code[r, c] == SEA: break
            if trail[r, c]: t = trail[r, c]; break
            i = r * C + c
        while n:
            n -= 1; i = stack[n]; b = (i // C) // B * (C // B) + (i % C) // B
            if head[t] != b:
                key = t * (R // B) * (C // B) + b
                if key not in seen: seen[key] = len(head); head.append(b); tail.append(t)
                t = seen[key]
            trail.flat[i] = t
    return trail, np.array(head), np.array(tail)

with open(f'{DIR}/meta.json') as f: meta = json.load(f)
B = meta['block']; nr = -(-meta['rows'] // B); nc = -(-meta['cols'] // B)
code = np.full((nr * B, nc * B), SEA, np.uint8); index = {}
for i, key in enumerate(meta['blocks']):
    r, c = map(int, key.split('-')); index[r * nc + c] = i
    with gzip.open(f'{DIR}/{key}.bin') as f: b = np.frombuffer(f.read(B * B), np.uint8).reshape(B, B)
    code[r * B:(r + 1) * B, c * B:(c + 1) * B] = b & 15
trail, head, tail = follow(code, B)

def crossed(t):
    out = set()
    while t: out.add(int(head[t])); t = tail[t]
    return out

lists = []; complete = 0; drops = 0
for key in meta['blocks']:
    r, c = map(int, key.split('-')); here = trail[r * B:(r + 1) * B, c * B:(c + 1) * B]
    trails, counts = np.unique(here[here > 0], return_counts=True); sets = [crossed(t) for t in trails]
    share = {}
    for s, n in zip(sets, counts):
        for b in s: share[b] = share.get(b, 0) + int(n)
    share.pop(r * nc + c, None); total = int(counts.sum())
    keep = [b for b, n in sorted(share.items(), key=lambda q: (-q[1], q[0])) if n >= MIN_SHARE * total]
    lists.append([index[b] for b in keep])
    drops += total; complete += sum(int(n) for s, n in zip(sets, counts) if s <= {*keep, r * nc + c})
meta['next'] = lists
with open(f'{DIR}/meta.json', 'w') as f: json.dump(meta, f, ensure_ascii=False, separators=(',', ':'))
print(f'{sum(map(len, lists)) / len(lists):.1f} blocks per list, {complete / drops:.1%} of the droplets fully predicted')
