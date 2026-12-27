/**
 * Follows a droplet on the precomputed directions of public/flow/ (built by scripts/flow/flow.py,
 * which documents the format). Only the blocks crossed by the path are loaded.
 */
import { toLonLat, toUtm } from './projection';

export interface FlowMeta {
    x0: number;
    y0: number;
    cell: number;
    rows: number;
    cols: number;
    block: number;
    cutM: number;
    blocks: string[];
    names: string[];
}
export interface DropPath {
    /** Smoothed path, longitude / latitude, from the click to the coast. */
    coords: [number, number][];
    /** Distance from the start at each point (m). */
    dist: number[];
    /** Pieces of `coords` ([from, to] indices) that go through higher ground. */
    cuts: [number, number][];
    /** Named watercourses in the order the droplet reaches them. */
    names: string[];
}
export type LoadBlock = (key: string) => Promise<Uint8Array>;

// E SE S SW W NW N NE
const DR = [0, 1, 1, 1, 0, -1, -1, -1];
const DC = [1, 1, 0, -1, -1, -1, 0, 1];
const COAST = 8;
const SEA = 15;
/** Names carried by fewer cells than this are crossings or noise. */
const MIN_NAME_CELLS = 10;
/** Shorter cuts are details of the terrain model, not a real obstacle. */
const MIN_CUT_CELLS = 5;
/** A click this close to the coast (cells) still counts as on land. */
const SNAP = 4;

export class Flow {
    private readonly known: Set<string>;
    private readonly cache = new Map<string, Promise<Uint8Array>>();

    constructor(
        readonly meta: FlowMeta,
        private readonly load: LoadBlock,
    ) {
        this.known = new Set(meta.blocks);
    }

    private block(key: string): Promise<Uint8Array> {
        let b = this.cache.get(key);
        if (!b) {
            b = this.load(key);
            b.catch(() => this.cache.delete(key));
            this.cache.set(key, b);
        }
        return b;
    }

    private async cell(r: number, c: number): Promise<{ code: number; name: number }> {
        const { block: B, rows, cols } = this.meta;
        const key = `${Math.floor(r / B)}-${Math.floor(c / B)}`;
        if (r < 0 || c < 0 || r >= rows || c >= cols || !this.known.has(key)) return { code: SEA, name: 0 };
        const b = await this.block(key);
        const i = (r % B) * B + (c % B);
        return { code: b[i]!, name: b[i + B * B]! | (b[i + 2 * B * B]! << 8) };
    }

    private async landNear(r: number, c: number): Promise<[number, number] | null> {
        const around: [number, number, number][] = [];
        for (let a = -SNAP; a <= SNAP; a++) for (let b = -SNAP; b <= SNAP; b++) around.push([a * a + b * b, r + a, c + b]);
        around.sort((p, q) => p[0] - q[0]);
        for (const [, y, x] of around) if ((await this.cell(y, x)).code !== SEA) return [y, x];
        return null;
    }

    /** The path to the sea, or null when the point is not on the island. */
    async path(lon: number, lat: number): Promise<DropPath | null> {
        const { x0, y0, cell, rows, cols } = this.meta;
        const [x, y] = toUtm(lon, lat);
        const start = await this.landNear(Math.floor((y0 - y) / cell), Math.floor((x - x0) / cell));
        if (!start) return null;
        let [r, c] = start;
        const xy: [number, number][] = [];
        const cut: boolean[] = [];
        const runs: { name: number; cells: number }[] = [];
        for (let step = 0; ; step++) {
            if (step > rows * cols) throw new Error('loop in the flow directions');
            const { code, name } = await this.cell(r, c);
            const d = code & 15;
            if (d === SEA) break;
            xy.push([x0 + (c + 0.5) * cell, y0 - (r + 0.5) * cell]);
            cut.push((code & 16) !== 0);
            if (name) {
                const run = runs.find((q) => q.name === name);
                if (run) run.cells++;
                else runs.push({ name, cells: 1 });
            }
            if (d === COAST) break;
            r += DR[d]!;
            c += DC[d]!;
        }
        const smooth = smoothLine(xy);
        const dist = [0];
        for (let i = 1; i < smooth.length; i++) dist.push(dist[i - 1]! + Math.hypot(smooth[i]![0] - smooth[i - 1]![0], smooth[i]![1] - smooth[i - 1]![1]));
        const cuts: [number, number][] = [];
        cut.forEach((on, i) => {
            if (!on) return;
            const last = cuts.at(-1);
            // Pieces less than 5 cells apart belong to the same obstacle.
            if (last && i - last[1] <= 5) last[1] = Math.min(i + 1, cut.length - 1);
            else cuts.push([Math.max(0, i - 1), Math.min(i + 1, cut.length - 1)]);
        });
        return {
            coords: smooth.map(([a, b]) => toLonLat(a, b)),
            dist,
            cuts: cuts.filter(([a, b]) => b - a > MIN_CUT_CELLS),
            names: runs.filter((q) => q.cells >= MIN_NAME_CELLS).map((q) => this.meta.names[q.name]!),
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
