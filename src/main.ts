import './styles.css';
import { Basins } from './basins';
import { elevations } from './elevation';
import { openFlow, type DropPath } from './flow';
import { fr, length } from './format';
import { RavineMap } from './map';
import { profile } from './profile';
import { SITE } from './territory';

const result = document.getElementById('result')!;
let flow: ReturnType<typeof openFlow> | null = null;
/** The index is read once; a failed read is tried again on the next click. */
function getFlow() {
    flow ??= openFlow(`/${SITE.flow.folder ?? 'flow'}`).catch((e: unknown) => {
        flow = null;
        throw e;
    });
    return flow;
}
const view = new RavineMap(document.getElementById('map')!, (lon, lat) => void drop(lon, lat));
const basins = SITE.basins ? new Basins(view, SITE.basins) : null;
let turn = 0;
// Ready before the first click; a failure is reported by the click, which tries again.
getFlow().catch(() => {});

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Where rain mostly soaks into the ground: lava, limestone. */
const infiltration = ([lon, lat]: [number, number]) => SITE.infiltration.find(({ box: [w, s, e, n] }) => lon > w && lon < e && lat > s && lat < n)?.note;

async function drop(lon: number, lat: number): Promise<void> {
    const mine = ++turn;
    await view.ready;
    if (mine !== turn) return;
    view.mark(lon, lat);
    basins?.droplet(null);
    result.innerHTML = '<p>La goutte cherche son chemin…</p>';
    try {
        const { meta } = await getFlow();
        const p = await (await getFlow()).path(lon, lat, (part) => {
            if (mine !== turn) return;
            view.show(part, false);
            const at = part.names.at(-1);
            result.innerHTML = `<p>${at ? `${meta.places ? 'La goutte traverse' : 'La goutte suit'} : <strong>${esc(at)}</strong>` : 'La goutte descend la pente'}… ${length(part.dist.at(-1)!)} parcourus</p>`;
        });
        if (mine !== turn) return;
        if (!p) {
            view.clear();
            history.replaceState(null, '', location.pathname);
            result.innerHTML = `<p>Ce point n’est pas sur ${SITE.land}. Touchez la terre ferme pour y faire tomber une goutte.</p>`;
            return;
        }
        history.replaceState(null, '', `#${lat.toFixed(5)},${lon.toFixed(5)}`);
        view.show(p);
        describe(p);
        basins?.droplet(p);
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
    const pond = p.end.kind === 'pond';
    // "Étang Saint-Jean" says it, "Grande Saline" does not.
    const water = p.end.name && !/étang|pond|lagoon/i.test(p.end.name) ? `Étang : ${p.end.name}` : p.end.name;
    const last = pond ? (water ?? 'Un petit étang') : p.end.name ? `${SITE.sea} : ${p.end.name}` : SITE.sea;
    const steps = p.names.length || p.end.name || pond
        ? `<ol class="steps">${p.names.map((n) => `<li>${esc(n)}</li>`).join('')}<li class="sea">${esc(last)}</li></ol>`
        : `<p>La goutte rejoint ${SITE.water} sans passer par ${SITE.stream.one} qui porte un nom.</p>`;
    const facts = [`<div><dt>Distance</dt><dd>${length(total)}</dd></div>`, `<div><dt>Altitude de départ</dt><dd>${z ? `${fr(z[0]!)} m` : '…'}</dd></div>`].join('');
    const notes: string[] = [];
    if (pond) notes.push(`La goutte s’arrête dans cet étang : son eau est presque au niveau de la mer (moins de ${SITE.flow.ponds!.below} m au-dessus).`);
    if (p.cuts.length)
        notes.push(SITE.cutNote ?? 'En pointillés, le tracé traverse un obstacle : rebord de cratère, remblai de route… En réalité, l’eau s’y infiltre, s’y accumule ou passe dessous.');
    if (p.coarse && SITE.coarseNote) notes.push(SITE.coarseNote);
    const soaks = infiltration(p.coords[0]!);
    if (soaks) notes.push(soaks);
    result.innerHTML = `${steps}<dl>${facts}</dl><div class="profile"></div>${notes.map((n) => `<p class="note">${n}</p>`).join('')}`;
    if (!z) return;
    const chart = profile(p, z, view);
    const place = result.querySelector('.profile')!;
    if (chart) place.replaceWith(chart);
    else place.remove();
}

function fromHash(): void {
    const m = /^#(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(location.hash);
    if (m) void drop(Number(m[2]), Number(m[1]));
}
window.addEventListener('hashchange', fromHash);
fromHash();
