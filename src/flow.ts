/**
 * Follows a droplet on the precomputed directions of territories/<id>/flow/ (built by scripts/flow/flow.py,
 * which documents the format). Only the blocks crossed by the path are needed; the ones it will
 * probably cross are asked for together (scripts/flow/predict.py), as each request can take long.
 */
import { toLonLat, toUtm, type Zone } from './projection';

export interface FlowMeta {
    /** UTM zone and hemisphere of the grid. Absent for La Réunion (40 south). */
    utm?: number;
    south?: boolean;
    x0: number;
    y0: number;
    cell: number;
    rows: number;
    cols: number;
    block: number;
    cutM: number;
    blocks: string[];
    names: string[];
    /** The names are those of the places crossed (districts, coves, ponds), not of watercourses. */
    places?: boolean;
    /** With `places`: the first names, this many, are watercourses all the same. */
    streams?: number;
    /** For each block, indices of the blocks its droplets usually cross. Absent from older copies in cache. */
    next?: number[][];
}
export interface DropPath {
    /** Smoothed path, longitude / latitude, from the click to the end. */
    coords: [number, number][];
    /** Distance from the start at each point (m). */
    dist: number[];
    /** Pieces of `coords` ([from, to] indices) that go through higher ground. */
    cuts: [number, number][];
    /** Named watercourses in the order the droplet reaches them. */
    names: string[];
    /** Whether it runs where the terrain model is a coarser one. */
    coarse: boolean;
    /** Cells crossed, as row * cols + col, on a complete path: the basins are found with them. */
    cells?: number[];
    /** Where it stops: the sea, or a pond almost at sea level; with its name (cove, pond) if the data give one. */
    end: { kind: 'sea' | 'pond'; name?: string };
}
export const zone = (m: FlowMeta): Zone => ({ utm: m.utm ?? 40, south: m.south ?? true });
export type LoadBlock = (key: string) => Promise<Uint8Array>;

// E SE S SW W NW N NE
const DR = [0, 1, 1, 1, 0, -1, -1, -1];
const DC = [1, 1, 0, -1, -1, -1, 0, 1];
const COAST = 8;
const POND = 9;
const SEA = 15;
const CUT = 16;
const COARSE = 32;
// The next numbers are for cells of 10 m and more; the grid of Saint-Barthélemy (2 m) counts five times as many.
/** Names carried by fewer cells than this are crossings or noise. */
const MIN_NAME_CELLS = 10;
/** Shorter cuts are details of the terrain model, not a real obstacle. */
const MIN_CUT_CELLS = 5;
/** A click this close to the coast (cells) still counts as on land. */
const SNAP = 4;

export class Flow {
    /** Position of each block in `meta.blocks`. */
    private readonly known: Map<string, number>;
    private readonly zone: Zone;
    /** Cells per 10 m, 1 on the coarser grids. */
    private readonly fine: number;
    private readonly loaded = new Map<string, Uint8Array>();
    private readonly cache = new Map<string, Promise<Uint8Array>>();

    constructor(
        readonly meta: FlowMeta,
        private readonly load: LoadBlock,
    ) {
        this.zone = zone(meta);
        this.fine = Math.max(1, Math.round(10 / meta.cell));
        this.known = new Map(meta.blocks.map((key, i) => [key, i]));
    }

    private block(key: string): Promise<Uint8Array> {
        let b = this.cache.get(key);
        if (!b) {
            b = this.load(key);
            b.then(
                (data) => this.loaded.set(key, data),
                () => this.cache.delete(key),
            );
            this.cache.set(key, b);
        }
        return b;
    }

    /** Asks for a block and, without waiting, for those that usually come after it. */
    private prefetch(key: string): void {
        const i = this.known.get(key);
        if (i === undefined) return;
        void this.block(key);
        for (const j of this.meta.next?.[i] ?? []) void this.block(this.meta.blocks[j]!);
    }

    private key(r: number, c: number): string {
        return `${Math.floor(r / this.meta.block)}-${Math.floor(c / this.meta.block)}`;
    }

    private async cell(r: number, c: number): Promise<{ code: number; name: number }> {
        const { block: B, rows, cols } = this.meta;
        const key = this.key(r, c);
        if (r < 0 || c < 0 || r >= rows || c >= cols || !this.known.has(key)) return { code: SEA, name: 0 };
        // Not predicted: the droplet went another way, whose next blocks are asked for as well.
        if (!this.cache.has(key)) this.prefetch(key);
        const b = this.loaded.get(key) ?? (await this.block(key));
        const i = (r % B) * B + (c % B);
        return { code: b[i]!, name: b[i + B * B]! | (b[i + 2 * B * B]! << 8) };
    }

    private async landNear(r: number, c: number): Promise<[number, number] | null> {
        const around: [number, number, number][] = [];
        const near = SNAP * this.fine;
        for (let a = -near; a <= near; a++) for (let b = -near; b <= near; b++) around.push([a * a + b * b, r + a, c + b]);
        around.sort((p, q) => p[0] - q[0]);
        for (const [, y, x] of around) if ((await this.cell(y, x)).code !== SEA) return [y, x];
        return null;
    }

