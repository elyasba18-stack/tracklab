import { useSyncExternalStore } from 'react';

/**
 * Source des tuiles de carte (V8).
 *
 * CARTO exige désormais une clé (gratuite) pour Dark Matter. Sans clé, la carte utilise
 * les tuiles standard OpenStreetMap, assombries en CSS. La clé CARTO éventuelle est une
 * clé publique de navigateur, rangée UNIQUEMENT dans le localStorage de l'appareil
 * (jamais dans le code, jamais dans IndexedDB, donc jamais dans les sauvegardes).
 */

const KEY_STORAGE = 'tracklab.carto.apiKey';
const EVENT = 'tracklab:map-config';

export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const CARTO_TILE_URL = 'https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png';

export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
export const CARTO_ATTRIBUTION = `${OSM_ATTRIBUTION} &copy; <a href="https://carto.com/attributions">CARTO</a>`;

export interface TileSource {
  url: string;
  attribution: string;
  maxZoom: number;
  /** Tuiles claires assombries en CSS (repli OpenStreetMap). */
  filtered: boolean;
}

let cache: string | null | undefined;

function readKey(): string | null {
  if (cache !== undefined) return cache;
  try {
    cache = localStorage.getItem(KEY_STORAGE)?.trim() || null;
  } catch {
    cache = null;
  }
  return cache;
}

function notify(): void {
  cache = undefined;
  window.dispatchEvent(new Event(EVENT));
}

/** Clé CARTO plausible : jeton alphanumérique (avertissement seulement). */
export const looksLikeCartoKey = (value: string): boolean => /^[A-Za-z0-9._-]{16,}$/.test(value.trim());

export function tileSource(cartoKey: string | null): TileSource {
  if (cartoKey) {
    return { url: `${CARTO_TILE_URL}?key=${encodeURIComponent(cartoKey)}`, attribution: CARTO_ATTRIBUTION, maxZoom: 20, filtered: false };
  }
  return { url: OSM_TILE_URL, attribution: OSM_ATTRIBUTION, maxZoom: 19, filtered: true };
}

export function saveCartoKey(value: string): void {
  const key = value.trim();
  if (key) localStorage.setItem(KEY_STORAGE, key);
  else localStorage.removeItem(KEY_STORAGE);
  notify();
}

export function clearCartoKey(): void {
  localStorage.removeItem(KEY_STORAGE);
  notify();
}

export function useCartoKey(): string | null {
  return useSyncExternalStore((listener) => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY_STORAGE) {
        cache = undefined;
        listener();
      }
    };
    window.addEventListener(EVENT, listener);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVENT, listener);
      window.removeEventListener('storage', onStorage);
    };
  }, readKey);
}
