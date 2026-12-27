import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Flow, type FlowMeta } from './flow';
import { toLonLat, toUtm } from './projection';

const dir = new URL('../public/flow/', import.meta.url);
const meta = JSON.parse(readFileSync(new URL('meta.json', dir), 'utf8')) as FlowMeta;
const flow = new Flow(meta, async (k) => new Uint8Array(gunzipSync(readFileSync(new URL(`${k}.bin`, dir)))));

describe('projection (reference: PROJ)', () => {
    it.each([
        [55.45, -20.88, 338767.16736, 7690355.57236],
        [55.2167, -21.03, 314678.43857, 7673496.99277],
        [55.8367, -21.15, 379214.63422, 7660808.84382],
    ])('%f %f', (lon, lat, x, y) => {
        const p = toUtm(lon, lat);
        expect(p[0]).toBeCloseTo(x, 2);
        expect(p[1]).toBeCloseTo(y, 2);
        const q = toLonLat(x, y);
        expect(q[0]).toBeCloseTo(lon, 7);
        expect(q[1]).toBeCloseTo(lat, 7);
    });
});

describe('droplet', () => {
    it('is null at sea', async () => {
        expect(await flow.path(55.2, -21.4)).toBeNull();
        expect(await flow.path(2.35, 48.85)).toBeNull();
    });
    it('follows the named rivers from the cirques', async () => {
        // La Nouvelle (Mafate), Cilaos, Hell-Bourg (Salazie)
        expect((await flow.path(55.4213, -21.0805))!.names).toContain('Rivière des Galets');
        expect((await flow.path(55.4717, -21.1343))!.names).toContain('Bras de Cilaos');
        expect((await flow.path(55.5203, -21.0653))!.names).toContain('Rivière du Mât');
    });
    it('flags the closed crater of the volcano', async () => {
        const p = (await flow.path(55.7135, -21.2445))!;
        expect(p.cuts.length).toBeGreaterThan(0);
    });
    it('loads the predicted blocks together and shows the path as it grows', async () => {
        // Each load waits for the previous wave: the number of waves is the number of round trips.
        const walk = async (m: FlowMeta) => {
            let waves = 0;
            let wave: Promise<void> | null = null;
            const slow = new Flow(m, async (k) => {
                wave ??= new Promise((done) => setTimeout(() => { waves++; wave = null; done(); }, 5));
                await wave;
                return new Uint8Array(gunzipSync(readFileSync(new URL(`${k}.bin`, dir))));
            });
            const parts: number[] = [];
            const p = (await slow.path(55.4717, -21.1343, (q) => parts.push(q.coords.length)))!;
            return { waves, parts, p };
        };
        const one = await walk({ ...meta, next: undefined });
        const all = await walk(meta);
        expect(all.p).toEqual(one.p);
        expect(one.waves).toBeGreaterThan(5);
        expect(all.waves).toBeLessThanOrEqual(2);
        expect(one.parts.length).toBe(one.waves - 1);
        expect(one.parts).toEqual([...one.parts].sort((a, b) => a - b));
        expect(one.parts.at(-1)).toBeLessThan(one.p.coords.length);
    });
    it('reaches the coast from everywhere', async () => {
        let land = 0;
        for (let lon = 55.22; lon < 55.84; lon += 0.02)
            for (let lat = -21.38; lat < -20.87; lat += 0.02) {
                const p = await flow.path(lon, lat);
                if (!p) continue;
                land++;
                const [x, y] = toUtm(...p.coords.at(-1)!);
                const r = Math.floor((meta.y0 - y) / 10);
                const c = Math.floor((x - meta.x0) / 10);
                let sea = false;
                for (let a = -1; a <= 1; a++)
                    for (let b = -1; b <= 1; b++) {
                        const key = `${Math.floor((r + a) / 256)}-${Math.floor((c + b) / 256)}`;
                        const code = meta.blocks.includes(key) ? (await flow['block'](key))[((r + a) % 256) * 256 + ((c + b) % 256)]! : 15;
                        if (code === 15) sea = true;
                    }
                expect(sea, `${lon} ${lat}`).toBe(true);
            }
        expect(land).toBeGreaterThan(450);
    }, 60_000);
});
