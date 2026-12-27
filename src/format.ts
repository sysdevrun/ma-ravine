/** Numbers as shown to the reader. */
export const fr = (v: number, digits = 0) => v.toLocaleString('fr-FR', { maximumFractionDigits: digits });
export const length = (m: number) => (m < 1000 ? `${fr(Math.round(m / 10) * 10)} m` : `${fr(m / 1000, 1)} km`);
