/** The territory this site is built for: territories/<id>/site.json, chosen by VITE_TERRITORY (vite.config.ts). */
export interface Site {
    name: string;
    /** "à La Réunion", "en Guadeloupe". */
    inName: string;
    ofName: string;
    /** How the land is called in "Ce point n’est pas sur …". */
    land: string;
    landHint: string;
    site: string;
    /** First view: south-west and north-east corners. */
    bounds: [[number, number], [number, number]];
    /** Name of the terrain archive on tiles.sysdev.re. */
    terrain: string;
    /** Name of the base map archive (osm/) on tiles.sysdev.re. */
    basemap: string;
    relief: { label: string; url: string };
    /** Other data credited in the header, besides OpenStreetMap. */
    sources: { label: string; url: string }[];
    /** "de la BD TOPO de l’IGN": where the names of the watercourses come from. */
    namesFrom: string;
    /** What a small watercourse is called, alone, with "un" and with "de les". "ravine" when absent from site.json. */
    stream: { name: string; one: string; all: string };
    /** "de ravine en rivière, jusqu’à l’océan" in the page description, when that is not right. */
    route?: string;
    /** Where the droplet ends, on the home page, when it is not only the sea. */
    goal?: string;
    /** Longer credits required by a source (HTML), in the panel. */
    credits?: string;
    /** Highest elevation (m): the relief tints are spread up to it. */
    top: number;
    /** Last step of a path. */
    sea: string;
    /** The sea in a sentence ("l’océan") and as a label. */
    water: string;
    waterShort: string;
    cell: number;
    /**
     * Settings of scripts/flow/flow.py. `ponds.below`: the droplet stops in the ponds lower than this (m). `underground`: it follows the
     * watercourses mapped below the ground. `folder`: where the flow data are published, "flow" if absent.
     */
    flow: { ponds?: { below: number }; underground?: boolean; folder?: string };
    /**
     * Drainage basins (scripts/flow/basins.py), absent where they are not shown. `minKm2`: smallest basin and sub-basin. `cut`: said of a basin
     * that goes on beyond the data. `folder`: where they are published, "basins" if absent.
     */
    basins?: { minKm2: number; cut?: { part: string; note: string }; folder?: string };
    /** Replaces the note on the dashed parts of a path. */
    cutNote?: string;
    /** Shown when the path crosses the part of the territory whose terrain model is coarser. */
    coarseNote?: string;
    /** Where rain mostly soaks in: west, south, east, north, and the note to show. */
    infiltration: { box: [number, number, number, number]; note: string }[];
}
declare const __SITE__: Site;
export const SITE = __SITE__;
