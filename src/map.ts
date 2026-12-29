/**
 * The map: relief (tint + hillshade, 3D on demand) from tiles.sysdev.re, with only the
 * water, roads and labels of the OpenStreetMap base map, and the droplet's path on top.
 */
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { PMTiles, Protocol } from 'pmtiles';
import { layers as basemapLayers, namedFlavor } from '@protomaps/basemaps';
// MapLibre 6 looks for its worker next to its module, which Vite does not keep.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { DropPath } from './flow';
import { SITE } from './territory';

export const TILES_URL = ((import.meta.env.VITE_TILES_URL as string | undefined) ?? 'https://tiles.sysdev.re').replace(/\/$/, '');
const TERRAIN = `${TILES_URL}/terrain/${SITE.terrain}.pmtiles`;
/** Shared with elevation.ts, so that the archive's directory is read once. */
export const terrainArchive = new PMTiles(TERRAIN);

/** Relief tints, at shares of the highest elevation. */
const TINTS: [number, string][] = [
    [0, '#dfe8cf'],
    [0.1, '#c3d6a8'],
    [0.29, '#a9c08a'],
    [0.49, '#cdbf8e'],
    [0.68, '#c9a679'],
    [0.85, '#b98f70'],
    [1, '#efe9e2'],
];
const PATH = '#0a5fd8';
/** The point chosen on the profile: same colour as --probe in styles.css. */
const PROBE = '#e8590c';
const EXAGGERATION = 1.3;

function style(): StyleSpecification {
    const dem = {
        type: 'raster-dem' as const,
        url: `pmtiles://${TERRAIN}`,
        encoding: 'mapbox' as const,
        tileSize: 512,
    };
    // The relief replaces the land use fills: keep the sea, the roads and the labels.
    const base = basemapLayers('osm', namedFlavor('light'), { lang: 'fr' }).filter((l) => l.type !== 'fill' || ['earth', 'water'].includes(l.id));
    // The archive stops a few dozen km off the coast: the sea goes on in the same colour.
    const back = base.find((l) => l.type === 'background');
    if (back?.type === 'background') back.paint = { 'background-color': namedFlavor('light').water };
    const relief: LayerSpecification[] = [
        {
            id: 'tint',
            type: 'color-relief',
            source: 'hillshade-dem',
            paint: {
                'color-relief-color': ['interpolate', ['linear'], ['elevation'], ...TINTS.flatMap(([share, color]) => [Math.round(share * SITE.top), color])],
            },
        },
        {
            id: 'hillshade',
            type: 'hillshade',
            source: 'hillshade-dem',
            paint: { 'hillshade-exaggeration': 0.6, 'hillshade-shadow-color': '#3b3a2c', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#5b5236' },
        },
    ];
    const water = base.findIndex((l) => l.id === 'water');
    base.splice(water === -1 ? 1 : water, 0, ...relief);
    return {
        version: 8,
        glyphs: `${TILES_URL}/assets/fonts/{fontstack}/{range}.pbf`,
        sprite: `${TILES_URL}/assets/sprites/v4/light`,
        sources: {
            dem,
            // MapLibre wants the 3D terrain and the painted relief on distinct sources.
            'hillshade-dem': dem,
            osm: {
                type: 'vector',
                url: `pmtiles://${TILES_URL}/osm/${SITE.basemap}.pmtiles`,
            },
        },
        layers: base,
    };
}

/** Button that tilts the map and turns the 3D terrain on and off. */
class ReliefControl implements maplibregl.IControl {
    private el?: HTMLElement;
    onAdd(map: maplibregl.Map): HTMLElement {
        const el = document.createElement('div');
        el.className = 'maplibregl-ctrl maplibregl-ctrl-group';
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = '3D';
        b.className = 'relief';
        b.title = 'Vue en relief';
        b.setAttribute('aria-label', 'Vue en relief');
        b.setAttribute('aria-pressed', 'false');
        b.onclick = () => {
            const on = !map.getTerrain();
            map.setTerrain(on ? { source: 'dem', exaggeration: EXAGGERATION } : null);
            map.easeTo({ pitch: on ? 55 : 0, bearing: on ? map.getBearing() : 0, duration: 800 });
            b.setAttribute('aria-pressed', String(on));
        };
        el.append(b);
        this.el = el;
        return el;
    }
    onRemove(): void {
        this.el?.remove();
    }
}

const none: FeatureCollection = { type: 'FeatureCollection', features: [] };
const line = (coordinates: [number, number][], properties = {}): Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });
const point = (coordinates: [number, number], kind: string): Feature => ({ type: 'Feature', properties: { kind }, geometry: { type: 'Point', coordinates } });

/** The attributions required by the sources are in the page header, always visible (index.html). */
export class RavineMap {
    readonly map: maplibregl.Map;
    readonly ready: Promise<void>;
    private frame = 0;
    /** How far the droplet has run on the path being shown (m). */
    private travelled = 0;

