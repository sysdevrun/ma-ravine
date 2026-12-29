import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Flow, zone, type FlowMeta } from './flow';
import { toLonLat, toUtm } from './projection';
import type { Site } from './territory';

const root = new URL('../territories/', import.meta.url);
const read = (id: string) => (k: string) => new Uint8Array(gunzipSync(readFileSync(new URL(`${id}/flow/${k}.bin`, root))));
function open(id: string) {
    const meta = JSON.parse(readFileSync(new URL(`${id}/flow/meta.json`, root), 'utf8')) as FlowMeta;
    const site = JSON.parse(readFileSync(new URL(`${id}/site.json`, root), 'utf8')) as Site;
    return { meta, site, flow: new Flow(meta, async (k) => read(id)(k)) };
}
const all = readdirSync(root).filter((id) => existsSync(new URL(`${id}/flow/meta.json`, root)));

describe('projection (reference: PROJ)', () => {
    it.each([
        [55.45, -20.88, 338767.16736, 7690355.57236, 40, true],
        [55.2167, -21.03, 314678.43857, 7673496.99277, 40, true],
        [55.8367, -21.15, 379214.63422, 7660808.84382, 40, true],
        [-61.66, 16.04, 643351.29663, 1773823.20005, 20, false],
        [-61.02, 14.65, 713244.34159, 1620547.1861, 20, false],
        [45.15, -12.8, 516279.14789, 8584976.63442, 38, true],
        [-54, 3, 166476.93299, 332050.47474, 22, false],
        [-52.3, 4.9, 355855.43844, 541750.16356, 22, false],
        [9.15, 42.3, 512364.12419, 4683096.64724, 32, false],
        [-62.85, 17.9, 515888.33435593, 1979128.37967587, 20, false],
        [8.6, 41.4, 466563.5514, 4583239.58894, 32, false],
    ])('%f %f', (lon, lat, x, y, utm, south) => {
        const z = { utm, south };
        const p = toUtm(lon, lat, z);
        expect(p[0]).toBeCloseTo(x, 2);
        expect(p[1]).toBeCloseTo(y, 2);
        const q = toLonLat(x, y, z);
        expect(q[0]).toBeCloseTo(lon, 7);
        expect(q[1]).toBeCloseTo(lat, 7);
    });
});

