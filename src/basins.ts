/**
 * The drainage basins, computed from the same flow data as the paths (scripts/flow/basins.py, which documents the files) and shown on
 * demand: nothing is loaded before the switch is turned on.
 */
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl';
import type { DropPath } from './flow';
import type { RavineMap } from './map';
import { SITE, type Site } from './territory';

interface Table {
    /** Name, km², kind (BASIN, COAST, LOW_POND), 1 if it goes on beyond the data. */
    bassins: Record<string, [string, number, number, number]>;
    /** Basin, sub-basin it flows into (0: none), km², km² with all that is upstream, name, last cell (-1: no reach), 1 if cut upstream. */
    sous: Record<string, [number, number, number, number, string, number, number]>;
}
const COAST = 1;
const LOW_POND = 2;
const COLORS = ['#d95f4c', '#3f7fbf', '#e3a62f', '#8a5fb0', '#3f9f86', '#c76a9f'];
const RIDGE = '#4d260a';
const $ = (id: string) => document.getElementById(id)!;
const number = (x: number) => x.toLocaleString('fr-FR', { maximumFractionDigits: x < 10 ? 1 : 0 });
const area = (km2: number) => (km2 < 1 ? `${number(km2 * 100)} ha` : `${number(km2)} km²`);
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export class Basins {
    private on = false;
    private ridges = false;
    private sub = false;
    private table?: Table;
    /** Sub-basin of each last cell. */
    private readonly byEnd = new Map<number, number>();
    private path: DropPath | null = null;
    private turn = 0;

    private readonly base: string;

    constructor(
        private readonly view: RavineMap,
        private readonly settings: NonNullable<Site['basins']>,
    ) {
        this.base = new URL(`/${settings.folder ?? 'basins'}/`, location.href).href;
        $('basins').hidden = false;
        $('bv').onclick = () => void this.toggle();
        $('bv-fill').onclick = () => this.set({ ridges: false });
        $('bv-ridge').onclick = () => this.set({ ridges: true });
        $('bv-sub').onclick = () => this.set({ sub: !this.sub });
    }

    /** The droplet whose basin stands out; null while it looks for its way. */
    droplet(p: DropPath | null): void {
        this.path = p;
        if (this.on) void this.select();
    }

    private set(o: { ridges?: boolean; sub?: boolean }): void {
        this.ridges = o.ridges ?? this.ridges;
        this.sub = o.sub ?? this.sub;
        this.draw();
        void this.select();
    }

    private async toggle(): Promise<void> {
        const info = $('bv-info');
        this.on = !this.on;
        $('bv').setAttribute('aria-checked', String(this.on));
        $('bv-options').hidden = info.hidden = !this.on;
        if (this.on && !this.table) {
            info.textContent = 'Chargement des bassins…';
            try {
                const [res] = await Promise.all([fetch(`${this.base}table.json`), this.view.ready]);
                if (!res.ok) throw new Error(`table.json: HTTP ${res.status}`);
                const table = (await res.json()) as Table;
                if (!this.table) {
                    this.table = table;
                    for (const [id, s] of Object.entries(table.sous)) if (s[5] >= 0) this.byEnd.set(s[5], Number(id));
                    this.addLayers();
                }
            } catch (e) {
                console.error(e);
                this.on = false;
                $('bv').setAttribute('aria-checked', 'false');
                $('bv-options').hidden = true;
                info.textContent = 'Les bassins n’ont pas pu être chargés. Vérifiez votre connexion, puis réessayez.';
                return;
            }
        }
        if (!this.table) return;
        this.draw();
        void this.select();
    }

    private addLayers(): void {
        const { map } = this.view;
        const n = 12;
        const c = document.createElement('canvas');
        c.width = c.height = n;
        const x = c.getContext('2d')!;
        x.fillStyle = '#e9e6daaa';
        x.fillRect(0, 0, n, n);
        x.strokeStyle = '#7d7a6c';
        x.lineWidth = 2;
        for (const k of [-n, 0, n]) {
            x.moveTo(k, n);
            x.lineTo(k + n, 0);
        }
        x.stroke();
        map.addImage('hachures', x.getImageData(0, 0, n, n), { pixelRatio: 2 });
        map.addSource('bv', { type: 'vector', url: `pmtiles://${this.base}bassins.pmtiles` });
        map.addSource('bv-sub', { type: 'vector', url: `pmtiles://${this.base}sous-bassins.pmtiles` });
        const color = ['match', ['get', 'c'], ...COLORS.flatMap((v, i) => [i, v]), '#999'] as unknown as ExpressionSpecification;
        const state = (key: string, yes: number): ExpressionSpecification => ['case', ['boolean', ['feature-state', key], false], yes, 0];
        const wide = (a: number, b: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 9, a, 14, b];
        const round = { 'line-join': 'round' as const, 'line-cap': 'round' as const };
        // Colours under the water and the roads, the rest under the droplet's path.
        const add = (l: LayerSpecification, under = 'path-casing') => map.addLayer({ ...l, layout: { ...l.layout, visibility: 'none' } } as LayerSpecification, under);
        for (const [source, layer] of [['bv', 'bassins'], ['bv-sub', 'sous']] as const) {
            const of = { source, 'source-layer': layer };
            add({ id: `${source}-coast`, type: 'fill', ...of, filter: ['has', 'cote'], paint: { 'fill-pattern': 'hachures', 'fill-opacity': 0.75 } }, 'water');
            add({ id: `${source}-fill`, type: 'fill', ...of, filter: ['!', ['has', 'cote']], paint: { 'fill-color': color, 'fill-opacity': 0.5, 'fill-antialias': false } }, 'water');
            add({ id: `${source}-dim`, type: 'fill', ...of, paint: { 'fill-color': '#f6f6f2', 'fill-opacity': state('off', 0.7), 'fill-antialias': false } });
        }
        add({ id: 'bv-sub-line', type: 'line', source: 'bv-sub', 'source-layer': 'sous', paint: { 'line-width': wide(0.4, 1.5) } });
        const ridges = { source: 'bv', 'source-layer': 'cretes' };
        // Between a basin and the coastal slopes, the limit is often the beach, not a ridge.
        add({ id: 'bv-shore', type: 'line', ...ridges, filter: ['==', ['get', 'r'], 3], paint: { 'line-width': wide(0.6, 1.6), 'line-opacity': 0.7 } });
        add({ id: 'bv-line', type: 'line', ...ridges, filter: ['==', ['get', 'r'], 1], layout: round, paint: { 'line-width': wide(1.1, 3.4) } });
        add({ id: 'bv-edge', type: 'line', source: 'bv', 'source-layer': 'bassins', layout: round, paint: { 'line-color': '#0a2f73', 'line-width': wide(2.2, 4), 'line-opacity': state('on', 1) } });
        map.addLayer({
            id: 'bv-name',
            type: 'symbol',
            source: 'bv',
            'source-layer': 'noms',
            layout: { visibility: 'none', 'text-field': ['get', 'nom'], 'text-font': ['Noto Sans Medium'], 'text-size': 12.5, 'text-max-width': 7, 'symbol-sort-key': ['-', 0, ['get', 'km2']], 'text-padding': 6 },
            // Each from the zoom where its basin is large enough.
            filter: ['>=', ['zoom'], ['get', 'z']],
            paint: { 'text-color': '#14272b', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
        });
    }

    private draw(): void {
        const { map } = this.view;
        const { on, ridges, sub } = this;
        $('bv-fill').setAttribute('aria-pressed', String(!ridges));
        $('bv-ridge').setAttribute('aria-pressed', String(ridges));
        $('bv-sub').setAttribute('aria-pressed', String(sub));
        const show = (id: string, yes: boolean) => map.setLayoutProperty(id, 'visibility', on && yes ? 'visible' : 'none');
        for (const [s, mine] of [['bv', !sub], ['bv-sub', sub]] as const) {
            show(`${s}-coast`, mine);
            show(`${s}-fill`, mine && !ridges);
            show(`${s}-dim`, mine);
        }
        show('bv-sub-line', sub);
        for (const id of ['bv-shore', 'bv-line', 'bv-edge', 'bv-name']) show(id, true);
        map.setPaintProperty('bv-line', 'line-color', ridges ? RIDGE : '#ffffff');
        map.setPaintProperty('bv-shore', 'line-color', ridges ? '#a08a70' : '#ffffff');
        map.setPaintProperty('bv-sub-line', 'line-color', ridges ? '#7a4a22' : '#ffffff');
    }

    /** The number drawn at a point, once the map has stopped moving: slopes without a reach are only known by their outline. */
    private async drawn(at: [number, number], source: 'bv' | 'bv-sub', stop: () => boolean): Promise<number | null> {
        const { map } = this.view;
        for (let i = 0; i < 40 && !stop(); i++) {
            if (!map.isMoving() && map.loaded()) {
                const f = map.queryRenderedFeatures(map.project(at), { layers: [`${source}-dim`] })[0];
                if (f?.id !== undefined) return Number(f.id);
            }
            await new Promise((r) => setTimeout(r, 250));
        }
        return null;
    }

    private async select(): Promise<void> {
        const mine = ++this.turn;
        const stop = () => mine !== this.turn;
        const { map } = this.view;
        const { table, path, sub } = this;
        const info = $('bv-info');
        if (!table) return;
        map.removeFeatureState({ source: 'bv', sourceLayer: 'bassins' });
        map.removeFeatureState({ source: 'bv-sub', sourceLayer: 'sous' });
        if (!this.on) return;
        if (!path) {
            info.innerHTML = `<p>${sub ? 'Le sous-bassin de la goutte ressortira, avec tout ce qui s’y déverse.' : 'Le bassin de la goutte ressortira.'} En hachures : petits versants côtiers regroupés.</p>`;
            return;
        }
        const pond = path.end.kind === 'pond';
        // The first last cell of a reach on the way is the one of the droplet's own reach.
        const own = (path.cells ?? []).map((c) => this.byEnd.get(c)).find((s) => s !== undefined);
        let basin = own === undefined ? null : table.sous[own]![0];
        let part = own ?? null;
        if (own === undefined) {
            basin = await this.drawn(path.coords.at(pond ? -1 : 0)!, 'bv', stop);
            if (stop()) return;
            if (sub) part = await this.drawn(path.coords[0]!, 'bv-sub', stop);
            if (stop()) return;
            // Close to a limit, the simplified outline may be the neighbour's.
            if (basin !== null && table.bassins[basin]?.[2] !== (pond ? LOW_POND : COAST)) basin = null;
            if (part !== null && table.sous[part]?.[0] !== basin) part = null;
        }
        const keep = new Set<number>();
        if (!sub && basin !== null) keep.add(basin);
        if (sub && part !== null)
            for (const id of Object.keys(table.sous))
                for (let i = Number(id); i; i = table.sous[i]?.[1] ?? 0)
                    if (i === part) {
                        keep.add(Number(id));
                        break;
                    }
        if (keep.size) {
            const [source, sourceLayer, ids] = sub ? (['bv-sub', 'sous', table.sous] as const) : (['bv', 'bassins', table.bassins] as const);
            for (const id of Object.keys(ids)) if (!keep.has(Number(id))) map.setFeatureState({ source, sourceLayer, id: Number(id) }, { off: true });
            map.setFeatureState({ source: 'bv', sourceLayer: 'bassins', id: basin! }, { on: true });
        }
        info.innerHTML = this.tell(table, basin, own === undefined ? null : part, keep.size, pond);
    }

    private tell(table: Table, basin: number | null, reach: number | null, parts: number, pond: boolean): string {
        const { cut, minKm2 } = this.settings;
        const inside = cut ? cut.part[0]!.toLowerCase() + cut.part.slice(1) : '';
        const [name, km2, kind, open] = (basin !== null && table.bassins[basin]) || ['', 0, pond ? LOW_POND : COAST, 0];
        if (kind === COAST)
            return `<p><strong>Petit versant côtier</strong><small>Ici, l’eau rejoint ${SITE.water} sans passer par un bassin de ${area(minKm2)} ou plus.</small></p>`;
        const title = name || 'sans nom';
        const known = (label: string, x: number, part: number) => (part && cut ? `${cut.part} : ${area(x)}` : `${label} : ${area(x)}`);
        const beyond = open && cut ? ` ${cut.note}` : '';
        if (!this.sub || reach === null) {
            const notes = `${kind === LOW_POND ? 'Son eau s’arrête dans un étang.' : ''}${beyond}`.trim();
            return `<p>${km2 ? known('Bassin versant', km2, open) : 'Bassin versant'}<br><strong>${esc(title)}</strong>${notes ? `<small>${notes}</small>` : ''}</p>`;
        }
        const [, , self, up, own, , above] = table.sous[reach]!;
        const upstream = parts > 1 ? `${above && cut ? `Avec l’amont, ${inside}` : 'Avec l’amont'} : ${area(up)}, ${parts.toLocaleString('fr-FR')} sous-bassins.` : 'Aucun sous-bassin en amont.';
        return `<p>Sous-bassin : ${area(self)}<br><strong>${esc(own || 'sans nom')}</strong><small>${upstream} Bassin : ${esc(title)}, ${open && cut ? `${inside} ` : ''}${area(km2)}.${beyond}</small></p>`;
    }
}
