// Screenshots at 1280 and 390 px into screens/: home, a click, a closed crater, 3D.
// Usage: npm run dev (other terminal), then npm run screens; BASE=https://ma-ravine.sysdev.re for production.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.BASE ?? 'http://localhost:5184';
const PAGES = { home: '', mafate: '#-21.08050,55.42130', volcan: '#-21.24450,55.71350', relief: '#-21.13430,55.47170' };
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
        const file = `screens/${name}-${width}-${colorScheme}.png`;
        await page.screenshot({ path: file });
        console.log(file, (await page.locator('#result').innerText()).replace(/\s+/g, ' ').slice(0, 160));
        await page.close();
    }
}
await browser.close();
