/** Ground elevation along a path, read from the Terrain-RGB tiles already used by the map. */
import { terrainArchive } from './map';
import { SITE } from './territory';

/** Zoom 12, about 18 m per pixel at the island's latitude; 4.5 m along the paths of a fine grid. */
const Z = SITE.cell < 10 ? 14 : 12;
/** Points averaged on each side: the pixels are wider than a ravine bed. */
const HALF = SITE.cell < 10 ? 5 : 2;
const SIZE = 512;
const tiles = new Map<string, Promise<Uint8ClampedArray | null>>();

async function decode(x: number, y: number): Promise<Uint8ClampedArray | null> {
    const t = await terrainArchive.getZxy(Z, x, y);
    if (!t) return null;
    const img = await createImageBitmap(new Blob([t.data]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, SIZE, SIZE);
    return ctx.getImageData(0, 0, SIZE, SIZE).data;
}

export async function elevations(coords: [number, number][]): Promise<number[]> {
    const raw = await Promise.all(
        coords.map(async ([lon, lat]) => {
            const s = Math.sin((lat * Math.PI) / 180);
            const fx = ((lon + 180) / 360) * 2 ** Z;
            const fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** Z;
            const x = Math.floor(fx);
            const y = Math.floor(fy);
            const key = `${x}/${y}`;
            let tile = tiles.get(key);
            if (!tile) {
                tile = decode(x, y);
                tile.catch(() => tiles.delete(key));
                tiles.set(key, tile);
            }
            const d = await tile;
            if (!d) return 0;
            const i = (Math.floor((fy - y) * SIZE) * SIZE + Math.floor((fx - x) * SIZE)) * 4;
            return Math.max(0, -10000 + (d[i]! * 65536 + d[i + 1]! * 256 + d[i + 2]!) * 0.1);
        }),
    );
    return raw.map((_, i) => {
        const w = raw.slice(Math.max(0, i - HALF), i + HALF + 1);
        return w.reduce((a, b) => a + b, 0) / w.length;
    });
}