describe('droplet in La Réunion', () => {
    const { meta, flow } = open('re');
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
    it('follows the ravines below the ground', async () => {
        // Under the centre of Saint-André: the droplet no longer runs through the streets to the coast.
        const p = (await flow.path(55.6259, -20.9769))!;
        expect(p.names).toEqual(['Ravine Sèche', 'Grande Rivière Saint-Jean']);
        // Under the runway of the airport, to the mouth.
        expect((await flow.path(55.5185, -20.9139))!.names).toContain('Ravine de la Mare');
        // Below a fork: the water stays in the Ravine des Cabris.
        expect((await flow.path(55.4705, -21.2775))!.names).toContain('Ravine des Cabris');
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
                return read('re')(k);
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
});

describe('known rivers of the other territories', () => {
    it.each([
        ['gp', 'Bras David', 16.17, -61.7, 'Grande Rivière à Goyaves'],
        ['gp', 'Soufrière', 16.04, -61.67, 'Rivière des Pères'],
        ['mq', 'Pelée', 14.8, -61.15, 'la Roxelane'],
        ['mq', 'Saint-Joseph', 14.7, -61.03, 'la Lézarde'],
        ['yt', 'Combani', -12.78, 45.14, 'Mro wa Ourovéni'],
        ['gf', 'Camopi', 3.17, -52.34, 'l\'Oyapock'],
        ['gf', 'Maripasoula', 3.64, -54.03, 'le Maroni'],
        ['corsica', 'Lac de Melo', 42.215, 9.03, 'le Tavignano'],
        ['corsica', 'Asco', 42.45, 9.03, 'le Golo'],
        ['corsica', 'Levie', 41.7, 9.12, 'Rivière u Rizzanese'],
        // The terrain model has no elevation there: filled.
        ['corsica', 'Calacuccia', 42.335, 9.01, 'le Golo'],
        ['mu', 'Black River Gorges', -20.4, 57.43, 'Black River'],
        ['mu', 'Grand Bassin', -20.417, 57.492, 'Rivière Savanne'],
        ['mu', 'Moka', -20.23, 57.55, 'Grand River North West'],
        ['mu', 'Bras d’Eau', -20.27, 57.66, 'Grand River South East'],
        ['gf', 'Régina', 4.31, -52.13, 'l\'Approuague'],
    ])('%s, %s', async (id, _place, lat, lon, river) => {
        expect((await open(id).flow.path(lon, lat))!.names).toContain(river);
    });
});

describe('drainage basins', () => {
    type Table = { bassins: Record<string, [string, number, number, number]>; sous: Record<string, [number, number, number, number, string, number, number]> };
    it.each(all.filter((id) => open(id).site.basins))('%s: the droplets stay in their basin', async (id) => {
        const { meta, flow } = open(id);
        const table = JSON.parse(readFileSync(new URL(`${id}/basins/table.json`, root), 'utf8')) as Table;
        const byEnd = new Map(Object.entries(table.sous).filter(([, s]) => s[5] >= 0).map(([i, s]) => [s[5], Number(i)]));
        const { x0, y0, cell, rows, cols } = meta;
        let seed = 7;
        const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        let followed = 0;
        for (let n = 0; n < 4000 && followed < 60; n++) {
            const p = await flow.path(...toLonLat(x0 + random() * cols * cell, y0 - random() * rows * cell, zone(meta)));
            const crossed = (p?.cells ?? []).map((c) => byEnd.get(c)).filter((s) => s !== undefined);
            if (!crossed.length) continue;
            followed++;
            // Each reach flows into the next one, and the last one ends in the basin's sea or pond.
            crossed.forEach((s, i) => expect(table.sous[s]![1] === crossed[i + 1] || i === crossed.length - 1).toBe(true));
            expect(new Set(crossed.map((s) => table.sous[s]![0])).size).toBe(1);
            expect(table.bassins[table.sous[crossed[0]!]![0]]![2]).toBe(p!.end.kind === 'pond' ? 2 : 0);
        }
        expect(followed).toBeGreaterThan(10);
    });
});

describe('Saint-Barthélemy: low ponds and places', () => {
    const { flow } = open('bl');
    it.each([
        ['Lurin', 17.893, -62.84, 'Lurin', 'pond', 'Étang Saint-Jean'],
        ['north of Grande Saline', 17.897, -62.8255, 'La Grande Saline', 'pond', 'Grande Saline'],
        ['above Grand Cul-de-Sac', 17.905, -62.804, 'Grand Cul-de-Sac', 'pond', 'Grand Étang'],
        // The pond is close, but the water of this side goes to the beach.
        ['east of Saint-Jean', 17.8985, -62.834, 'Saint-Jean', 'sea', 'Baie de Saint-Jean'],
        ['Vitet', 17.905, -62.811, 'Vitet', 'sea', 'Anse de Marigot'],
        ['Gustavia', 17.897, -62.8485, 'Gustavia', 'sea', 'Rade de Gustavia'],
    ])('%s', async (_place, lat, lon, first, kind, name) => {
        const p = (await flow.path(lon, lat))!;
        expect(p.names[0]).toBe(first);
        expect(p.end).toEqual({ kind, name });
    });
    it('starts and ends in the pond when the droplet falls in it', async () => {
        const p = (await flow.path(-62.838, 17.9004))!;
        expect(p.end).toEqual({ kind: 'pond', name: 'Étang Saint-Jean' });
        expect(p.coords.length).toBe(1);
    });
    it('knows no pond elsewhere', async () => {
        expect((await open('gp').flow.path(-61.7, 16.17))!.end).toEqual({ kind: 'sea' });
    });
});

describe('Saint-Martin: ravines, places and both sides of the border', () => {
    const { flow } = open('sxm');
    it.each([
        ['below Pic Paradis', 18.076, -63.052, 'Ravine du Colombier', false, 'sea', 'Anse des Pères'],
        // From the Dutch side, across the edge of the fine terrain model, to the French one.
        ['Defiance', 18.04743, -63.03283, 'Ravine du Quartier', true, 'pond', 'Étang aux Poissons'],
        ['Saint Peters', 18.05542, -63.07262, "Mary's Fancy", true, 'pond', 'Freshwater Pond'],
        ['Philipsburg', 18.033, -63.037, "Upper Prince's Quarter", true, 'pond', 'Great Salt Pond'],
        ['Cole Bay', 18.04347, -63.08006, 'Cole Bay', true, 'pond', 'Simpson Bay Lagoon'],
    ])('%s', async (_place, lat, lon, through, coarse, kind, name) => {
        const p = (await flow.path(lon, lat))!;
        expect(p.names).toContain(through);
        expect(p.coarse).toBe(coarse);
        expect(p.end).toEqual({ kind, name });
    });
});

describe.each(all)('territory %s', (id) => {
    const { meta, site, flow } = open(id);
    it('has flow data that match its settings', () => {
        expect(meta.cell).toBe(site.cell);
        expect(meta.next?.length).toBe(meta.blocks.length);
    });
    it('reaches the coast, or a low pond, from everywhere', async () => {
        const [[w, s], [e, n]] = site.bounds;
        // Fewer droplets where the paths are long (Guyane).
        const steps = meta.cell > 10 ? 12 : 30;
        let land = 0;
        for (let i = 1; i < steps; i++)
            for (let j = 1; j < steps; j++) {
                const lon = w + ((e - w) * i) / steps;
                const lat = s + ((n - s) * j) / steps;
                const p = await flow.path(lon, lat);
                if (!p) continue;
                land++;
                const [x, y] = toUtm(...p.coords.at(-1)!, zone(meta));
                const r = Math.floor((meta.y0 - y) / meta.cell);
                const c = Math.floor((x - meta.x0) / meta.cell);
                if (p.end.kind === 'pond') {
                    expect(site.flow.ponds).toBeDefined();
                    expect((await flow['cell'](r, c)).code & 15).toBe(9);
                    continue;
                }
                let sea = false;
                for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) sea ||= ((await flow['cell'](r + a, c + b)).code & 15) === 15;
                expect(sea, `${lon} ${lat}`).toBe(true);
            }
        expect(land).toBeGreaterThan(steps * steps * 0.15);
    }, 120_000);
});
