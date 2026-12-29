import { cpSync, createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import type { Site } from './src/territory';

/** One site per territory: VITE_TERRITORY=gp npm run dev. */
const id = process.env.VITE_TERRITORY ?? 're';
const home = join(import.meta.dirname, 'territories', id);
if (!/^[a-z]+$/.test(id) || !existsSync(home)) throw new Error(`Unknown territory ${id}`);
const stream: Site['stream'] = { name: 'ravine', one: 'une ravine', all: 'des ravines' };
const site = { stream, ...JSON.parse(readFileSync(join(home, 'site.json'), 'utf8')) } as Site;

/** Where the flow data are published. The blocks stay a day in the browsers: new data need a new folder, never mixed with the old ones. */
const folder = site.flow.folder ?? 'flow';
if (!/^flow(-\d+)?$/.test(folder)) throw new Error(`Bad flow folder ${folder}`);
/** The same for the basins. */
const basins = site.basins?.folder ?? 'basins';
if (!/^basins(-\d+)?$/.test(basins)) throw new Error(`Bad basins folder ${basins}`);
const size = (km2: number) => (km2 < 1 ? `${Math.round(km2 * 100)} ha` : `${km2} km²`);

/** HTML pieces of index.html made from the settings. */
const made: Record<string, string> = {
    links: [site.relief, ...site.sources].map((s) => `<a href="${s.url}">${s.label}</a>`).join(', '),
    route: site.route ?? `de ${site.stream.name} en rivière, jusqu’à ${site.water}`,
    goal: site.goal ?? site.water,
    pipes: site.flow.underground
        ? 'Les passages souterrains connus de la BD TOPO sont suivis, mais ni l’infiltration, ni les autres canalisations, ni les crues ne sont prises en compte.'
        : 'Ni l’infiltration, ni les canalisations, ni les crues ne sont prises en compte.',
    basinsNote: site.basins
        ? `<p>Les bassins versants suivent les mêmes pentes. Seuls ceux de ${size(site.basins.minKm2)} et plus sont distingués : les petits versants côtiers sont regroupés, en hachures.</p>`
        : '',
    creditsNote: site.credits ? `<p>${site.credits}</p>` : '',
};

/** Fills the {{field}} of index.html and serves the territory's flow data under /flow/ (or `flow.folder`). */
function territory(): Plugin {
    let out = 'dist';
    return {
        name: 'territory',
        configResolved: (c) => void (out = c.build.outDir),
        transformIndexHtml: {
            order: 'pre',
            handler: (html) =>
                html.replace(/\{\{([\w.]+)\}\}/g, (_, path: string) => {
                    const v = path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], { ...site, ...made });
                    if (v === undefined) throw new Error(`index.html: no ${path} in ${id}/site.json`);
                    return String(v);
                }),
        },
        configureServer(server) {
            server.middlewares.use(`/${folder}`, (req, res, next) => {
                const name = /^\/([\w-]+\.(?:bin|json))(?:\?|$)/.exec(req.url ?? '')?.[1];
                const file = name && join(home, 'flow', name);
                if (!file || !existsSync(file)) return next();
                createReadStream(file).pipe(res);
            });
            // PMTiles are read by ranges.
            server.middlewares.use(`/${basins}`, (req, res, next) => {
                const name = /^\/([\w-]+\.(?:pmtiles|json))(?:\?|$)/.exec(req.url ?? '')?.[1];
                const file = name && join(home, 'basins', name);
                if (!file || !existsSync(file)) return next();
                const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
                if (!range) return void createReadStream(file).pipe(res);
                const last = Math.min(Number(range[2]), statSync(file).size - 1);
                res.writeHead(206, { 'content-range': `bytes ${range[1]}-${last}/${statSync(file).size}`, 'content-length': last - Number(range[1]) + 1 });
                createReadStream(file, { start: Number(range[1]), end: last }).pipe(res);
            });
        },
        closeBundle: () => {
            cpSync(join(home, 'flow'), join(import.meta.dirname, out, folder), { recursive: true });
            if (site.basins) cpSync(join(home, 'basins'), join(import.meta.dirname, out, basins), { recursive: true });
        },
    };
}

export default defineConfig({
    plugins: [territory()],
    define: { __SITE__: JSON.stringify(site) },
    // Any localhost port is allowed by the CORS rules of tiles.sysdev.re.
    server: { port: 5184 },
    build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 2000 },
    worker: { format: 'es' },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
