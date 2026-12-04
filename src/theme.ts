/**
 * Palette pour le code qui ne peut pas lire les variables CSS (graphiques SVG calculés,
 * tracés Leaflet, dégradé de fatigue). Copie exacte des jetons de `src/index.css`, vérifiée
 * par les tests : aucun autre fichier TypeScript n'écrit de couleur en dur.
 */
export const PALETTE = {
  /** `--accent` : titane glacé (tracé, actions primaires). */
  accent: '#e5e5ea',
  /** `--on-accent` / fond OLED. */
  black: '#000000',
  /** `--steel` : courbes, icônes, états secondaires. */
  steel: '#8e9bae',
  /** `--green` : série validée, record, objectif. */
  green: '#34c759',
  /** `--orange` : minuteur actif, alerte. */
  orange: '#ff9500',
  /** `--red` : suppression, échec. */
  red: '#ff3b30',
  /** `--chart-grey` : mesures brutes des courbes. */
  grey: '#636366',
  /** `--fill-neutral` : muscle non sollicité sur la silhouette. */
  neutral: '#2c2c2e',
} as const;

/** `#rrggbb` → composantes RVB (dégradé de fatigue). */
export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}
