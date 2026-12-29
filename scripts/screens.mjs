// Screenshots at 1280 and 390 px into screens/: home, two droplets, 3D. VITE_TERRITORY as for the dev server.
// Usage: npm run dev (other terminal), then npm run screens; BASE=https://ma-ravine.sysdev.re for production.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.BASE ?? 'http://localhost:5184';
const id = process.env.VITE_TERRITORY ?? 're';
// The first droplet is also shown in 3D.
const DROPS = {
    re: { mafate: '#-21.08050,55.42130', volcan: '#-21.24450,55.71350' },
    gp: { soufriere: '#16.04000,-61.67000', grandsfonds: '#16.24000,-61.47000' },
    mq: { pelee: '#14.80000,-61.15000', lamentin: '#14.66000,-60.98000' },
    yt: { combani: '#-12.78000,45.14000', sud: '#-12.95000,45.13000' },
    gf: { saul: '#3.62000,-53.21000', maripasoula: '#3.64000,-54.03000' },
    mu: { curepipe: '#-20.32000,57.52000', chamarel: '#-20.42000,57.39000' },
    corsica: { corte: '#42.21500,9.04000', bavella: '#41.80000,9.22000' },
    sxm: { paradis: '#18.07600,-63.05200', orleans: '#18.04743,-63.03283', saintpeters: '#18.05542,-63.07262' },
    bl: { lurin: '#17.89300,-62.84000', saline: '#17.89700,-62.82550', vitet: '#17.90500,-62.81100' },
}[id];
const PAGES = { home: '', ...DROPS, relief: Object.values(DROPS)[0] };
mkdirSync('screens', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (const [width, height, colorScheme] of [[1280, 850, 'light'], [390, 844, 'light'], [390, 844, 'dark']]) {
    for (const [name, hash] of Object.entries(PAGES)) {
        const page = await browser.newPage({ viewport: { width, height }, colorScheme });
        page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(`[${name}] ${m.text()}`));
        page.on('pageerror', (e) => console.log(`[${name}] ${e.message}`));
        await page.goto(`${BASE}/${hash}`);
        if (hash) await page.waitForSelector('.profile polyline', { timeout: 60_000 });
        if (name === 'relief') await page.click('.relief');
        await page.waitForTimeout(16000);
        const file = `screens/${id}-${name}-${width}-${colorScheme}.png`;
        await page.screenshot({ path: file });
        console.log(file, (await page.locator('#result').innerText()).replace(/\s+/g, ' ').slice(0, 160));
        await page.close();
    }
}
await browser.close();
