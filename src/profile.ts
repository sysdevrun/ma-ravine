/**
 * Elevation profile, from the click (left) to the sea or the pond (right). Pointing at it (mouse, finger or arrow
 * keys) gives the matching point of the path, so that a drop in the profile can be found on the map.
 */
import type { DropPath } from './flow';
import { fr, length } from './format';
import { SITE } from './territory';

const W = 320;
const H = 72;

/** Index of the value closest to `at` in an increasing list. */
export function nearest(values: number[], at: number): number {
    let lo = 0;
    let hi = values.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (values[mid]! < at) lo = mid + 1;
        else hi = mid;
    }
    return lo > 0 && at - values[lo - 1]! <= values[lo]! - at ? lo - 1 : lo;
}

export interface ProbeTarget {
    /** Shows a point of the path, or none; `reveal` also brings it into view. */
    probe(at: [number, number] | null, reveal?: boolean): void;
}

/** Null when the path is too short to have a profile. */
export function profile(p: DropPath, z: number[], target: ProbeTarget): HTMLElement | null {
    const total = p.dist.at(-1)!;
    if (total < 50) return null;
    const top = Math.max(10, ...z);
    const y = (v: number) => H - (v / top) * (H - 4);
    const every = Math.max(1, Math.floor(z.length / 300));
    const pts = z.flatMap((v, i) => (i % every === 0 || i === z.length - 1 ? [`${((p.dist[i]! / total) * W).toFixed(1)},${y(v).toFixed(1)}`] : [])).join(' ');

    const el = document.createElement('figure');
    el.className = 'profile';
    el.innerHTML = `<div class="plot" role="slider" tabindex="0" aria-label="Profil d’altitude : situer un point du trajet sur la carte" aria-valuemin="0" aria-valuemax="${Math.round(total)}" aria-valuenow="0" aria-valuetext="Départ, ${fr(z[0]!)} m d’altitude">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,${H} ${pts} ${W},${H}"/><polyline points="${pts}"/></svg>
        <div class="cursor" hidden><i></i></div></div>
        <figcaption><span>Départ</span><output aria-live="off"></output><span>${p.end.kind === 'pond' ? 'Étang' : SITE.waterShort}</span></figcaption>`;
    const plot = el.querySelector<HTMLElement>('.plot')!;
    const cursor = el.querySelector<HTMLElement>('.cursor')!;
    const dot = cursor.querySelector('i')!;
    const out = el.querySelector('output')!;

    /** The point chosen by a click, a tap or the keyboard: it stays when the pointer leaves. */
    let kept: number | null = null;
    const show = (i: number | null, reveal = false) => {
        cursor.hidden = i === null;
        if (i === null) {
            out.textContent = 'Touchez pour situer sur la carte';
            target.probe(null);
            return;
        }
        const d = p.dist[i]!;
        cursor.style.left = `${(d / total) * 100}%`;
        dot.style.top = `${y(z[i]!)}px`;
        const altitude = `${fr(z[i]!)} m d’altitude`;
        out.textContent = `${altitude}, à ${length(d)}`;
        plot.setAttribute('aria-valuenow', String(Math.round(d)));
        plot.setAttribute('aria-valuetext', `${altitude}, à ${length(d)} du départ`);
        target.probe(p.coords[i]!, reveal);
    };
    const keep = (i: number | null) => {
        kept = i;
        show(i, true);
    };
    const under = (e: PointerEvent) => {
        const box = plot.getBoundingClientRect();
        return nearest(p.dist, ((e.clientX - box.left) / box.width) * total);
    };
    plot.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        plot.setPointerCapture(e.pointerId);
        show(under(e));
    });
    plot.addEventListener('pointermove', (e) => show(under(e)));
    plot.addEventListener('pointerup', (e) => {
        if (e.button === 0) keep(under(e));
    });
    // The finger turned out to scroll the panel.
    plot.addEventListener('pointercancel', () => show(kept));
    plot.addEventListener('pointerleave', () => show(kept));
    plot.addEventListener('keydown', (e) => {
        const from = p.dist[kept ?? 0]!;
        const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
        if (e.key === 'Escape') keep(null);
        else if (e.key === 'Home') keep(0);
        else if (e.key === 'End') keep(p.dist.length - 1);
        // One pixel of the profile, or one point of the path when it is longer.
        else if (step) keep(nearest(p.dist, from + step * Math.max(15, total / W)));
        else return;
        e.preventDefault();
    });
    show(null);
    return el;
}
