/**
 * Dernière position connue (V8.1) : centre la carte instantanément à l'ouverture du
 * Parcours, avant même le premier fix GPS. Rangée UNIQUEMENT dans le localStorage de
 * l'appareil (jamais dans IndexedDB, donc jamais dans les sauvegardes), sans historique.
 */

import { GPS_LOCK_ACCURACY_M } from './utils/geo';

const STORAGE = 'tracklab.lastPosition';
/** Écriture au plus toutes les 15 s pendant une course. */
const MIN_INTERVAL_MS = 15_000;

export interface StoredPosition {
  lat: number;
  lng: number;
  t: number;
}

let lastWrite = 0;

/** Lit une position stockée ; `null` si absente ou invalide. */
export function parseStoredPosition(raw: string | null): StoredPosition | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<StoredPosition>;
    const { lat, lng, t } = v;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng, t: typeof t === 'number' && Number.isFinite(t) ? t : 0 };
  } catch {
    return null;
  }
}

export function readLastPosition(): StoredPosition | null {
  try {
    return parseStoredPosition(localStorage.getItem(STORAGE));
  } catch {
    return null;
  }
}

/**
 * Mémorise la position (arrondie à ~1 m) SEULEMENT si elle est précise (≤ 50 m, V8.2.1) :
 * un fix Wi-Fi / antenne ne devient jamais la position par défaut. `force` ignore la
 * limite de fréquence. Renvoie `true` si la position a été écrite.
 */
export function rememberPosition(lat: number, lng: number, accuracy: number, force = false): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !(accuracy <= GPS_LOCK_ACCURACY_M)) return false;
  const now = Date.now();
  if (!force && now - lastWrite < MIN_INTERVAL_MS) return false;
  lastWrite = now;
  try {
    localStorage.setItem(STORAGE, JSON.stringify({ lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5, t: now }));
    return true;
  } catch {
    return false; // stockage indisponible : pas de centrage instantané, sans gêne
  }
}

/** « Oublier la dernière position connue » (Réglages → Système & IA, V10). */
export function forgetLastPosition(): void {
  try {
    localStorage.removeItem(STORAGE);
  } catch {
    /* stockage indisponible : rien à effacer */
  }
}