    /**
     * The path to the sea (or to a low pond), or null when the point is not on the island. `onProgress` gets the path
     * known so far each time the droplet has to wait for a block.
     */
    async path(lon: number, lat: number, onProgress?: (p: DropPath) => void): Promise<DropPath | null> {
        const { x0, y0, cell, rows, cols } = this.meta;
        const [x, y] = toUtm(lon, lat, this.zone);
        const r0 = Math.floor((y0 - y) / cell);
        const c0 = Math.floor((x - x0) / cell);
        this.prefetch(this.key(r0, c0));
        const start = await this.landNear(r0, c0);
        if (!start) return null;
        let [r, c] = start;
        const xy: [number, number][] = [];
        const cells: number[] = [];
        const cut: boolean[] = [];
        const runs: { name: number; cells: number }[] = [];
        const end: DropPath['end'] = { kind: 'sea' };
        let coarse = false;
        for (let step = 0; ; step++) {
            if (step > rows * cols) throw new Error('loop in the flow directions');
            const key = this.key(r, c);
            if (onProgress && xy.length > 1 && this.known.has(key) && !this.loaded.has(key)) onProgress(this.describe(xy, cut, runs));
            const { code, name } = await this.cell(r, c);
            const d = code & 15;
            if (d === SEA) break;
            xy.push([x0 + (c + 0.5) * cell, y0 - (r + 0.5) * cell]);
            cells.push(r * cols + c);
            cut.push((code & CUT) !== 0);
            coarse ||= (code & COARSE) !== 0;
            if (d === POND) end.kind = 'pond';
            // With places, the last cell carries the name of the cove or of the pond.
            if (name && this.meta.places && (d === COAST || d === POND)) end.name = this.meta.names[name]!;
            else if (name) {
                const i = runs.findIndex((q) => q.name === name);
                if (i === -1) runs.push({ name, cells: 1 });
                else {
                    runs[i]!.cells++;
                    // Back in a river already followed: what came in between was the mouth of a tributary. Back in a
                    // district, the watercourses met since then have still been followed.
                    const streams = this.meta.streams ?? 0;
                    const later = name <= streams ? [] : runs.slice(i + 1).filter((q) => q.name <= streams);
                    runs.splice(i + 1, Infinity, ...later);
                }
            }
            if (d === COAST || d === POND) break;
            r += DR[d]!;
            c += DC[d]!;
        }
        return { cells, ...this.describe(xy, cut, runs), coarse, end };
    }

    private describe(xy: [number, number][], cut: boolean[], runs: { name: number; cells: number }[]): DropPath {
        const smooth = smoothLine(xy);
        const dist = [0];
        for (let i = 1; i < smooth.length; i++) dist.push(dist[i - 1]! + Math.hypot(smooth[i]![0] - smooth[i - 1]![0], smooth[i]![1] - smooth[i - 1]![1]));
        const cuts: [number, number][] = [];
        cut.forEach((on, i) => {
            if (!on) return;
            const last = cuts.at(-1);
            // Pieces less than 5 cells apart belong to the same obstacle.
            if (last && i - last[1] <= 5 * this.fine) last[1] = Math.min(i + 1, cut.length - 1);
            else cuts.push([Math.max(0, i - 1), Math.min(i + 1, cut.length - 1)]);
        });
        // The place where the droplet falls is told even when it leaves it at once.
        const told = (q: { cells: number }, i: number) => q.cells >= MIN_NAME_CELLS * this.fine || (this.meta.places && i === 0);
        return {
            coords: smooth.map(([a, b]) => toLonLat(a, b, this.zone)),
            dist,
            cuts: cuts.filter(([a, b]) => b - a > MIN_CUT_CELLS * this.fine),
            names: runs.filter(told).map((q) => this.meta.names[q.name]!),
            coarse: false,
            end: { kind: 'sea' },
        };
    }
}

/** Moving average over 5 points, ends kept: removes the 45° staircase of the grid. */
export function smoothLine(p: [number, number][]): [number, number][] {
    return p.map((_, i) => {
        const h = Math.min(2, i, p.length - 1 - i);
        let x = 0;
        let y = 0;
        for (let k = i - h; k <= i + h; k++) {
            x += p[k]![0];
            y += p[k]![1];
        }
        return [x / (2 * h + 1), y / (2 * h + 1)];
    });
}

export async function gunzip(data: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<Uint8Array> {
    return new Uint8Array(await new Response(data.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

export async function openFlow(base: string): Promise<Flow> {
    const get = async (file: string) => {
        const res = await fetch(`${base}/${file}`);
        if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
        return res;
    };
    const meta = (await (await get('meta.json')).json()) as FlowMeta;
    return new Flow(meta, async (key) => gunzip((await get(`${key}.bin`)).body!));
}
