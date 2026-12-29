import { cpSync, createReadStream, existsSync, readFileSync } from 'node:fs';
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

/** HTML pieces of index.html made from the settings. */
const made: Record<string, string> = {
    links: [site.relief, ...site.sources].map((s) => `<a href="${s.url}">${s.label}</a>`).join(', '),
    route: site.route ?? `de ${site.stream.name} en rivière, jusqu’à ${site.water}`,
    goal: site.goal ?? site.water,
    creditsNote: site.credits ? `<p>${site.credits}</p>` : '',
};

/** Fills the {{field}} of index.html and serves the territory's flow data under /flow/. */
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
            server.middlewares.use('/flow', (req, res, next) => {
                const name = /^\/([\w-]+\.(?:bin|json))(?:\?|$)/.exec(req.url ?? '')?.[1];
                const file = name && join(home, 'flow', name);
                if (!file || !existsSync(file)) return next();
                createReadStream(file).pipe(res);
            });
        },
        closeBundle: () => cpSync(join(home, 'flow'), join(import.meta.dirname, out, 'flow'), { recursive: true }),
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
