/**
 * EPSG:2975 (RGR92 / UTM zone 40S) <-> longitude, latitude. Krüger series (GRS80 ellipsoid),
 * well under a millimetre on the island. RGR92 is taken as WGS84, as usual for web maps.
 */
const A = 6378137;
const F = 1 / 298.257222101;
const K0 = 0.9996;
const E0 = 500000;
const N0 = 10000000;
const LON0 = (57 * Math.PI) / 180;
const n = F / (2 - F);
const R = (A / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
const E = Math.sqrt(F * (2 - F));
const ALPHA = [n / 2 - (2 * n ** 2) / 3 + (5 * n ** 3) / 16, (13 * n ** 2) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240];
const BETA = [n / 2 - (2 * n ** 2) / 3 + (37 * n ** 3) / 96, n ** 2 / 48 + n ** 3 / 15, (17 * n ** 3) / 480];
const DELTA = [2 * n - (2 * n ** 2) / 3 - 2 * n ** 3, (7 * n ** 2) / 3 - (8 * n ** 3) / 5, (56 * n ** 3) / 15];

export function toUtm(lon: number, lat: number): [number, number] {
    const s = Math.sin((lat * Math.PI) / 180);
    const l = (lon * Math.PI) / 180 - LON0;
    const t = Math.sinh(Math.atanh(s) - E * Math.atanh(E * s));
    const xi = Math.atan2(t, Math.cos(l));
    const eta = Math.atanh(Math.sin(l) / Math.sqrt(1 + t * t));
    let x = eta;
    let y = xi;
    ALPHA.forEach((a, i) => {
        const j = 2 * (i + 1);
        x += a * Math.cos(j * xi) * Math.sinh(j * eta);
        y += a * Math.sin(j * xi) * Math.cosh(j * eta);
    });
    return [E0 + K0 * R * x, N0 + K0 * R * y];
}

export function toLonLat(x: number, y: number): [number, number] {
    const xi = (y - N0) / (K0 * R);
    const eta = (x - E0) / (K0 * R);
    let xi1 = xi;
    let eta1 = eta;
    BETA.forEach((b, i) => {
        const j = 2 * (i + 1);
        xi1 -= b * Math.sin(j * xi) * Math.cosh(j * eta);
        eta1 -= b * Math.cos(j * xi) * Math.sinh(j * eta);
    });
    const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
    let lat = chi;
    DELTA.forEach((d, i) => (lat += d * Math.sin(2 * (i + 1) * chi)));
    const lon = LON0 + Math.atan2(Math.sinh(eta1), Math.cos(xi1));
    return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}
