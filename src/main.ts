import './styles.css';
import { elevations } from './elevation';
import { openFlow, type DropPath } from './flow';
import { RavineMap } from './map';

const result = document.getElementById('result')!;
let flow: ReturnType<typeof openFlow> | null = null;
/** The index is read once; a failed read is tried again on the next click. */
function getFlow() {
    flow ??= openFlow('/flow').catch((e: unknown) => {
        flow = null;
        throw e;
    });
    return flow;
}
const view = new RavineMap(document.getElementById('map')!, (lon, lat) => void drop(lon, lat));
let turn = 0;
// Ready before the first click; a failure is reported by the click, which tries again.
getFlow().catch(() => {});

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const fr = (v: number, digits = 0) => v.toLocaleString('fr-FR', { maximumFractionDigits: digits });
const length = (m: number) => (m < 1000 ? `${fr(Math.round(m / 10) * 10)} m` : `${fr(m / 1000, 1)} km`);

/** Around the Piton de la Fournaise, rain mostly soaks into the lava. */
const onVolcano = ([lon, lat]: [number, number]) => lon > 55.67 && lat < -21.19 && lat > -21.3;

async function drop(lon: number, lat: number): Promise<void> {
    const mine = ++turn;
    await view.ready;
    if (mine !== turn) return;
    view.mark(lon, lat);
    result.innerHTML = '<p>La goutte cherche son chemin…</p>';
    try {
        const p = await (await getFlow()).path(lon, lat, (part) => {
            if (mine !== turn) return;
            view.show(part, false);
            const at = part.names.at(-1);
            result.innerHTML = `<p>${at ? `La goutte suit : <strong>${esc(at)}</strong>` : 'La goutte descend la pente'}… ${length(part.dist.at(-1)!)} parcourus</p>`;
        });
        if (mine !== turn) return;
        if (!p) {
            view.clear();
            history.replaceState(null, '', location.pathname);
            result.innerHTML = '<p>Ce point n’est pas sur l’île. Touchez la terre ferme pour y faire tomber une goutte.</p>';
            return;
        }
        history.replaceState(null, '', `#${lat.toFixed(5)},${lon.toFixed(5)}`);
        view.show(p);
        describe(p);
        // The elevations are a complement: the path stays if they cannot be read.
        const z = await elevations(p.coords).catch(() => null);
        if (mine === turn && z) describe(p, z);
    } catch (e) {
        if (mine !== turn) return;
        console.error(e);
        view.clear();
        result.innerHTML = '<p class="error">Le tracé n’a pas pu être chargé. Vérifiez votre connexion, puis touchez à nouveau la carte.</p>';
    }
}

function describe(p: DropPath, z?: number[]): void {
    const total = p.dist.at(-1)!;
    const steps = p.names.length
        ? `<ol class="steps">${p.names.map((n) => `<li>${esc(n)}</li>`).join('')}<li class="sea">Océan Indien</li></ol>`
        : '<p>La goutte rejoint l’océan sans passer par une ravine qui porte un nom.</p>';
    const facts = [`<div><dt>Distance</dt><dd>${length(total)}</dd></div>`, `<div><dt>Altitude de départ</dt><dd>${z ? `${fr(z[0]!)} m` : '…'}</dd></div>`].join('');
    const notes: string[] = [];
    if (p.cuts.length)
        notes.push('En pointillés, le tracé traverse un obstacle : rebord de cratère, remblai de route… En réalité, l’eau s’y infiltre, s’y accumule ou passe dessous.');
    if (onVolcano(p.coords[0]!)) notes.push('Autour du volcan, la pluie s’infiltre surtout dans la lave : ce tracé est théorique.');
    result.innerHTML = `${steps}<dl>${facts}</dl>${z ? profile(p, z) : '<div class="profile"></div>'}${notes.map((n) => `<p class="note">${n}</p>`).join('')}`;
}

/** Elevation profile, from the click (left) to the sea (right). */
function profile(p: DropPath, z: number[]): string {
    const total = p.dist.at(-1)!;
    if (total < 50) return '';
    const W = 320;
    const H = 72;
    const top = Math.max(10, ...z);
    const every = Math.max(1, Math.floor(z.length / 300));
    const pts = z.flatMap((v, i) => (i % every === 0 || i === z.length - 1 ? [`${((p.dist[i]! / total) * W).toFixed(1)},${(H - (v / top) * (H - 4)).toFixed(1)}`] : []));
    return `<figure class="profile"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Profil d’altitude, de ${fr(z[0]!)} m au niveau de la mer"><polygon points="0,${H} ${pts.join(' ')} ${W},${H}"/><polyline points="${pts.join(' ')}"/></svg><figcaption><span>Départ</span><span>Océan</span></figcaption></figure>`;
}

function fromHash(): void {
    const m = /^#(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(location.hash);
    if (m) void drop(Number(m[2]), Number(m[1]));
}
window.addEventListener('hashchange', fromHash);
fromHash();