    constructor(el: HTMLElement, onDrop: (lon: number, lat: number) => void) {
        maplibregl.setWorkerUrl(workerUrl);
        const protocol = new Protocol();
        protocol.add(terrainArchive);
        maplibregl.addProtocol('pmtiles', protocol.tile);
        const map = new maplibregl.Map({ container: el, style: style(), bounds: SITE.bounds, fitBoundsOptions: { padding: this.padding() }, attributionControl: false, maxPitch: 75 });
        this.map = map;
        map.getCanvas().style.cursor = 'crosshair';
        map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
        map.addControl(new ReliefControl(), 'top-right');
        const locate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, showUserLocation: false });
        locate.on('geolocate', (e) => onDrop(e.coords.longitude, e.coords.latitude));
        map.addControl(locate, 'top-right');
        map.on('click', (e) => onDrop(e.lngLat.lng, e.lngLat.lat));
        this.ready = new Promise((resolve) => {
            map.on('load', () => {
                const before = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
                const layout = { 'line-join': 'round' as const, 'line-cap': 'round' as const };
                map.addSource('path', { type: 'geojson', data: none });
                map.addSource('cuts', { type: 'geojson', data: none });
                map.addSource('ends', { type: 'geojson', data: none });
                map.addSource('probe', { type: 'geojson', data: none });
                map.addLayer({ id: 'path-casing', type: 'line', source: 'path', layout, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 5, 15, 11] } }, before);
                map.addLayer({ id: 'path', type: 'line', source: 'path', layout, paint: { 'line-color': PATH, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 15, 6] } }, before);
                map.addLayer({ id: 'cuts', type: 'line', source: 'cuts', paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3, 15, 7], 'line-dasharray': [0.6, 0.6] } }, before);
                map.addLayer({
                    id: 'ends',
                    type: 'circle',
                    source: 'ends',
                    paint: {
                        'circle-radius': ['match', ['get', 'kind'], 'drop', 7, 5],
                        'circle-color': ['match', ['get', 'kind'], 'start', '#ffffff', PATH],
                        'circle-stroke-color': ['match', ['get', 'kind'], 'start', PATH, '#ffffff'],
                        'circle-stroke-width': 2.5,
                    },
                });
                map.addLayer({ id: 'probe', type: 'circle', source: 'probe', paint: { 'circle-radius': 8, 'circle-color': PROBE, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } });
                resolve();
            });
        });
    }

    /** Leaves room for the panel: on the left on wide screens, at the bottom on phones. */
    private padding(): maplibregl.PaddingOptions {
        return window.innerWidth > 720 ? { top: 50, bottom: 50, left: 400, right: 70 } : { top: 50, bottom: Math.round(window.innerHeight * 0.42) + 16, left: 24, right: 56 };
    }

    private set(source: string, features: Feature[]): void {
        (this.map.getSource(source) as maplibregl.GeoJSONSource).setData({ type: 'FeatureCollection', features });
    }

    clear(): void {
        cancelAnimationFrame(this.frame);
        this.travelled = 0;
        for (const s of ['path', 'cuts', 'ends', 'probe']) this.set(s, []);
    }

    /** Shows the point chosen on the profile. `reveal` moves the map when it is off screen or under the panel. */
    probe(at: [number, number] | null, reveal = false): void {
        this.set('probe', at ? [point(at, 'probe')] : []);
        if (!at || !reveal) return;
        const { top, bottom, left, right } = this.padding() as Required<maplibregl.PaddingOptions>;
        const { clientWidth: w, clientHeight: h } = this.map.getContainer();
        const { x, y } = this.map.project(at);
        if (x >= left && x <= w - right && y >= top && y <= h - bottom) return;
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        // An offset, not a padding: MapLibre would keep the padding for the next moves.
        this.map.easeTo({ center: at, offset: [(left - right) / 2, (top - bottom) / 2], duration: still ? 0 : 500 });
    }

    /** Marks the starting point while the path loads. */
    mark(lon: number, lat: number): void {
        this.clear();
        this.set('ends', [point([lon, lat], 'start')]);
    }

    /**
     * Runs the droplet down the path. While the path is still loading (`complete` false), this is
     * called again with each longer piece: the droplet keeps going, and waits at the end of the piece.
     */
    show(p: DropPath, complete = true): void {
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const head = p.coords.at(-1)!;
        // A piece only moves the map when the droplet would leave the screen.
        if (complete || !this.map.getBounds().contains(head)) {
            const bounds = new maplibregl.LngLatBounds();
            for (const c of p.coords) bounds.extend(c);
            this.map.fitBounds(bounds, { padding: this.padding(), maxZoom: 15.5, pitch: this.map.getPitch(), bearing: this.map.getBearing(), duration: still ? 0 : 900 });
        }
        const start = point(p.coords[0]!, 'start');
        const total = p.dist.at(-1)!;
        const draw = (i: number, kind: 'drop' | 'sea') => {
            this.set('path', i > 0 ? [line(p.coords.slice(0, i + 1))] : []);
            this.set('ends', [start, point(p.coords[i]!, kind)]);
        };
        const finish = () => {
            draw(p.coords.length - 1, complete ? 'sea' : 'drop');
            if (complete) this.set('cuts', p.cuts.filter(([a, b]) => b > a).map(([a, b]) => line(p.coords.slice(a, b + 1))));
        };
        cancelAnimationFrame(this.frame);
        if (still || p.coords.length < 3) return finish();
        // 2 s for a short slope, 7 s across the island.
        const speed = total / Math.min(7000, 2000 + total / 6);
        let last = performance.now();
        const step = (now: number) => {
            this.travelled += Math.max(0, now - last) * speed;
            last = now;
            if (this.travelled >= total) {
                this.travelled = total;
                return finish();
            }
            draw(Math.max(1, p.dist.findIndex((d) => d > this.travelled)), 'drop');
            this.frame = requestAnimationFrame(step);
        };
        this.frame = requestAnimationFrame(step);
    }
}
